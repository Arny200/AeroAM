# AeroAM

A responsive aviation dashboard served by Express.

## Run locally

Requires Node.js 20 or newer.

```sh
npm install
npm start
```

Open `http://localhost:3000`. The server uses the `PORT` environment variable when provided and binds to `0.0.0.0`, as required by Render Web Services. `/health` returns `200 OK` for health checks. Browser geolocation requires HTTPS or localhost. The map, fonts, and live data need an internet connection. AeroAM starts in its full-screen Standby Mode and uses the folder menu to navigate.

## Deploy to Render

Create a **Web Service** for this repository and configure:

- **Runtime:** Node
- **Build command:** `npm install && npm run build`
- **Start command:** `npm start`
- **Health check path:** `/health`

Render provides the listening port through `PORT`; no fixed port environment variable is needed.

## Available integrations

- **Map:** MapLibre GL JS vector map styles from OpenFreeMap, with OpenStreetMap attribution. Worldwide airport/aerodrome records and published frequencies come from the public-domain OurAirports dataset, cached by the Express service; overlapping markers are grouped so each airport remains selectable.
- **Aircraft:** OpenSky Network state vectors for the current map bounds, fetched through the same-origin Express endpoint at `/api/aircraft`. The server coalesces identical requests, caches results, refreshes OAuth2 tokens, and honors provider retry windows. When OpenSky is rate-limited or unavailable, the endpoint falls back to ADS-B.lol and then ADS-B.fi, with per-provider backoff and cached responses. The browser does not call either provider directly.
- **Aircraft detail enrichment:** Per-selected-aircraft ADS-B detail via ADS-B.lol, with HexDB fallback when available. Coverage and rate limits vary; unavailable fields are omitted. Available position, registry, route, and type data is shared with the detail panel and configurable Traffic Board.
- **Weather and daylight:** Open-Meteo current conditions, sunrise, and sunset; airport METAR from AviationWeather.gov through the same-origin service.
- **Locations:** Browser geolocation, coordinate entry, and Nominatim place search through a rate-limited same-origin proxy.
- **Radio and music:** Secure Irish radio streams from Radio Browser, Cork's 96FM official player, and the Spotify embed for user-provided track, album, playlist, show, or episode links. The optional Now Playing pill reflects radio playback and Spotify embed playback events.
- **Local tools:** Focus/Pomodoro timer, searchable aircraft reference cards, a locally stored flight log, airport time lookup, carbon comparison estimates, aircraft track replay captured while AeroAM is open, and distance matching for Strava ZIP/GPX/TCX/JSON/CSV exports. Focus Flight Mode animates a simulated route between real airports; it does not represent a live dispatched flight or provide an actual aircraft registration.
- **AR and casting:** Mobile camera-based aircraft direction overlay when camera, location, and motion permissions are available. The folder menu opens a standalone `/cast` standby display that polls the AeroAM server independently of the dashboard tab.
- **Space and flight metrics:** Live speed, altitude, airline-prefix, aircraft category, country-count and average-flight summaries; approximate aircraft-type-based cruise CO₂ rate on selected flights.
- **Games:** Airport quizzes and Gap flight, plus Aircraft Collision and ATC Simulator on the existing MapLibre map. Gap flight ramps obstacle speed gently as scores increase and supports private multiplayer parties with six-character codes/invite links and a live best-score board. ATC includes Airport, Approach, and Area map views, selected-airport labeling, simulated arrivals/departures, clearances, and survival-time competition. ATC taxi, take-off, approach, and landing-roll paths use published runway endpoint coordinates from the cached OurAirports dataset; airports without usable runway data cannot start an ATC game. The Aviation Stock Market guessing game uses historical daily closes for publicly traded aviation companies via a server-side Yahoo Finance request; Aer Lingus, Etihad, Emirates, Qatar Airways, and Air India are explicitly labeled simulated because they are not independently listed. Listed-price responses are cached for six hours, with a labeled stale-cache fallback. Private game rooms use unique six-character invite codes/links and server-authoritative state; real aircraft traffic is hidden while either map game is active. Rooms are temporary, held in server memory, and cleaned up after players disconnect; run one AeroAM server instance for consistent multiplayer room state.
- **Incidents:** Recent aviation headlines from The Aviation Herald, sorted by reported occurrence time by default with severity/type/location sorting.

Settings, accent colour, quiz preferences, flight logs, recently tracked aircraft, and up to 12 hours of sampled aircraft positions are stored in browser local storage. Optional email/password accounts sync preferences and saved data to PostgreSQL, independently of the Render web process, so accounts survive service sleep and restarts.

To enable account sign-in, provision a persistent PostgreSQL database and set its connection string as `DATABASE_URL` in the Render service environment. The server creates its account, session, and account-data tables automatically on first use; no manual SQL migration is required. Set `PGSSLMODE=require` if the database provider requires TLS and its connection URL does not already specify it. Passwords are stored as salted scrypt hashes; long-lived sessions are stored as hashes and issued in secure HTTP-only cookies. Google or Supabase configuration is not used.

Owner analytics use the same PostgreSQL database and create their tables automatically. Set `ADMIN_EMAIL` to the owner's account email and `ADMIN_PASSWORD` to a unique secret of at least 32 characters in the Render service environment. The dashboard API requires both the signed-in owner account and the admin password; it is never sufficient to know just the email. Five failed password attempts lock that session for 15 minutes. Traffic tracking stores an anonymous first-party browser token hash, page paths, and timestamps; IP addresses are not stored. Without `DATABASE_URL`, tracking is disabled.

The AeroAM Android APK is served from `downloads/AeroAM.apk`. The supplied AMVelo APK was byte-identical to AeroAM, so its download remains unavailable until a correct AMVelo build is provided. The `render.yaml` file declares `DATABASE_URL`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` as deployment secrets. Local aircraft replay is not a historical-feed API; it only covers positions collected on this device while AeroAM is open. The aircraft library is a curated reference set, not a complete airframe registry. The standalone cast display requires the AeroAM Render service to remain online. The default theme is AMOLED; the default startup page is full-screen Standby Mode. The About page identifies Arnold Mathew as creator and includes a link to AMVELO.

## Integrations not included

LiveATC audio and procedure/airport charts need supported, licensed provider data; airport cards link to LiveATC's airport search, and chart UI is omitted. Active arrival/departure runway use and scheduled airport movements are not included in the live position source. Airport cards show published frequencies and only report ground aircraft visible in the current position feed.

ACARS message decoding is not available from the connected sources, so no ACARS UI is shown. Aircraft photos are displayed only when provided by the selected aircraft's metadata source.

Public data services are subject to their own terms, quotas, and availability; the OpenSky proxy/cache in this repository is a basic single-instance cache, not a distributed cache or production SLA.

### OpenSky credentials on Render

Create an API client in your OpenSky account, then add these secrets in the Render Web Service **Environment** settings:

- `OPENSKY_CLIENT_ID`
- `OPENSKY_CLIENT_SECRET`

The Render Blueprint declares both as unsynced secrets. The server exchanges them using OpenSky's OAuth2 client-credentials flow, refreshes expired/near-expiry tokens, and retries a single unauthorized request. If credentials are omitted, the server uses OpenSky's anonymous allowance, which is more limited and can return `429` after credits are exhausted. During provider backoff, the server uses the cached ADS-B.lol fallback rather than leaving the map without a live-data source.
