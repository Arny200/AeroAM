"use strict";

const express = require("express");
const { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } = require("node:crypto");
const { promisify } = require("node:util");
const { Pool } = require("pg");
const collisionRooms = require("./gameRooms");
const aviationStockData = require("./aviationStocks");

const app = express();
const scryptAsync = promisify(scrypt);
const port = Number.parseInt(process.env.PORT || "3000", 10);
const host = "0.0.0.0";
const publicDirectory = __dirname;
const openSkyApi = "https://opensky-network.org/api";
const openSkyTokenUrl = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const airportDataUrl = "https://raw.githubusercontent.com/davidmegginson/ourairports-data/main";
const cacheTtlMs = 25_000;
const staleTtlMs = 120_000;
const fallbackCacheTtlMs = 30_000;
let openSkyRetryAt = 0;
let openSkyFailureDelayMs = 15_000;
const fallbackProviders = [
  { name: "adsb.lol", url: "https://api.adsb.lol/v2", aircraftKey: "ac" },
  { name: "adsb.fi", url: "https://opendata.adsb.fi/api/v2", aircraftKey: "aircraft" }
];
const fallbackProviderState = new Map(fallbackProviders.map(({ name }) => [name, {
  retryAt: 0,
  failureDelayMs: 30_000
}]));
const fallbackMaxRetryMs = 60_000;
const accountSessionTtlMs = 30 * 24 * 60 * 60 * 1000;
const accountPool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  connectionTimeoutMillis: 10_000,
  ...(process.env.PGSSLMODE === "require" ? { ssl: { rejectUnauthorized: false } } : {})
}) : null;
const cache = new Map();
const inFlight = new Map();
const fallbackCache = new Map();
const fallbackInFlight = new Map();
const aviationStockCache = new Map();
const aviationStockInFlight = new Map();
const aviationStockCacheTtlMs = 6 * 60 * 60 * 1000;
const aviationStockStaleTtlMs = 7 * 24 * 60 * 60 * 1000;
const airportCache = new Map();
const metarCache = new Map();
const geocodeCache = new Map();
const geocodePending = new Map();
let airportDataset;
let airportDatasetRequest;
let runwayDataset;
let runwayDatasetRequest;
const radioCache = { expiresAt: 0, stations: [] };
const incidentCache = { expiresAt: 0, incidents: [] };
let issCache;
let issRequest;
let geocodeQueue = Promise.resolve();
let geocodeLastRequestAt = 0;
let openSkyToken;
let tokenRequest;
let accountSchemaRequest;
let incidentRequest;
let analyticsSchemaRequest;
const adminPasswordAttempts = new Map();
const adminPasswordMaxFailures = 5;
const adminPasswordWindowMs = 15 * 60 * 1000;

app.disable("x-powered-by");
app.use(express.json({ limit: "256kb" }));
if (accountPool) accountPool.on("error", (error) => console.error("Account database connection error:", error.message));
app.get("/health", (_request, response) => {
  response.status(200).type("text/plain").send("ok");
});
app.get("/api/account/config", (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.json({ configured: Boolean(accountPool) });
});

async function ensureAccountSchema() {
  if (!accountPool) throw new Error("Account database is not configured");
  if (!accountSchemaRequest) {
    accountSchemaRequest = accountPool.query(`
      CREATE TABLE IF NOT EXISTS aeroam_accounts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_salt TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS aeroam_account_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES aeroam_accounts(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS aeroam_account_sessions_expiry_idx
        ON aeroam_account_sessions (expires_at);
      CREATE TABLE IF NOT EXISTS aeroam_account_data (
        user_id TEXT PRIMARY KEY REFERENCES aeroam_accounts(id) ON DELETE CASCADE,
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `).catch((error) => {
      accountSchemaRequest = null;
      throw error;
    });
  }
  await accountSchemaRequest;
}

function accountCookieOptions(request, maxAgeSeconds = accountSessionTtlMs / 1000) {
  const forwardedProto = request.get("x-forwarded-proto")?.split(",")[0].trim();
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${request.secure || forwardedProto === "https" ? "; Secure" : ""}`;
}

function getSessionToken(request) {
  const match = request.get("cookie")?.match(/(?:^|;\s*)aeroam_session=([a-f0-9]{64})(?:;|$)/);
  return match?.[1] || "";
}

async function getAccountSession(request) {
  const token = getSessionToken(request);
  if (!token || !accountPool) return null;
  await ensureAccountSchema();
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const { rows } = await accountPool.query(
    "SELECT account.id, account.email FROM aeroam_account_sessions session JOIN aeroam_accounts account ON account.id = session.user_id WHERE session.token_hash = $1 AND session.expires_at > NOW()",
    [tokenHash]
  );
  return rows[0] || null;
}

async function createAccountSession(request, response, user) {
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await accountPool.query(
    "INSERT INTO aeroam_account_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '30 days')",
    [tokenHash, user.id]
  );
  response.setHeader("Set-Cookie", `aeroam_session=${token}; ${accountCookieOptions(request)}`);
}

function requireAccountDatabase(response) {
  if (accountPool) return false;
  apiError(response, 503, "account_storage_unavailable", "Persistent account storage is not configured. Set DATABASE_URL in the deployment environment.");
  return true;
}

app.post("/api/account/register", async (request, response) => {
  if (requireAccountDatabase(response)) return;
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "";
  const password = typeof request.body?.password === "string" ? request.body.password : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return apiError(response, 400, "invalid_email", "Enter a valid email address.");
  }
  if (password.length < 8 || password.length > 128) {
    return apiError(response, 400, "invalid_password", "Choose a password between 8 and 128 characters.");
  }
  try {
    await ensureAccountSchema();
    const salt = randomBytes(16).toString("hex");
    const hash = (await scryptAsync(password, salt, 64)).toString("hex");
    const id = randomUUID();
    const { rows } = await accountPool.query(
      "INSERT INTO aeroam_accounts (id, email, password_salt, password_hash) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING RETURNING id, email",
      [id, email, salt, hash]
    );
    if (!rows.length) return apiError(response, 409, "account_exists", "An account with that email already exists. Sign in instead.");
    await createAccountSession(request, response, rows[0]);
    await accountPool.query("DELETE FROM aeroam_account_sessions WHERE expires_at < NOW()");
    return response.status(201).json({ user: rows[0] });
  } catch (error) {
    console.error("Account creation failed:", error.message);
    return apiError(response, 503, "account_storage_unavailable", "Account storage is temporarily unavailable.");
  }
});

app.post("/api/account/login", async (request, response) => {
  if (requireAccountDatabase(response)) return;
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "";
  const password = typeof request.body?.password === "string" ? request.body.password : "";
  if (!email || password.length > 128) return apiError(response, 401, "invalid_credentials", "Email or password is incorrect.");
  try {
    await ensureAccountSchema();
    const { rows } = await accountPool.query(
      "SELECT id, email, password_salt, password_hash FROM aeroam_accounts WHERE email = $1",
      [email]
    );
    const account = rows[0];
    if (!account) return apiError(response, 401, "invalid_credentials", "Email or password is incorrect.");
    const candidate = await scryptAsync(password, account.password_salt, 64);
    const stored = Buffer.from(account.password_hash, "hex");
    if (stored.length !== candidate.length || !timingSafeEqual(stored, candidate)) {
      return apiError(response, 401, "invalid_credentials", "Email or password is incorrect.");
    }
    await createAccountSession(request, response, account);
    await accountPool.query("DELETE FROM aeroam_account_sessions WHERE expires_at < NOW()");
    return response.json({ user: { id: account.id, email: account.email } });
  } catch (error) {
    console.error("Account sign-in failed:", error.message);
    return apiError(response, 503, "account_storage_unavailable", "Account storage is temporarily unavailable.");
  }
});

app.get("/api/account/session", async (request, response) => {
  if (requireAccountDatabase(response)) return;
  try {
    const user = await getAccountSession(request);
    return response.json({ user });
  } catch (error) {
    console.error("Account session lookup failed:", error.message);
    return apiError(response, 503, "account_storage_unavailable", "Account storage is temporarily unavailable.");
  }
});

app.post("/api/account/logout", async (request, response) => {
  try {
    const token = getSessionToken(request);
    if (accountPool && token) {
      await ensureAccountSchema();
      await accountPool.query("DELETE FROM aeroam_account_sessions WHERE token_hash = $1", [
        createHash("sha256").update(token).digest("hex")
      ]);
    }
    response.setHeader("Set-Cookie", `aeroam_session=; ${accountCookieOptions(request, 0)}`);
    return response.json({ success: true });
  } catch (error) {
    console.error("Account sign-out failed:", error.message);
    return apiError(response, 503, "account_storage_unavailable", "Could not end the account session.");
  }
});

app.get("/api/account/data", async (request, response) => {
  if (requireAccountDatabase(response)) return;
  try {
    const user = await getAccountSession(request);
    if (!user) return apiError(response, 401, "unauthenticated", "Sign in to sync your account data.");
    const { rows } = await accountPool.query("SELECT payload, updated_at FROM aeroam_account_data WHERE user_id = $1", [user.id]);
    return response.json({ payload: rows[0]?.payload || null, updatedAt: rows[0]?.updated_at || null });
  } catch (error) {
    console.error("Account data lookup failed:", error.message);
    return apiError(response, 503, "account_storage_unavailable", "Account data is temporarily unavailable.");
  }
});

app.put("/api/account/data", async (request, response) => {
  if (requireAccountDatabase(response)) return;
  const payload = request.body?.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return apiError(response, 400, "invalid_payload", "Provide a valid account data object.");
  }
  try {
    const user = await getAccountSession(request);
    if (!user) return apiError(response, 401, "unauthenticated", "Sign in to sync your account data.");
    await accountPool.query(
      "INSERT INTO aeroam_account_data (user_id, payload) VALUES ($1, $2::jsonb) ON CONFLICT (user_id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()",
      [user.id, JSON.stringify(payload)]
    );
    return response.json({ success: true });
  } catch (error) {
    console.error("Account data sync failed:", error.message);
    return apiError(response, 503, "account_storage_unavailable", "Account data could not be saved right now.");
  }
});

async function ensureAnalyticsSchema() {
  if (!accountPool) throw new Error("Analytics database is not configured");
  if (!analyticsSchemaRequest) {
    analyticsSchemaRequest = accountPool.query(`
      CREATE TABLE IF NOT EXISTS aeroam_analytics_visitors (
        visitor_hash TEXT PRIMARY KEY,
        first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        total_visits BIGINT NOT NULL DEFAULT 1,
        page_views BIGINT NOT NULL DEFAULT 0,
        last_path TEXT NOT NULL DEFAULT '/'
      );
      CREATE INDEX IF NOT EXISTS aeroam_analytics_visitors_recent_idx
        ON aeroam_analytics_visitors (last_seen DESC);
      CREATE TABLE IF NOT EXISTS aeroam_analytics_daily (
        day DATE NOT NULL,
        path TEXT NOT NULL,
        visits BIGINT NOT NULL DEFAULT 0,
        page_views BIGINT NOT NULL DEFAULT 0,
        PRIMARY KEY (day, path)
      );
      CREATE TABLE IF NOT EXISTS aeroam_analytics_daily_visitors (
        day DATE NOT NULL,
        visitor_hash TEXT NOT NULL REFERENCES aeroam_analytics_visitors(visitor_hash) ON DELETE CASCADE,
        PRIMARY KEY (day, visitor_hash)
      );
    `).catch((error) => {
      analyticsSchemaRequest = null;
      throw error;
    });
  }
  await analyticsSchemaRequest;
}

function getAnalyticsVisitorToken(request, response) {
  const match = request.get("cookie")?.match(/(?:^|;\s*)aeroam_visitor=([a-f0-9]{64})(?:;|$)/);
  if (match) return match[1];
  const token = randomBytes(32).toString("hex");
  const forwardedProto = request.get("x-forwarded-proto")?.split(",")[0].trim();
  const secure = request.secure || forwardedProto === "https" ? "; Secure" : "";
  response.append("Set-Cookie", `aeroam_visitor=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`);
  return token;
}

app.post("/api/analytics/page-view", async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  if (!accountPool) return response.json({ tracked: false });
  const path = typeof request.body?.path === "string" && /^\/[a-z0-9/-]{1,60}$/i.test(request.body.path)
    ? request.body.path
    : "/";
  if (path === "/admin-page") return response.json({ tracked: false });
  const visitorHash = createHash("sha256").update(getAnalyticsVisitorToken(request, response)).digest("hex");
  let client;
  try {
    await ensureAnalyticsSchema();
    client = await accountPool.connect();
    await client.query("BEGIN");
    const inserted = await client.query(
      "INSERT INTO aeroam_analytics_visitors (visitor_hash, last_path) VALUES ($1, $2) ON CONFLICT (visitor_hash) DO NOTHING RETURNING visitor_hash",
      [visitorHash, path]
    );
    const newVisitor = inserted.rowCount > 0;
    let newVisit = newVisitor;
    if (!newVisit) {
      const visitorResult = await client.query(
        "SELECT last_seen < NOW() - INTERVAL '30 minutes' AS new_visit FROM aeroam_analytics_visitors WHERE visitor_hash = $1 FOR UPDATE",
        [visitorHash]
      );
      newVisit = visitorResult.rows[0].new_visit;
    }
    await client.query(
      "UPDATE aeroam_analytics_visitors SET last_seen = NOW(), total_visits = total_visits + $2, page_views = page_views + 1, last_path = $3 WHERE visitor_hash = $1",
      [visitorHash, newVisit && !newVisitor ? 1 : 0, path]
    );
    await client.query(
      "INSERT INTO aeroam_analytics_daily (day, path, visits, page_views) VALUES (CURRENT_DATE, $1, $2, 1) ON CONFLICT (day, path) DO UPDATE SET visits = aeroam_analytics_daily.visits + EXCLUDED.visits, page_views = aeroam_analytics_daily.page_views + 1",
      [path, newVisit ? 1 : 0]
    );
    await client.query(
      "INSERT INTO aeroam_analytics_daily_visitors (day, visitor_hash) VALUES (CURRENT_DATE, $1) ON CONFLICT DO NOTHING",
      [visitorHash]
    );
    await client.query("COMMIT");
    return response.json({ tracked: true });
  } catch (error) {
    if (client) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Page-view analytics transaction could not be rolled back:", rollbackError.message);
      }
    }
    console.error("Page-view analytics could not be saved:", error.message);
    return apiError(response, 503, "analytics_unavailable", "Analytics storage is temporarily unavailable.");
  } finally {
    client?.release();
  }
});

async function getOwnerAdmin(request) {
  const ownerEmail = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  if (!ownerEmail || !accountPool) return null;
  const user = await getAccountSession(request);
  return user && user.email.toLowerCase() === ownerEmail ? user : null;
}

function verifyAdminPassword(request, response) {
  const token = getSessionToken(request);
  const attemptKey = createHash("sha256").update(token).digest("hex");
  const now = Date.now();
  const previous = adminPasswordAttempts.get(attemptKey);
  if (previous?.blockedUntil > now) {
    const retryAfter = Math.ceil((previous.blockedUntil - now) / 1000);
    response.setHeader("Retry-After", String(retryAfter));
    return { valid: false, locked: true, retryAfter };
  }

  const expected = Buffer.from(process.env.ADMIN_PASSWORD || "");
  const provided = Buffer.from(request.get("x-admin-password") || "");
  if (expected.length >= 32 && expected.length === provided.length && timingSafeEqual(expected, provided)) {
    adminPasswordAttempts.delete(attemptKey);
    return { valid: true, locked: false, retryAfter: 0 };
  }

  const failures = previous?.resetAt > now ? previous.failures + 1 : 1;
  const blockedUntil = failures >= adminPasswordMaxFailures ? now + adminPasswordWindowMs : 0;
  adminPasswordAttempts.set(attemptKey, { failures, resetAt: now + adminPasswordWindowMs, blockedUntil });
  if (adminPasswordAttempts.size > 1000) {
    for (const [key, attempt] of adminPasswordAttempts) {
      if (attempt.resetAt <= now && attempt.blockedUntil <= now) adminPasswordAttempts.delete(key);
    }
    while (adminPasswordAttempts.size > 1000) {
      adminPasswordAttempts.delete(adminPasswordAttempts.keys().next().value);
    }
  }
  const retryAfter = blockedUntil ? Math.ceil((blockedUntil - now) / 1000) : 0;
  if (retryAfter) response.setHeader("Retry-After", String(retryAfter));
  return { valid: false, locked: Boolean(blockedUntil), retryAfter };
}

app.get("/api/admin/access", async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  if (!process.env.ADMIN_EMAIL || Buffer.byteLength(process.env.ADMIN_PASSWORD || "") < 32 || !accountPool) {
    return response.json({ allowed: false });
  }
  try {
    return response.json({ allowed: Boolean(await getOwnerAdmin(request)) });
  } catch (error) {
    console.error("Owner admin authorization failed:", error.message);
    return apiError(response, 503, "admin_unavailable", "Admin access is temporarily unavailable.");
  }
});

app.get("/api/admin/analytics", async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  if (!accountPool || !process.env.ADMIN_EMAIL) {
    return apiError(response, 503, "admin_not_configured", "Set DATABASE_URL and ADMIN_EMAIL in the Render service environment.");
  }
  if (Buffer.byteLength(process.env.ADMIN_PASSWORD || "") < 32) {
    return apiError(response, 503, "admin_password_not_configured", "Set ADMIN_PASSWORD to a secret at least 32 bytes long in the Render service environment.");
  }
  try {
    const user = await getAccountSession(request);
    if (!user) return apiError(response, 401, "admin_login_required", "Sign in to the AeroAM account configured as the owner.");
    if (user.email.toLowerCase() !== process.env.ADMIN_EMAIL.trim().toLowerCase()) {
      return apiError(response, 403, "owner_account_mismatch", "The signed-in account email does not match ADMIN_EMAIL in Render.");
    }
    const passwordCheck = verifyAdminPassword(request, response);
    if (!passwordCheck.valid) {
      return apiError(
        response,
        passwordCheck.locked ? 429 : 403,
        passwordCheck.locked ? "admin_rate_limited" : "admin_password_invalid",
        passwordCheck.locked
          ? "Too many failed admin password attempts. Try again later."
          : "The entered password does not match ADMIN_PASSWORD configured in Render.",
        passwordCheck.retryAfter || undefined
      );
    }
    await ensureAnalyticsSchema();
    const [totals, periods, pages, recent, trend] = await Promise.all([
      accountPool.query(`
        SELECT COUNT(*) AS unique_visitors, COALESCE(SUM(total_visits), 0) AS total_visits,
          COALESCE(SUM(page_views), 0) AS page_views
        FROM aeroam_analytics_visitors
      `),
      accountPool.query(`
        WITH ranges AS (
          SELECT 'today' AS period, CURRENT_DATE AS start_day
          UNION ALL SELECT 'week', CURRENT_DATE - 6
          UNION ALL SELECT 'month', CURRENT_DATE - 29
        )
        SELECT ranges.period, COALESCE(SUM(daily.visits), 0) AS visits,
          COALESCE(SUM(daily.page_views), 0) AS page_views,
          (SELECT COUNT(DISTINCT visitor_hash) FROM aeroam_analytics_daily_visitors
            WHERE day >= ranges.start_day AND day <= CURRENT_DATE) AS unique_visitors
        FROM ranges
        LEFT JOIN aeroam_analytics_daily daily ON daily.day >= ranges.start_day AND daily.day <= CURRENT_DATE
        GROUP BY ranges.period, ranges.start_day
      `),
      accountPool.query(`
        SELECT path, SUM(page_views) AS page_views
        FROM aeroam_analytics_daily
        GROUP BY path
        ORDER BY SUM(page_views) DESC, path
        LIMIT 8
      `),
      accountPool.query(`
        SELECT SUBSTRING(visitor_hash, 1, 8) AS visitor_id, last_seen, total_visits, page_views, last_path
        FROM aeroam_analytics_visitors
        ORDER BY last_seen DESC
        LIMIT 12
      `),
      accountPool.query(`
        SELECT days.day::date::text AS day, COALESCE(SUM(daily.visits), 0) AS visits,
          COALESCE(SUM(daily.page_views), 0) AS page_views,
          (SELECT COUNT(*) FROM aeroam_analytics_daily_visitors visitors WHERE visitors.day = days.day::date) AS unique_visitors
        FROM generate_series(CURRENT_DATE - 29, CURRENT_DATE, INTERVAL '1 day') AS days(day)
        LEFT JOIN aeroam_analytics_daily daily ON daily.day = days.day::date
        GROUP BY days.day ORDER BY days.day
      `)
    ]);
    return response.json({
      totals: totals.rows[0],
      periods: periods.rows,
      pages: pages.rows,
      recent: recent.rows,
      trend: trend.rows
    });
  } catch (error) {
    console.error("Owner analytics lookup failed:", error.message);
    return apiError(response, 503, "analytics_unavailable", "Analytics data is temporarily unavailable.");
  }
});

app.get("/api/airports", async (request, response) => {
  const keys = ["west", "south", "east", "north"];
  const values = Object.fromEntries(keys.map((key) => [key, Number(request.query[key])]));
  const longitudeWidth = values.west <= values.east ? values.east - values.west : 360 - values.west + values.east;
  if (keys.some((key) => request.query[key] === undefined || !Number.isFinite(values[key])) ||
      values.south < -85 || values.north > 85 || values.south >= values.north ||
      values.west < -180 || values.west > 180 || values.east < -180 || values.east > 180 ||
      values.west === values.east || values.north - values.south > 32 || longitudeWidth > 56) {
    return apiError(response, 400, "invalid_bounds", "Airport lookup bounds are invalid or too wide.");
  }

  const bounds = Object.fromEntries(keys.map((key) => [key, Number(values[key].toFixed(3))]));
  const cacheKey = keys.map((key) => bounds[key]).join(",");
  const cached = airportCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 600_000) {
    response.setHeader("X-AeroAM-Cache", "HIT");
    return response.json({ airports: cached.airports });
  }
  if (airportCache.has(`${cacheKey}:pending`)) {
    try {
      const airports = await airportCache.get(`${cacheKey}:pending`);
      response.setHeader("X-AeroAM-Cache", "COALESCED");
      return response.json({ airports });
    } catch (error) {
      console.error("Airport dataset lookup failed:", error.message);
      return apiError(response, 502, "airport_data_unavailable", "Airport data is temporarily unavailable.");
    }
  }

  const lookup = (async () => {
    const dataset = await getAirportDataset();
    const airports = dataset.airports.filter((airport) => {
      const inLongitudeRange = bounds.west <= bounds.east
        ? airport.lon >= bounds.west && airport.lon <= bounds.east
        : airport.lon >= bounds.west || airport.lon <= bounds.east;
      return airport.lat >= bounds.south && airport.lat <= bounds.north && inLongitudeRange;
    });
    airportCache.set(cacheKey, { airports, fetchedAt: Date.now() });
    return airports;
  })();
  airportCache.set(`${cacheKey}:pending`, lookup);
  try {
    const airports = await lookup;
    response.setHeader("X-AeroAM-Cache", "MISS");
    return response.json({ airports });
  } catch (error) {
    console.error("Airport dataset lookup failed:", error.message);
    if (cached) {
      response.setHeader("X-AeroAM-Cache", "STALE");
      return response.json({ airports: cached.airports, stale: true });
    }
    return apiError(response, 502, "airport_data_unavailable", "Airport data is temporarily unavailable.");
  } finally {
    airportCache.delete(`${cacheKey}:pending`);
  }
});

app.get("/api/airport-search", async (request, response) => {
  const query = String(request.query.q || "").trim().slice(0, 100);
  if (query.length < 2) return apiError(response, 400, "invalid_query", "Enter at least two characters to search airports.");
  try {
    const dataset = await getAirportDataset();
    const normalized = query.toLowerCase();
    const matches = dataset.airports.filter((airport) =>
      [airport.name, airport.icao, airport.iata, airport.municipality, airport.country]
        .some((value) => String(value || "").toLowerCase().includes(normalized))
    ).sort((a, b) => {
      const aExact = [a.icao, a.iata].some((value) => String(value || "").toLowerCase() === normalized);
      const bExact = [b.icao, b.iata].some((value) => String(value || "").toLowerCase() === normalized);
      return Number(bExact) - Number(aExact) || a.name.localeCompare(b.name);
    }).slice(0, 20);
    response.setHeader("Cache-Control", "public, max-age=300");
    return response.json({ airports: matches });
  } catch (error) {
    console.error("Airport search failed:", error.message);
    return apiError(response, 502, "airport_data_unavailable", "Airport search is temporarily unavailable.");
  }
});

app.get("/api/nearest-airport", async (request, response) => {
  const lat = Number(request.query.lat);
  const lon = Number(request.query.lon);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    return apiError(response, 400, "invalid_coordinates", "Provide valid airport search coordinates.");
  }
  try {
    const dataset = await getAirportDataset();
    const distance = (airport) => {
      const radians = (value) => value * Math.PI / 180;
      const dLat = radians(airport.lat - lat), dLon = radians(airport.lon - lon);
      const arc = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat)) * Math.cos(radians(airport.lat)) * Math.sin(dLon / 2) ** 2;
      return 6371 * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
    };
    const nearest = dataset.airports.filter((airport) => airport.icao || airport.iata)
      .map((airport) => ({ airport, distanceKm: distance(airport) }))
      .sort((a, b) => a.distanceKm - b.distanceKm)[0];
    if (!nearest) return apiError(response, 404, "airport_not_found", "No coded airports were found.");
    response.setHeader("Cache-Control", "public, max-age=300");
    return response.json({ ...nearest.airport, distanceKm: nearest.distanceKm });
  } catch (error) {
    console.error("Nearest airport lookup failed:", error.message);
    return apiError(response, 502, "airport_data_unavailable", "Nearest airport lookup is temporarily unavailable.");
  }
});

app.get("/api/quiz-airports", async (request, response) => {
  const difficulty = String(request.query.difficulty || "medium");
  if (!["easy", "medium", "hard", "extreme"].includes(difficulty)) {
    return apiError(response, 400, "invalid_difficulty", "Choose a supported airport quiz difficulty.");
  }
  try {
    const dataset = await getAirportDataset();
    const airports = dataset.airports.filter((airport) => {
      if (!airport.icao || !airport.iata) return false;
      if (difficulty === "easy") return airport.type === "large airport";
      if (difficulty === "medium") return ["large airport", "medium airport"].includes(airport.type);
      if (difficulty === "hard") return ["large airport", "medium airport", "small airport"].includes(airport.type);
      return ["small airport", "heliport", "seaplane base", "balloonport"].includes(airport.type);
    }).slice(0, 4000).map((airport) => ({
      name: airport.name, country: airport.country, icao: airport.icao, iata: airport.iata,
      lat: airport.lat, lon: airport.lon, difficulty: airport.type === "large airport" ? "major"
        : airport.type === "medium airport" ? "common" : "obscure"
    }));
    response.setHeader("Cache-Control", "public, max-age=3600");
    return response.json({ airports });
  } catch (error) {
    console.error("Airport quiz dataset lookup failed:", error.message);
    return apiError(response, 502, "airport_data_unavailable", "Airport quiz data is temporarily unavailable.");
  }
});

function gameRoomError(response, error) {
  if (!(error instanceof collisionRooms.GameRoomError)) return false;
  response.setHeader("Cache-Control", "no-store");
  response.status(error.status).json({
    error: { code: error.code, message: error.message, ...error.details }
  });
  return true;
}

function gameRoomFailure(response, error, operation) {
  if (gameRoomError(response, error)) return;
  console.error(`${operation} failed:`, error.message);
  return apiError(response, 500, "game_room_error", "The game room could not be updated. Please retry.");
}

function gameRoomToken(request) {
  const match = request.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/);
  return match?.[1] || "";
}

app.post("/api/games/gap/rooms", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.status(201).json(collisionRooms.createGapRoom(request.body || {}));
  } catch (error) {
    return gameRoomFailure(response, error, "Creating a Gap flight party");
  }
});

app.post("/api/games/gap/rooms/:roomId/join", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json(collisionRooms.joinGapRoom(request.params.roomId, request.body || {}));
  } catch (error) {
    return gameRoomFailure(response, error, "Joining a Gap flight party");
  }
});

app.get("/api/games/gap/rooms/:roomId", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json(collisionRooms.getGapRoomState(request.params.roomId, gameRoomToken(request)));
  } catch (error) {
    return gameRoomFailure(response, error, "Reading a Gap flight party");
  }
});

app.post("/api/games/gap/rooms/:roomId/run", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json(collisionRooms.updateGapRun(
      request.params.roomId, gameRoomToken(request), request.body || {}
    ));
  } catch (error) {
    return gameRoomFailure(response, error, "Updating a Gap flight run");
  }
});

app.post("/api/games/gap/rooms/:roomId/leave", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json({ left: collisionRooms.leaveGapRoom(request.params.roomId, gameRoomToken(request)) });
  } catch (error) {
    return gameRoomFailure(response, error, "Leaving a Gap flight party");
  }
});

async function getAviationStockData(company) {
  const cached = aviationStockCache.get(company.id);
  if (cached && Date.now() - cached.fetchedAt < aviationStockCacheTtlMs) return cached.data;
  if (aviationStockInFlight.has(company.id)) return aviationStockInFlight.get(company.id);
  const request = (async () => {
    try {
      let prices;
      if (company.listed) {
        const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${company.yahooSymbol}`);
        url.searchParams.set("range", "1y");
        url.searchParams.set("interval", "1d");
        const response = await fetch(url, {
          headers: { Accept: "application/json", "User-Agent": "AeroAM/1.0" },
          signal: AbortSignal.timeout(15_000)
        });
        if (!response.ok) throw new Error(`Yahoo Finance returned HTTP ${response.status}`);
        prices = aviationStockData.parseYahooChart(await response.json());
      } else {
        prices = aviationStockData.createSimulatedPrices(company.id);
      }
      const data = {
        company: {
          id: company.id, name: company.name, ticker: company.ticker,
          exchange: company.exchange, currency: company.currency, listed: company.listed
        },
        dataType: company.listed ? "historical" : "simulated",
        dataLabel: company.listed
          ? "HISTORICAL DAILY CLOSES · NOT REAL-TIME"
          : "SIMULATED PRICE DATA · NOT MARKET DATA",
        sourceLabel: company.listed
          ? `Yahoo Finance · ${company.ticker} · ${company.exchange}`
          : "AeroAM simulation · not market data",
        updatedAt: new Date().toISOString(),
        stale: false,
        prices
      };
      aviationStockCache.set(company.id, { data, fetchedAt: Date.now() });
      return data;
    } catch (error) {
      if (cached && Date.now() - cached.fetchedAt < aviationStockStaleTtlMs) {
        console.warn(`Could not refresh ${company.name} historical prices; serving the cached series:`, error.message);
        return {
          ...cached.data,
          dataLabel: "CACHED HISTORICAL DATA · NOT REAL-TIME",
          stale: true
        };
      }
      throw error;
    }
  })();
  aviationStockInFlight.set(company.id, request);
  try {
    return await request;
  } finally {
    if (aviationStockInFlight.get(company.id) === request) aviationStockInFlight.delete(company.id);
  }
}

app.get("/api/games/aviation-stocks/:companyId", async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  const company = aviationStockData.getCompany(request.params.companyId);
  if (!company) return apiError(response, 404, "stock_company_not_found", "Choose an aviation company from the list.");
  try {
    return response.json(await getAviationStockData(company));
  } catch (error) {
    console.error(`Could not load ${company.name} stock-game prices:`, error.message);
    return apiError(response, 503, "stock_data_unavailable", `Historical prices for ${company.name} are temporarily unavailable. Please retry.`);
  }
});

app.post("/api/games/collision/solo", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json(collisionRooms.createSolo(request.body || {}));
  } catch (error) {
    return gameRoomFailure(response, error, "Creating a collision game");
  }
});

app.post("/api/games/collision/rooms", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.status(201).json(collisionRooms.createRoom(request.body || {}));
  } catch (error) {
    return gameRoomFailure(response, error, "Creating a collision room");
  }
});

app.post("/api/games/collision/rooms/:roomId/join", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json(collisionRooms.joinRoom(request.params.roomId, request.body || {}));
  } catch (error) {
    return gameRoomFailure(response, error, "Joining a collision room");
  }
});

app.get("/api/games/collision/rooms/:roomId", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json(collisionRooms.getRoomState(request.params.roomId, gameRoomToken(request)));
  } catch (error) {
    return gameRoomFailure(response, error, "Reading a collision room");
  }
});

app.post("/api/games/collision/rooms/:roomId/step", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json(collisionRooms.stepRoom(request.params.roomId, gameRoomToken(request), request.body?.input));
  } catch (error) {
    return gameRoomFailure(response, error, "Updating a collision room");
  }
});

app.post("/api/games/collision/rooms/:roomId/leave", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json({ left: collisionRooms.leaveRoom(request.params.roomId, gameRoomToken(request)) });
  } catch (error) {
    return gameRoomFailure(response, error, "Leaving a collision room");
  }
});

app.post("/api/games/atc/solo", async (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json(collisionRooms.createAtcSolo(await atcGameBody(request.body || {})));
  } catch (error) {
    return gameRoomFailure(response, error, "Creating an ATC game");
  }
});

app.post("/api/games/atc/rooms", async (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.status(201).json(collisionRooms.createAtcRoomSession(await atcGameBody(request.body || {})));
  } catch (error) {
    return gameRoomFailure(response, error, "Creating an ATC room");
  }
});

app.post("/api/games/atc/rooms/:roomId/join", async (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json(collisionRooms.joinAtcRoom(
      request.params.roomId, await atcGameBody(request.body || {})
    ));
  } catch (error) {
    return gameRoomFailure(response, error, "Joining an ATC room");
  }
});

app.get("/api/games/atc/rooms/:roomId", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json(collisionRooms.getAtcRoomState(request.params.roomId, gameRoomToken(request)));
  } catch (error) {
    return gameRoomFailure(response, error, "Reading an ATC room");
  }
});

app.post("/api/games/atc/rooms/:roomId/clearance", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json(collisionRooms.issueAtcClearance(
      request.params.roomId, gameRoomToken(request), request.body || {}
    ));
  } catch (error) {
    return gameRoomFailure(response, error, "Issuing an ATC clearance");
  }
});

app.post("/api/games/atc/rooms/:roomId/leave", (request, response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.json({ left: collisionRooms.leaveAtcRoom(request.params.roomId, gameRoomToken(request)) });
  } catch (error) {
    return gameRoomFailure(response, error, "Leaving an ATC room");
  }
});

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === "\"" && text[index + 1] === "\"") {
        value += "\"";
        index += 1;
      } else if (character === "\"") {
        quoted = false;
      } else {
        value += character;
      }
    } else if (character === "\"" && value.length === 0) {
      quoted = true;
    } else if (character === ",") {
      row.push(value);
      value = "";
    } else if (character === "\n") {
      row.push(value.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      value = "";
    } else {
      value += character;
    }
  }
  if (row.length || value) {
    row.push(value.replace(/\r$/, ""));
    rows.push(row);
  }
  if (rows.length < 2) throw new Error("Airport CSV was empty");
  const headers = rows.shift();
  return rows.map((columns) => Object.fromEntries(headers.map((header, index) => [header, columns[index] || ""])));
}

async function getAirportDataset() {
  if (airportDataset && airportDataset.expiresAt > Date.now()) return airportDataset;
  if (airportDatasetRequest) return airportDatasetRequest;
  airportDatasetRequest = (async () => {
    const [airportsResponse, frequenciesResponse] = await Promise.all([
      fetch(`${airportDataUrl}/airports.csv`, { headers: { Accept: "text/csv", "User-Agent": "AeroAM/1.0" }, signal: AbortSignal.timeout(30_000) }),
      fetch(`${airportDataUrl}/airport-frequencies.csv`, { headers: { Accept: "text/csv", "User-Agent": "AeroAM/1.0" }, signal: AbortSignal.timeout(30_000) })
    ]);
    if (!airportsResponse.ok || !frequenciesResponse.ok) {
      throw new Error(`Airport dataset returned HTTP ${airportsResponse.status}/${frequenciesResponse.status}`);
    }
    const [airportRows, frequencyRows] = await Promise.all([airportsResponse.text(), frequenciesResponse.text()]);
    const frequenciesByAirport = new Map();
    for (const frequency of parseCsv(frequencyRows)) {
      const key = frequency.airport_ident;
      if (!key || !frequency.frequency_mhz) continue;
      const entries = frequenciesByAirport.get(key) || [];
      entries.push({
        type: frequency.type || "Radio",
        description: frequency.description || "Frequency",
        frequency: `${frequency.frequency_mhz} MHz`
      });
      frequenciesByAirport.set(key, entries);
    }
    const airports = parseCsv(airportRows).filter((record) =>
      ["large_airport", "medium_airport", "small_airport", "heliport", "seaplane_base", "balloonport"].includes(record.type) &&
      record.name && Number.isFinite(Number(record.latitude_deg)) && Number.isFinite(Number(record.longitude_deg))
    ).map((record) => ({
      ident: record.ident,
      name: record.name,
      lat: Number(record.latitude_deg),
      lon: Number(record.longitude_deg),
      icao: record.gps_code || (/^[A-Z0-9]{4}$/.test(record.ident) ? record.ident : ""),
      iata: record.iata_code || "",
      elevationFt: record.elevation_ft ? Number(record.elevation_ft) : null,
      municipality: record.municipality || "",
      country: record.iso_country || "",
      type: record.type.replaceAll("_", " "),
      frequencies: frequenciesByAirport.get(record.ident) || []
    }));
    airportDataset = { airports, expiresAt: Date.now() + 43_200_000 };
    return airportDataset;
  })();
  try {
    return await airportDatasetRequest;
  } catch (error) {
    if (airportDataset) return airportDataset;
    throw error;
  } finally {
    airportDatasetRequest = undefined;
  }
}

async function getRunwayDataset() {
  if (runwayDataset && runwayDataset.expiresAt > Date.now()) return runwayDataset;
  if (runwayDatasetRequest) return runwayDatasetRequest;
  runwayDatasetRequest = (async () => {
    const response = await fetch(`${airportDataUrl}/runways.csv`, {
      headers: { Accept: "text/csv", "User-Agent": "AeroAM/1.0" },
      signal: AbortSignal.timeout(30_000)
    });
    if (!response.ok) throw new Error(`Runway dataset returned HTTP ${response.status}`);
    const runwaysByAirport = new Map();
    for (const record of parseCsv(await response.text())) {
      if (["1", "yes", "true"].includes(String(record.closed || "").trim().toLowerCase())) continue;
      const leLat = Number(record.le_latitude_deg);
      const leLon = Number(record.le_longitude_deg);
      const heLat = Number(record.he_latitude_deg);
      const heLon = Number(record.he_longitude_deg);
      if (!record.airport_ident ||
          ![leLat, leLon, heLat, heLon].every(Number.isFinite) ||
          Math.abs(leLat) > 85 || Math.abs(heLat) > 85 ||
          Math.abs(leLon) > 180 || Math.abs(heLon) > 180 ||
          (leLat === heLat && leLon === heLon)) continue;
      const runways = runwaysByAirport.get(record.airport_ident) || [];
      const lengthFt = Number(record.length_ft);
      runways.push({
        leIdent: record.le_ident || "LE",
        heIdent: record.he_ident || "HE",
        leLat, leLon, heLat, heLon,
        lengthFt: Number.isFinite(lengthFt) && lengthFt > 0 ? lengthFt : null,
        surface: record.surface || ""
      });
      runwaysByAirport.set(record.airport_ident, runways);
    }
    for (const [ident, runways] of runwaysByAirport) {
      runwaysByAirport.set(ident, runways
        .sort((first, second) => (second.lengthFt || 0) - (first.lengthFt || 0))
        .slice(0, 8));
    }
    runwayDataset = { runwaysByAirport, expiresAt: Date.now() + 43_200_000 };
    return runwayDataset;
  })();
  try {
    return await runwayDatasetRequest;
  } catch (error) {
    if (runwayDataset) return runwayDataset;
    throw error;
  } finally {
    runwayDatasetRequest = undefined;
  }
}

async function atcGameBody(body) {
  const icao = typeof body?.airport?.icao === "string" ? body.airport.icao.trim().toUpperCase() : "";
  if (!/^[A-Z0-9]{4}$/.test(icao)) {
    throw new collisionRooms.GameRoomError(400, "invalid_airport", "Choose a valid ICAO-coded airport.");
  }
  let airport;
  let runways;
  try {
    const dataset = await getAirportDataset();
    airport = dataset.airports.find((entry) => entry.icao === icao);
    if (!airport) throw new collisionRooms.GameRoomError(400, "invalid_airport", "That airport is not in the AeroAM airport dataset.");
    const runwayData = await getRunwayDataset();
    runways = runwayData.runwaysByAirport.get(airport.ident) || [];
  } catch (error) {
    if (error instanceof collisionRooms.GameRoomError) throw error;
    throw new collisionRooms.GameRoomError(503, "runway_data_unavailable", "Airport runway data is temporarily unavailable.");
  }
  if (!runways.length) {
    throw new collisionRooms.GameRoomError(422, "runway_data_unavailable", "No runway coordinates are available for that airport. Choose another ICAO-coded airport.");
  }
  return {
    ...body,
    airport: {
      icao: airport.icao,
      name: airport.name,
      country: airport.country,
      lat: airport.lat,
      lon: airport.lon,
      runways
    }
  };
}

app.get("/api/iss", async (_request, response) => {
  if (issCache && Date.now() - issCache.fetchedAt < 5_000) {
    response.setHeader("X-AeroAM-Cache", "HIT");
    return response.json(issCache.data);
  }
  if (!issRequest) {
    issRequest = (async () => {
      const upstream = await fetch("https://api.wheretheiss.at/v1/satellites/25544", {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(10_000)
      });
      if (!upstream.ok) throw new Error(`ISS position service returned HTTP ${upstream.status}`);
      const data = await upstream.json();
      if (!Number.isFinite(data.latitude) || !Number.isFinite(data.longitude)) {
        throw new Error("ISS position service returned invalid coordinates");
      }
      issCache = { data, fetchedAt: Date.now() };
      return data;
    })();
  }
  try {
    const data = await issRequest;
    response.setHeader("X-AeroAM-Cache", "MISS");
    return response.json(data);
  } catch (error) {
    console.error("ISS position lookup failed:", error.message);
    return apiError(response, 502, "iss_unavailable", "ISS position is temporarily unavailable.");
  } finally {
    issRequest = undefined;
  }
});

app.get("/api/metar", async (request, response) => {
  const icao = String(request.query.ids || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{3,4}$/.test(icao)) return apiError(response, 400, "invalid_airport", "Provide a valid airport identifier.");
  const cached = metarCache.get(icao);
  if (cached && Date.now() - cached.fetchedAt < 600_000) {
    response.setHeader("X-AeroAM-Cache", "HIT");
    return response.json(cached.data);
  }
  try {
    const upstream = await fetch(`https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(icao)}&format=json`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10_000)
    });
    if (!upstream.ok) throw new Error(`Aviation Weather returned HTTP ${upstream.status}`);
    const data = await upstream.json();
    if (!Array.isArray(data)) throw new Error("Aviation Weather returned an invalid METAR response");
    metarCache.set(icao, { data, fetchedAt: Date.now() });
    return response.json(data);
  } catch (error) {
    console.error(`METAR lookup failed for ${icao}:`, error.message);
    if (cached) return response.json(cached.data);
    return apiError(response, 502, "metar_unavailable", "Airport weather is temporarily unavailable.");
  }
});

app.get("/api/geocode", async (request, response) => {
  const query = typeof request.query.q === "string" ? request.query.q.trim() : "";
  if (query.length < 2 || query.length > 120) return apiError(response, 400, "invalid_query", "Enter a place name between 2 and 120 characters.");
  const cacheKey = query.toLowerCase();
  const cached = geocodeCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 3_600_000) {
    response.setHeader("X-AeroAM-Cache", "HIT");
    return response.json(cached.data);
  }
  if (geocodePending.has(cacheKey)) {
    try {
      return response.json(await geocodePending.get(cacheKey));
    } catch (error) {
      console.error("Place search failed:", error.message);
      return apiError(response, 502, "geocode_unavailable", "Place search is temporarily unavailable.");
    }
  }
  const lookup = (async () => {
    const queued = geocodeQueue.then(async () => {
      const waitMs = Math.max(0, 1000 - (Date.now() - geocodeLastRequestAt));
      if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs));
      geocodeLastRequestAt = Date.now();
      const params = new URLSearchParams({ q: query, format: "jsonv2", addressdetails: "1", limit: "5", extratags: "1" });
      return fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
        headers: { Accept: "application/json", "User-Agent": "AeroAM/1.0 (+https://github.com/Arny200/AeroAM)" },
        signal: AbortSignal.timeout(12_000)
      });
    });
    geocodeQueue = queued.catch(() => undefined);
    const upstream = await queued;
    if (!upstream.ok) throw new Error(`Nominatim returned HTTP ${upstream.status}`);
    const data = await upstream.json();
    if (!Array.isArray(data)) throw new Error("Nominatim returned an invalid search response");
    geocodeCache.set(cacheKey, { data, fetchedAt: Date.now() });
    return data;
  })();
  geocodePending.set(cacheKey, lookup);
  try {
    return response.json(await lookup);
  } catch (error) {
    console.error("Place search failed:", error.message);
    return apiError(response, 502, "geocode_unavailable", "Place search is temporarily unavailable.");
  } finally {
    geocodePending.delete(cacheKey);
  }
});

app.get("/api/radio", async (_request, response) => {
  if (Date.now() < radioCache.expiresAt) {
    response.setHeader("X-AeroAM-Cache", "HIT");
    return response.json({ stations: withCork96fm(radioCache.stations) });
  }
  try {
    const upstream = await fetch("https://de1.api.radio-browser.info/json/stations/bycountrycodeexact/IE?limit=60&order=votes&reverse=true&hidebroken=true", {
      headers: { Accept: "application/json", "User-Agent": "AeroAM/1.0" },
      signal: AbortSignal.timeout(12_000)
    });
    if (!upstream.ok) throw new Error(`Radio Browser returned HTTP ${upstream.status}`);
    const data = await upstream.json();
    radioCache.stations = data.filter((station) => typeof station.name === "string" && /^https:\/\//i.test(station.url_resolved || ""))
      .map((station) => ({ name: station.name, url: station.url_resolved, homepage: station.homepage || "" }));
    radioCache.expiresAt = Date.now() + 3_600_000;
    return response.json({ stations: withCork96fm(radioCache.stations) });
  } catch (error) {
    console.error("Radio station lookup failed:", error.message);
    radioCache.stations = withCork96fm([]);
    radioCache.expiresAt = Date.now() + 300_000;
    return response.json({ stations: radioCache.stations, warning: "The station directory is unavailable; Cork's 96FM official player is still available." });
  }
});

function withCork96fm(stations) {
  if (stations.some((station) => /cork'?s?\s*96fm/i.test(station.name))) return stations;
  return [...stations, {
    name: "Cork's 96FM · official player",
    url: "",
    externalUrl: "https://onicplayer.ie/play/96fm",
    homepage: "https://www.96fm.ie/"
  }];
}

function decodeFeedText(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ").trim();
}

app.get("/api/incidents", async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  if (request.query.refresh !== "1" && Date.now() < incidentCache.expiresAt) {
    response.setHeader("X-AeroAM-Cache", "HIT");
    return response.json({ incidents: incidentCache.incidents });
  }
  try {
    if (!incidentRequest) {
      incidentRequest = (async () => {
        const upstream = await fetch("https://avherald.com/h?list=&opt=0", {
          headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0 AeroAM/1.0" },
          signal: AbortSignal.timeout(15_000)
        });
        if (!upstream.ok) throw new Error(`Aviation Herald returned HTTP ${upstream.status}`);
        const html = await upstream.text();
        const incidentLinks = new Map([...html.matchAll(/<a\b[^>]*href=["'](\/h\?article=[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
          .map(([, path, markup]) => [path.split("&")[0], { path: path.split("&")[0], title: decodeFeedText(markup) }])
          .filter(([, incident]) => incident.title && /\b(?:at|near|enroute|on)\b.*\b(?:19|20)\d{2}\b/i.test(incident.title)));
        const incidents = [...incidentLinks.values()].map(({ path, title }) => {
          const details = title.match(/^(.+?)\s+((?:A|B|C|E|CRJ|ATR|DH|DHC|BAE|F)\w+)\s+(?:at|near|enroute|on)\s+([^,]+),\s*(.*)$/i);
          const date = title.match(/\b(?:on\s+)?([A-Z][a-z]{2,8}\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?)\b/)?.[1] || "";
          const parsedDate = date ? new Date(date.replace(/(\d)(st|nd|rd|th)\b/i, "$1")) : null;
          if (parsedDate && !/\b\d{4}\b/.test(date)) parsedDate.setFullYear(new Date().getFullYear());
          if (parsedDate && parsedDate > new Date()) parsedDate.setFullYear(parsedDate.getFullYear() - 1);
          const normalizedTitle = title.toLowerCase();
          const severity = /fatal|killed|fatality|death/i.test(normalizedTitle) ? "Critical"
            : /injur|evacuat|fire|collision|runway excursion|overrun|emergency landing/i.test(normalizedTitle) ? "High"
              : /incident|emergency|divert|return|damage|bird strike/i.test(normalizedTitle) ? "Moderate" : "Report";
          return {
            title,
            link: `https://avherald.com${path}`,
            date,
            occurrenceTime: parsedDate && Number.isFinite(parsedDate.getTime()) ? parsedDate.getTime() : null,
            severity,
            operator: details?.[1] || "",
            aircraftType: details?.[2] || "",
            location: details?.[3] || "",
            summary: details?.[4] || title
          };
        }).filter((incident) => incident.occurrenceTime).sort((a, b) => b.occurrenceTime - a.occurrenceTime).slice(0, 20);
        if (!incidents.length) throw new Error("Aviation Herald incident listing contained no dated reports");
        return incidents;
      })().finally(() => {
        incidentRequest = null;
      });
    }
    const incidents = await incidentRequest;
    incidentCache.incidents = incidents;
    incidentCache.expiresAt = Date.now() + 120_000;
    return response.json({ incidents });
  } catch (error) {
    console.error("Aviation incident feed lookup failed:", error.message);
    if (incidentCache.incidents.length) {
      response.setHeader("X-AeroAM-Cache", "STALE");
      return response.json({ incidents: incidentCache.incidents, stale: true });
    }
    return apiError(response, 502, "incidents_unavailable", "The external aviation incident feed is temporarily unavailable.");
  }
});

function apiError(response, status, code, message, retryAfterSeconds) {
  if (retryAfterSeconds) response.setHeader("Retry-After", String(retryAfterSeconds));
  response.status(status).json({ error: { code, message, retryAfterSeconds } });
}

function getFallbackRetryAfterSeconds() {
  const retryTimes = Array.from(fallbackProviderState.values(), (state) => state.retryAt).filter((time) => time > Date.now());
  if (!retryTimes.length) return 5;
  const retryAt = Math.min(...retryTimes);
  const remainingMs = retryAt - Date.now();
  return Math.max(5, Math.min(60, Math.ceil(remainingMs > 0 ? remainingMs / 1000 : 30)));
}

function getQueryBounds(query) {
  const keys = ["lamin", "lomin", "lamax", "lomax"];
  if (keys.some((key) => query[key] === undefined)) {
    return { error: "Provide lamin, lomin, lamax, and lomax." };
  }
  const bounds = Object.fromEntries(keys.map((key) => [key, Number(query[key])]));
  if (Object.values(bounds).some((value) => !Number.isFinite(value))) {
    return { error: "Bounds must be finite decimal numbers." };
  }
  if (bounds.lamin < -90 || bounds.lamax > 90 || bounds.lamin >= bounds.lamax) {
    return { error: "Latitude bounds must be ordered within −90° and 90°." };
  }
  if (bounds.lomin < -180 || bounds.lomax > 180 || bounds.lomin >= bounds.lomax) {
    return { error: "Longitude bounds must be ordered within −180° and 180°." };
  }

  const grid = 0.25;
  return {
    bounds: {
      lamin: Math.max(-90, Math.floor(bounds.lamin / grid) * grid),
      lomin: Math.max(-180, Math.floor(bounds.lomin / grid) * grid),
      lamax: Math.min(90, Math.ceil(bounds.lamax / grid) * grid),
      lomax: Math.min(180, Math.ceil(bounds.lomax / grid) * grid)
    }
  };
}

function distanceKmBetween(lat1, lon1, lat2, lon2) {
  const radians = (value) => value * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const arc = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
}

function isWithinBounds(lat, lon, bounds) {
  const inLongitudeRange = bounds.lomin <= bounds.lomax
    ? lon >= bounds.lomin && lon <= bounds.lomax
    : lon >= bounds.lomin || lon <= bounds.lomax;
  return lat >= bounds.lamin && lat <= bounds.lamax && inLongitudeRange;
}

async function requestFallbackAircraft(bounds) {
  const centerLat = (bounds.lamin + bounds.lamax) / 2;
  const centerLon = (bounds.lomin + bounds.lomax) / 2;
  const corners = [
    [bounds.lamin, bounds.lomin], [bounds.lamin, bounds.lomax],
    [bounds.lamax, bounds.lomin], [bounds.lamax, bounds.lomax]
  ];
  const radiusNm = Math.max(1, Math.min(250, Math.ceil(Math.max(...corners.map(([lat, lon]) =>
    distanceKmBetween(centerLat, centerLon, lat, lon))) / 1.852)));
  const params = [centerLat.toFixed(3), centerLon.toFixed(3), radiusNm,
    bounds.lamin.toFixed(3), bounds.lomin.toFixed(3), bounds.lamax.toFixed(3), bounds.lomax.toFixed(3)].join(",");
  const cached = fallbackCache.get(params);
  if (cached && Date.now() - cached.fetchedAt < fallbackCacheTtlMs) {
    return { ...cached.data, cached: true };
  }
  const coalesced = fallbackInFlight.has(params);
  if (!coalesced) {
    fallbackInFlight.set(params, (async () => {
      const failures = [];
      let emptyResult = null;
      let attempted = false;
      for (const provider of fallbackProviders) {
        const state = fallbackProviderState.get(provider.name);
        if (Date.now() < state.retryAt) continue;
        attempted = true;
        const url = `${provider.url}/lat/${centerLat.toFixed(3)}/lon/${centerLon.toFixed(3)}/dist/${radiusNm}`;
        try {
          const upstream = await fetch(url, {
            headers: { Accept: "application/json", "User-Agent": "AeroAM/1.0" },
            signal: AbortSignal.timeout(8_000)
          });
          if (!upstream.ok) {
            const error = new Error(`${provider.name} returned HTTP ${upstream.status}`);
            error.status = upstream.status;
            if (upstream.status === 429) error.retryAfterSeconds = getRetryAfter(upstream);
            throw error;
          }
          const payload = await upstream.json();
          const aircraftList = payload[provider.aircraftKey];
          if (!Array.isArray(aircraftList)) throw new Error(`${provider.name} returned an invalid aircraft payload`);
          const now = Math.floor(Date.now() / 1000);
          const states = aircraftList.filter((aircraft) =>
            aircraft.hex && Number.isFinite(aircraft.lat) && Number.isFinite(aircraft.lon) &&
            isWithinBounds(aircraft.lat, aircraft.lon, bounds)
          ).map((aircraft) => [
            aircraft.hex, aircraft.flight || "", aircraft.cou || "", now,
            now - Math.max(0, Number(aircraft.seen_pos) || 0), aircraft.lon, aircraft.lat,
            Number.isFinite(aircraft.alt_baro) ? aircraft.alt_baro * 0.3048 : null,
            aircraft.alt_baro === "ground", Number.isFinite(aircraft.gs) ? aircraft.gs * 0.514444 : null,
            Number.isFinite(aircraft.track) ? aircraft.track : null,
            Number.isFinite(aircraft.baro_rate) ? aircraft.baro_rate * 0.00508 : null,
            null, Number.isFinite(aircraft.alt_geom) ? aircraft.alt_geom * 0.3048 : null,
            aircraft.squawk || null, false, 0, null
          ]);
          const data = { time: Number.isFinite(payload.now) ? Math.floor(payload.now) : now, states, source: provider.name, stale: false };
          state.retryAt = 0;
          state.failureDelayMs = 30_000;
          if (!states.length) {
            emptyResult = emptyResult || data;
            continue;
          }
          fallbackCache.set(params, { data, fetchedAt: Date.now() });
          while (fallbackCache.size > 200) fallbackCache.delete(fallbackCache.keys().next().value);
          return data;
        } catch (error) {
          const retryDelay = error.status === 429
            ? error.retryAfterSeconds * 1000
            : error.status === 401 || error.status === 403
              ? 300_000
              : state.failureDelayMs;
          state.retryAt = Date.now() + retryDelay;
          state.failureDelayMs = Math.min(state.failureDelayMs * 2, fallbackMaxRetryMs);
          failures.push(error.message);
          console.error("ADS-B provider request failed:", error.message);
        }
      }
      if (!attempted) {
        const error = new Error("All ADS-B providers are in retry backoff");
        error.code = "provider_backoff";
        throw error;
      }
      if (emptyResult) {
        fallbackCache.set(params, { data: emptyResult, fetchedAt: Date.now() });
        while (fallbackCache.size > 200) fallbackCache.delete(fallbackCache.keys().next().value);
        return emptyResult;
      }
      throw new Error(`All ADS-B providers failed: ${failures.join("; ")}`);
    })());
  }
  try {
    const data = await fallbackInFlight.get(params);
    return { ...data, cached: coalesced };
  } finally {
    fallbackInFlight.delete(params);
  }
}

async function respondWithFallback(bounds, response) {
  try {
    const data = await requestFallbackAircraft(bounds);
    response.setHeader("X-AeroAM-Source", data.source);
    response.setHeader("Cache-Control", "public, max-age=10");
    return response.json(data);
  } catch (error) {
    if (error.code !== "provider_backoff") console.error("ADS-B fallback request failed:", error.message);
    const centerLat = (bounds.lamin + bounds.lamax) / 2;
    const centerLon = (bounds.lomin + bounds.lomax) / 2;
    const corners = [
      [bounds.lamin, bounds.lomin], [bounds.lamin, bounds.lomax],
      [bounds.lamax, bounds.lomin], [bounds.lamax, bounds.lomax]
    ];
    const radiusNm = Math.max(1, Math.min(250, Math.ceil(Math.max(...corners.map(([lat, lon]) =>
      distanceKmBetween(centerLat, centerLon, lat, lon))) / 1.852)));
    const params = [centerLat.toFixed(3), centerLon.toFixed(3), radiusNm,
      bounds.lamin.toFixed(3), bounds.lomin.toFixed(3), bounds.lamax.toFixed(3), bounds.lomax.toFixed(3)].join(",");
    const cached = fallbackCache.get(params);
    if (cached && Date.now() - cached.fetchedAt < staleTtlMs) {
      response.setHeader("X-AeroAM-Source", cached.data.source);
      response.setHeader("X-AeroAM-Cache", "STALE");
      return response.json({ ...cached.data, cached: true, stale: true });
    }
    return null;
  }
}

async function getOpenSkyAccessToken(forceRefresh = false) {
  const clientId = process.env.OPENSKY_CLIENT_ID;
  const clientSecret = process.env.OPENSKY_CLIENT_SECRET;
  if (!clientId && !clientSecret) return null;
  if (!clientId || !clientSecret) {
    throw new Error("OpenSky OAuth requires both OPENSKY_CLIENT_ID and OPENSKY_CLIENT_SECRET");
  }

  if (!forceRefresh && openSkyToken && openSkyToken.expiresAt > Date.now() + 60_000) {
    return openSkyToken.value;
  }
  if (tokenRequest) return tokenRequest;

  tokenRequest = (async () => {
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret
    });
    const response = await fetch(openSkyTokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body,
      signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) {
      throw new Error(`OpenSky OAuth token request returned HTTP ${response.status}`);
    }
    const result = await response.json();
    if (typeof result.access_token !== "string" || !result.access_token) {
      throw new Error("OpenSky OAuth response did not contain an access token");
    }
    openSkyToken = {
      value: result.access_token,
      expiresAt: Date.now() + Math.max(60, Number(result.expires_in) || 1800) * 1000
    };
    return openSkyToken.value;
  })();

  try {
    return await tokenRequest;
  } finally {
    tokenRequest = undefined;
  }
}

function getRetryAfter(response) {
  const secondsHeader = response.headers.get("x-rate-limit-retry-after-seconds");
  const retryHeader = response.headers.get("retry-after");
  const seconds = Number(secondsHeader || retryHeader);
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
  if (retryHeader) {
    const dateDelay = Math.ceil((Date.parse(retryHeader) - Date.now()) / 1000);
    if (Number.isFinite(dateDelay) && dateDelay > 0) return dateDelay;
  }
  return 60;
}

async function requestOpenSky(url, retryUnauthorized = true) {
  const token = await getOpenSkyAccessToken();
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (response.status === 401 && token && retryUnauthorized) {
    openSkyToken = undefined;
    await getOpenSkyAccessToken(true);
    return requestOpenSky(url, false);
  }
  return response;
}

app.get("/api/aircraft", async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  const parsed = getQueryBounds(request.query);
  if (parsed.error) return apiError(response, 400, "invalid_bounds", parsed.error);

  const bounds = parsed.bounds;
  const params = new URLSearchParams({
    lamin: bounds.lamin.toFixed(2),
    lomin: bounds.lomin.toFixed(2),
    lamax: bounds.lamax.toFixed(2),
    lomax: bounds.lomax.toFixed(2),
    extended: "1"
  });
  const cacheKey = params.toString();
  const now = Date.now();
  const cached = cache.get(cacheKey);
  if (cached && now - cached.fetchedAt < cacheTtlMs) {
    response.setHeader("X-AeroAM-Cache", "HIT");
    response.setHeader("X-AeroAM-Source", cached.data.source);
    return response.json({ ...cached.data, cached: true });
  }
  if (now < openSkyRetryAt) {
    const fallback = await respondWithFallback(bounds, response);
    if (fallback) return fallback;
    if (cached && now - cached.fetchedAt < staleTtlMs) {
      response.setHeader("X-AeroAM-Cache", "STALE");
      response.setHeader("X-AeroAM-Source", cached.data.source);
      return response.json({ ...cached.data, cached: true, stale: true, retryAfterSeconds: getFallbackRetryAfterSeconds() });
    }
    return apiError(response, 503, "aircraft_unavailable", "Live aircraft are temporarily unavailable. Retrying shortly.", getFallbackRetryAfterSeconds());
  }
  const isCoalesced = inFlight.has(cacheKey);
  let upstreamRequest = inFlight.get(cacheKey);
  if (!upstreamRequest) {
    const url = `${openSkyApi}/states/all?${params}`;
    upstreamRequest = (async () => {
      const upstream = await requestOpenSky(url);
      if (!upstream.ok) {
        const error = new Error(`OpenSky returned HTTP ${upstream.status}`);
        error.status = upstream.status;
        if (upstream.status === 429) {
          error.retryAfterSeconds = getRetryAfter(upstream);
          openSkyRetryAt = Date.now() + error.retryAfterSeconds * 1000;
        }
        throw error;
      }

      const data = await upstream.json();
      if (!data || !Array.isArray(data.states) && data.states !== null) {
        const error = new Error("OpenSky returned an invalid state vector payload");
        error.status = 502;
        throw error;
      }
      const result = { time: data.time, states: data.states || [], source: "opensky", stale: false };
      openSkyRetryAt = 0;
      openSkyFailureDelayMs = 15_000;
      cache.set(cacheKey, { data: result, fetchedAt: Date.now() });
      while (cache.size > 500) cache.delete(cache.keys().next().value);
      return result;
    })();
    inFlight.set(cacheKey, upstreamRequest);
  }

  try {
    const data = await upstreamRequest;
    response.setHeader("X-AeroAM-Cache", isCoalesced ? "COALESCED" : "MISS");
    response.setHeader("X-AeroAM-Source", data.source);
    return response.json({ ...data, cached: isCoalesced });
  } catch (error) {
    console.error("OpenSky state-vector request failed:", error.message);
    if (error.status !== 429) {
      const delay = error.status === 401 || error.status === 403 ? 300_000 : openSkyFailureDelayMs;
      openSkyRetryAt = Date.now() + delay;
      openSkyFailureDelayMs = Math.min(openSkyFailureDelayMs * 2, 300_000);
    }
    const fallback = await respondWithFallback(bounds, response);
    if (fallback) return fallback;
    const latest = cache.get(cacheKey);
    if (latest && Date.now() - latest.fetchedAt < staleTtlMs) {
      response.setHeader("X-AeroAM-Cache", "STALE");
      response.setHeader("X-AeroAM-Source", latest.data.source);
      return response.json({
        ...latest.data,
        cached: true,
        stale: true,
        retryAfterSeconds: error.status === 429 ? getFallbackRetryAfterSeconds() : error.retryAfterSeconds
      });
    }
    if (error.status === 429) {
      return apiError(response, 503, "aircraft_unavailable", "Live aircraft are temporarily unavailable. Retrying shortly.", getFallbackRetryAfterSeconds());
    }
    if (error.status === 401 || error.status === 403 || error.message.includes("OpenSky OAuth")) {
      return apiError(response, 502, "authentication_failed", "OpenSky authentication failed. Verify OPENSKY_CLIENT_ID and OPENSKY_CLIENT_SECRET.");
    }
    return apiError(response, 502, "upstream_unavailable", "OpenSky live traffic is temporarily unavailable.");
  } finally {
    if (inFlight.get(cacheKey) === upstreamRequest) inFlight.delete(cacheKey);
  }
});

app.get(["/", "/index.html"], (_request, response, next) => {
  response.setHeader("Cache-Control", "no-cache");
  response.sendFile("index.html", { root: publicDirectory }, (error) => {
    if (error) next(error);
  });
});
app.get("/cast", (_request, response, next) => {
  response.setHeader("Cache-Control", "no-cache");
  response.sendFile("cast.html", { root: publicDirectory }, (error) => {
    if (error) next(error);
  });
});
app.get("/app.js", (_request, response, next) => {
  response.setHeader("Cache-Control", "no-store");
  response.sendFile("app.js", { root: publicDirectory }, (error) => {
    if (error) next(error);
  });
});
app.get("/styles.css", (_request, response, next) => {
  response.sendFile("styles.css", { root: publicDirectory }, (error) => {
    if (error) next(error);
  });
});
app.get("/favicon.svg", (_request, response, next) => {
  response.sendFile("favicon.svg", { root: publicDirectory }, (error) => {
    if (error) next(error);
  });
});
app.get("/downloads/AeroAM.apk", (_request, response, next) => {
  response.download("downloads/AeroAM.apk", "AeroAM.apk", { root: publicDirectory }, (error) => {
    if (error && !response.headersSent) next(error);
  });
});
app.get("/downloads/AMVelo.apk", (_request, response, next) => {
  response.download("downloads/AMVelo.apk", "AMVelo.apk", { root: publicDirectory }, (error) => {
    if (error && !response.headersSent) next(error);
  });
});

app.use((_request, response) => {
  response.status(404).type("text/plain").send("Not found");
});

app.listen(port, host, () => {
  console.log(`AeroAM listening on http://${host}:${port}`);
});
