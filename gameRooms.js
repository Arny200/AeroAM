"use strict";

const { createHash, randomBytes, randomUUID } = require("node:crypto");

const roomCodes = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const disconnectTimeoutMs = 30_000;
const roomCodeLength = 6;
const maxPlayers = 8;
const maxActiveRooms = 100;
const worldSize = 1000;
const aircraftBoundary = 18;
const aircraftSpeed = 230;
const aircraftAcceleration = 1800;
const collisionRadius = 76;
const atcWorldSize = 1000;
const atcWorldSpanMeters = 30_000;
const atcAircraftSpeed = 14;
const atcCollisionRadius = 30;
const atcCollisionAltitudeSeparationFt = 900;
const atcMaxAircraft = 10;
const atcRooms = new Map();
const gapRooms = new Map();
const colorOptions = [
  { value: "#8da8ff", label: "Blue" },
  { value: "#d9ad7c", label: "Sand" },
  { value: "#7fc6a5", label: "Mint" },
  { value: "#d88f8f", label: "Rose" },
  { value: "#bd9be0", label: "Violet" },
  { value: "#d0ca7a", label: "Olive" },
  { value: "#75bfd0", label: "Teal" },
  { value: "#e19ebf", label: "Pink" }
];
const colorsByValue = new Map(colorOptions.map((color) => [color.value, color]));
const rooms = new Map();

class GameRoomError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.name = "GameRoomError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function normalizeName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > 24) {
    throw new GameRoomError(400, "invalid_name", "Enter a pilot name of 1 to 24 characters.");
  }
  return name;
}

function normalizeColor(value) {
  const color = typeof value === "string" ? value.toLowerCase() : "";
  if (!colorsByValue.has(color)) {
    throw new GameRoomError(400, "invalid_color", "Choose an aircraft colour from the available palette.");
  }
  return color;
}

function normalizeOrigin(value) {
  const latitude = value?.lat;
  const longitude = value?.lon;
  if (typeof latitude !== "number" || !Number.isFinite(latitude) || latitude < -84.8 || latitude > 84.8 ||
      typeof longitude !== "number" || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new GameRoomError(400, "invalid_origin", "The selected map location is not valid for this game.");
  }
  return { lat: latitude, lon: longitude };
}

function makeRoomCode() {
  let code;
  do {
    const bytes = randomBytes(roomCodeLength);
    code = Array.from(bytes, (byte) => roomCodes[byte % roomCodes.length]).join("");
  } while (rooms.has(code) || atcRooms.has(code) || gapRooms.has(code));
  return code;
}

function makeRoom(mode, origin) {
  if (rooms.size + atcRooms.size + gapRooms.size >= maxActiveRooms) {
    throw new GameRoomError(503, "rooms_busy", "The game room service is busy. Please retry shortly.");
  }
  const code = mode === "multiplayer" ? makeRoomCode() : "";
  const roomId = code || randomUUID();
  const room = {
    id: roomId,
    code,
    mode,
    origin,
    players: new Map(),
    tokens: new Map(),
    activeCollisions: new Set()
  };
  rooms.set(roomId, room);
  return room;
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function nextSpawn(room) {
  const humansAndBots = room.players.size;
  if (!humansAndBots) return { x: 500, y: 500 };
  const angle = humansAndBots * 2.399963229728653;
  return {
    x: 500 + Math.cos(angle) * 270,
    y: 500 + Math.sin(angle) * 270
  };
}

function addPlayer(room, { name, color, isAI = false }) {
  const spawn = nextSpawn(room);
  const id = randomUUID();
  const now = Date.now();
  const player = {
    id,
    name,
    color,
    isAI,
    score: 0,
    x: spawn.x,
    y: spawn.y,
    vx: 0,
    vy: 0,
    heading: 90,
    input: { x: 0, y: 0 },
    lastSeenAt: now
  };
  room.players.set(id, player);
  if (!isAI) {
    const token = randomBytes(32).toString("hex");
    room.tokens.set(hashToken(token), id);
    return { player, token };
  }
  return { player };
}

function availableColors(room) {
  const taken = new Set([...room.players.values()].map((player) => player.color));
  return colorOptions.filter((color) => !taken.has(color.value));
}

function stateFor(room, playerId) {
  return {
    roomId: room.id,
    roomCode: room.code || null,
    mode: room.mode,
    origin: room.origin,
    maxPlayers,
    movement: {
      speed: aircraftSpeed,
      acceleration: aircraftAcceleration,
      worldSize,
      boundary: aircraftBoundary
    },
    you: playerId,
    availableColors: availableColors(room),
    players: [...room.players.values()].map((player) => ({
      id: player.id,
      name: player.name,
      color: player.color,
      isAI: player.isAI,
      score: player.score,
      x: Math.round(player.x * 100) / 100,
      y: Math.round(player.y * 100) / 100,
      vx: Math.round(player.vx * 100) / 100,
      vy: Math.round(player.vy * 100) / 100,
      heading: Math.round(player.heading * 10) / 10
    }))
  };
}

function sessionResult(room, player, token) {
  return { token, state: stateFor(room, player.id) };
}

function findPlayer(roomId, token) {
  const room = rooms.get(roomId);
  if (!room) throw new GameRoomError(404, "room_not_found", "This game room has ended or no longer exists.");
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
    throw new GameRoomError(401, "game_session_invalid", "Your game session is no longer valid.");
  }
  const playerId = room.tokens.get(hashToken(token));
  const player = playerId && room.players.get(playerId);
  if (!player) throw new GameRoomError(401, "game_session_invalid", "Your game session is no longer valid.");
  return { room, player };
}

function createRoom({ name, color, origin }) {
  const normalizedName = normalizeName(name);
  const normalizedColor = normalizeColor(color);
  const normalizedOrigin = normalizeOrigin(origin);
  const room = makeRoom("multiplayer", normalizedOrigin);
  const { player, token } = addPlayer(room, { name: normalizedName, color: normalizedColor });
  return sessionResult(room, player, token);
}

function createSolo({ name, color, origin }) {
  const pilotName = normalizeName(name);
  const pilotColor = normalizeColor(color);
  const normalizedOrigin = normalizeOrigin(origin);
  const room = makeRoom("solo", normalizedOrigin);
  const { player, token } = addPlayer(room, { name: pilotName, color: pilotColor });
  const bots = colorOptions.filter((option) => option.value !== pilotColor).slice(0, 2);
  bots.forEach((option, index) => addPlayer(room, { name: `Autopilot ${index + 1}`, color: option.value, isAI: true }));
  return sessionResult(room, player, token);
}

function joinRoom(roomId, { name, color }) {
  const normalizedId = String(roomId || "").toUpperCase();
  const room = rooms.get(normalizedId);
  if (!room || room.mode !== "multiplayer") {
    throw new GameRoomError(404, "room_not_found", "That private room does not exist or has ended.");
  }
  const normalizedColor = normalizeColor(color);
  if ([...room.players.values()].some((player) => player.color === normalizedColor)) {
    throw new GameRoomError(409, "color_taken", "That aircraft colour is already being used in this room.", {
      availableColors: availableColors(room)
    });
  }
  if (room.players.size >= maxPlayers) {
    throw new GameRoomError(409, "room_full", "This room is full.");
  }
  const { player, token } = addPlayer(room, { name: normalizeName(name), color: normalizedColor });
  return sessionResult(room, player, token);
}

function normalizeInput(input) {
  let x = input?.x;
  let y = input?.y;
  if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
    throw new GameRoomError(400, "invalid_input", "Aircraft controls must be valid directions.");
  }
  x = Math.max(-1, Math.min(1, x));
  y = Math.max(-1, Math.min(1, y));
  const magnitude = Math.hypot(x, y);
  if (magnitude > 1) {
    x /= magnitude;
    y /= magnitude;
  }
  return { x, y };
}

function stepRoom(roomId, token, input) {
  const { room, player } = findPlayer(roomId, token);
  player.input = normalizeInput(input);
  player.lastSeenAt = Date.now();
  return stateFor(room, player.id);
}

function getRoomState(roomId, token) {
  const { room, player } = findPlayer(roomId, token);
  player.lastSeenAt = Date.now();
  return stateFor(room, player.id);
}

function removePlayer(room, player) {
  room.players.delete(player.id);
  for (const [tokenHash, id] of room.tokens) {
    if (id === player.id) room.tokens.delete(tokenHash);
  }
}

function leaveRoom(roomId, token) {
  const { room, player } = findPlayer(roomId, token);
  removePlayer(room, player);
  if (![...room.players.values()].some((entry) => !entry.isAI)) rooms.delete(room.id);
  return true;
}

function makeGapRoom() {
  if (rooms.size + atcRooms.size + gapRooms.size >= maxActiveRooms) {
    throw new GameRoomError(503, "rooms_busy", "The game room service is busy. Please retry shortly.");
  }
  const code = makeRoomCode();
  const room = { id: code, code, players: new Map(), tokens: new Map() };
  gapRooms.set(room.id, room);
  return room;
}

function addGapPlayer(room, name) {
  const id = randomUUID();
  const token = randomBytes(32).toString("hex");
  const player = { id, name, score: 0, bestScore: 0, status: "ready", lastSeenAt: Date.now() };
  room.players.set(id, player);
  room.tokens.set(hashToken(token), id);
  return { player, token };
}

function gapStateFor(room, playerId) {
  return {
    roomId: room.id,
    roomCode: room.code,
    you: playerId,
    maxPlayers,
    players: [...room.players.values()].map((player) => ({
      id: player.id,
      name: player.name,
      score: player.score,
      bestScore: player.bestScore,
      status: player.status
    }))
  };
}

function findGapPlayer(roomId, token) {
  const room = gapRooms.get(roomId);
  if (!room) throw new GameRoomError(404, "room_not_found", "That Gap flight party has ended or expired.");
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
    throw new GameRoomError(401, "game_session_invalid", "Your Gap flight party session is no longer valid.");
  }
  const playerId = room.tokens.get(hashToken(token));
  const player = playerId && room.players.get(playerId);
  if (!player) throw new GameRoomError(401, "game_session_invalid", "Your Gap flight party session is no longer valid.");
  return { room, player };
}

function createGapRoom({ name }) {
  const normalizedName = normalizeName(name);
  const room = makeGapRoom();
  const { player, token } = addGapPlayer(room, normalizedName);
  return { token, state: gapStateFor(room, player.id) };
}

function joinGapRoom(codeValue, { name }) {
  const code = typeof codeValue === "string" ? codeValue.trim().toUpperCase() : "";
  if (!new RegExp(`^[${roomCodes}]{${roomCodeLength}}$`).test(code)) {
    throw new GameRoomError(400, "invalid_room_code", "Enter a valid six-character Gap flight party code.");
  }
  const room = gapRooms.get(code);
  if (!room) throw new GameRoomError(404, "room_not_found", "That Gap flight party does not exist or has ended.");
  if (room.players.size >= maxPlayers) throw new GameRoomError(409, "room_full", "This Gap flight party is full.");
  const { player, token } = addGapPlayer(room, normalizeName(name));
  return { token, state: gapStateFor(room, player.id) };
}

function getGapRoomState(roomId, token) {
  const { room, player } = findGapPlayer(roomId, token);
  player.lastSeenAt = Date.now();
  return gapStateFor(room, player.id);
}

function updateGapRun(roomId, token, { score, status } = {}) {
  const { room, player } = findGapPlayer(roomId, token);
  if (!Number.isInteger(score) || score < 0 || score > 100_000) {
    throw new GameRoomError(400, "invalid_score", "Gap flight scores must be whole numbers from 0 to 100000.");
  }
  if (!["flying", "crashed"].includes(status)) {
    throw new GameRoomError(400, "invalid_run_status", "Choose a valid Gap flight status.");
  }
  player.score = score;
  player.bestScore = Math.max(player.bestScore, score);
  player.status = status;
  player.lastSeenAt = Date.now();
  return gapStateFor(room, player.id);
}

function leaveGapRoom(roomId, token) {
  const { room, player } = findGapPlayer(roomId, token);
  room.players.delete(player.id);
  for (const [tokenHash, id] of room.tokens) {
    if (id === player.id) room.tokens.delete(tokenHash);
  }
  if (!room.players.size) gapRooms.delete(room.id);
  return true;
}

function simulateGapRooms(now) {
  for (const room of gapRooms.values()) {
    for (const player of [...room.players.values()]) {
      if (now - player.lastSeenAt > disconnectTimeoutMs) {
        room.players.delete(player.id);
        for (const [tokenHash, id] of room.tokens) {
          if (id === player.id) room.tokens.delete(tokenHash);
        }
      }
    }
    if (!room.players.size) gapRooms.delete(room.id);
  }
}

function setAiInput(room, player) {
  const targets = [...room.players.values()].filter((entry) => !entry.isAI);
  if (!targets.length) {
    player.input = { x: 0, y: 0 };
    return;
  }
  const target = targets.reduce((closest, entry) =>
    Math.hypot(entry.x - player.x, entry.y - player.y) < Math.hypot(closest.x - player.x, closest.y - player.y)
      ? entry : closest, targets[0]);
  const dx = target.x - player.x;
  const dy = target.y - player.y;
  const distance = Math.hypot(dx, dy) || 1;
  if (distance < collisionRadius * 3) {
    const orbit = Math.atan2(dy, dx) + Math.PI * 0.72;
    player.input = { x: Math.cos(orbit), y: Math.sin(orbit) };
  } else {
    player.input = { x: dx / distance, y: dy / distance };
  }
}

function applyMovement(player, deltaSeconds) {
  const desiredX = player.input.x * aircraftSpeed;
  const desiredY = player.input.y * aircraftSpeed;
  const acceleration = aircraftAcceleration * deltaSeconds;
  const approach = (current, target) => current < target
    ? Math.min(target, current + acceleration)
    : Math.max(target, current - acceleration);
  player.vx = approach(player.vx, desiredX);
  player.vy = approach(player.vy, desiredY);
  player.x += player.vx * deltaSeconds;
  player.y += player.vy * deltaSeconds;
  if (player.x < aircraftBoundary || player.x > worldSize - aircraftBoundary) {
    player.x = Math.max(aircraftBoundary, Math.min(worldSize - aircraftBoundary, player.x));
    player.vx *= -0.45;
  }
  if (player.y < aircraftBoundary || player.y > worldSize - aircraftBoundary) {
    player.y = Math.max(aircraftBoundary, Math.min(worldSize - aircraftBoundary, player.y));
    player.vy *= -0.45;
  }
  if (Math.hypot(player.vx, player.vy) > 2) {
    player.heading = (Math.atan2(player.vx, -player.vy) * 180 / Math.PI + 360) % 360;
  }
}

function simulateRoom(room, deltaSeconds) {
  for (const player of [...room.players.values()]) {
    if (!player.isAI && Date.now() - player.lastSeenAt > disconnectTimeoutMs) removePlayer(room, player);
  }
  if (![...room.players.values()].some((player) => !player.isAI)) {
    rooms.delete(room.id);
    return;
  }
  for (const player of room.players.values()) {
    if (player.isAI) setAiInput(room, player);
    applyMovement(player, deltaSeconds);
  }
  const activeCollisions = new Set();
  const players = [...room.players.values()];
  for (let firstIndex = 0; firstIndex < players.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < players.length; secondIndex += 1) {
      const first = players[firstIndex];
      const second = players[secondIndex];
      const pairKey = [first.id, second.id].sort().join(":");
      if (Math.hypot(first.x - second.x, first.y - second.y) < collisionRadius) {
        activeCollisions.add(pairKey);
        if (!room.activeCollisions.has(pairKey)) {
          first.score += 1;
          second.score += 1;
        }
      }
    }
  }
  room.activeCollisions = activeCollisions;
}

function normalizeAtcAirport(value) {
  const icao = typeof value?.icao === "string" ? value.icao.trim().toUpperCase() : "";
  const name = typeof value?.name === "string" ? value.name.trim().slice(0, 120) : "";
  const country = typeof value?.country === "string" ? value.country.trim().slice(0, 100) : "";
  const latitude = value?.lat;
  const longitude = value?.lon;
  if (!/^[A-Z0-9]{4}$/.test(icao) || !name ||
      typeof latitude !== "number" || !Number.isFinite(latitude) || latitude < -84.8 || latitude > 84.8 ||
      typeof longitude !== "number" || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new GameRoomError(400, "invalid_airport", "Choose a valid airport with an ICAO code.");
  }
  if (!Array.isArray(value.runways) || !value.runways.length) {
    throw new GameRoomError(422, "runway_data_unavailable", "Choose an airport with published runway coordinates.");
  }
  const runways = value.runways.map((runway) => {
    const leIdent = typeof runway.leIdent === "string" ? runway.leIdent.trim().slice(0, 8) : "";
    const heIdent = typeof runway.heIdent === "string" ? runway.heIdent.trim().slice(0, 8) : "";
    const points = [runway.leLat, runway.leLon, runway.heLat, runway.heLon];
    if (!leIdent || !heIdent || !points.every(Number.isFinite) ||
        Math.abs(runway.leLat) > 84.8 || Math.abs(runway.heLat) > 84.8 ||
        Math.abs(runway.leLon) > 180 || Math.abs(runway.heLon) > 180 ||
        (runway.leLat === runway.heLat && runway.leLon === runway.heLon)) {
      throw new GameRoomError(400, "invalid_runway", "The selected airport has invalid runway coordinates.");
    }
    return {
      leIdent, heIdent,
      leLat: runway.leLat, leLon: runway.leLon,
      heLat: runway.heLat, heLon: runway.heLon,
      lengthFt: typeof runway.lengthFt === "number" && Number.isFinite(runway.lengthFt) ? runway.lengthFt : null
    };
  });
  const endpoints = runways.flatMap((runway) => [
    [runway.leLat, runway.leLon],
    [runway.heLat, runway.heLon]
  ]);
  const longitudeVector = endpoints.reduce((vector, point) => {
    const longitudeRadians = point[1] * Math.PI / 180;
    vector.x += Math.cos(longitudeRadians);
    vector.y += Math.sin(longitudeRadians);
    return vector;
  }, { x: 0, y: 0 });
  return {
    icao, name, country, lat: latitude, lon: longitude, runways,
    mapLat: endpoints.reduce((sum, point) => sum + point[0], 0) / endpoints.length,
    mapLon: Math.atan2(longitudeVector.y, longitudeVector.x) * 180 / Math.PI
  };
}

function makeAtcRoom(mode) {
  if (rooms.size + atcRooms.size + gapRooms.size >= maxActiveRooms) {
    throw new GameRoomError(503, "rooms_busy", "The game room service is busy. Please retry shortly.");
  }
  const code = mode === "multiplayer" ? makeRoomCode() : "";
  const id = code || randomUUID();
  const now = Date.now();
  const room = {
    id,
    code,
    mode,
    phase: mode === "solo" ? "playing" : "lobby",
    createdAt: now,
    startedAt: mode === "solo" ? now : null,
    startAt: mode === "solo" ? now : null,
    winnerId: null,
    revision: 0,
    players: new Map(),
    tokens: new Map()
  };
  atcRooms.set(id, room);
  return room;
}

function addAtcPlayer(room, name, airport) {
  const id = randomUUID();
  const token = randomBytes(32).toString("hex");
  const now = Date.now();
  const player = {
    id,
    name,
    airport,
    alive: true,
    score: 0,
    survivalMs: 0,
    aircraft: [],
    aircraftCounter: 0,
    nextAircraftAt: null,
    lastSeenAt: now,
    collision: null
  };
  room.players.set(id, player);
  room.tokens.set(hashToken(token), id);
  return { player, token };
}

function atcWorldPoint(airport, latitude, longitude) {
  const longitudeScale = Math.max(0.08, Math.cos(airport.lat * Math.PI / 180));
  let longitudeDelta = longitude - airport.lon;
  if (longitudeDelta > 180) longitudeDelta -= 360;
  if (longitudeDelta < -180) longitudeDelta += 360;
  return {
    x: atcWorldSize / 2 + longitudeDelta * 111_320 * longitudeScale * atcWorldSize / atcWorldSpanMeters,
    y: atcWorldSize / 2 - (latitude - airport.lat) * 111_320 * atcWorldSize / atcWorldSpanMeters
  };
}

function runwayWorldGeometry(airport, runway) {
  const le = atcWorldPoint(airport, runway.leLat, runway.leLon);
  const he = atcWorldPoint(airport, runway.heLat, runway.heLon);
  const length = Math.hypot(he.x - le.x, he.y - le.y);
  if (length < 1) throw new GameRoomError(400, "invalid_runway", "A runway is too short to simulate.");
  const direction = { x: (he.x - le.x) / length, y: (he.y - le.y) / length };
  return { le, he, length, direction };
}

function atcHeading(direction) {
  return (Math.atan2(direction.x, -direction.y) * 180 / Math.PI + 360) % 360;
}

function spawnAtcAircraft(player, type, now) {
  const index = player.aircraftCounter++;
  const id = randomUUID();
  const callsignPrefixes = ["AER", "SKY", "NTH", "JET", "AMX", "VLY"];
  const callsign = `${callsignPrefixes[index % callsignPrefixes.length]}${String(index + 21).padStart(3, "0")}`;
  const runwayIndex = Math.floor(index / 2) % player.airport.runways.length;
  const runway = player.airport.runways[runwayIndex];
  const geometry = runwayWorldGeometry(player.airport, runway);
  const runwayPair = `${runway.leIdent}/${runway.heIdent}`;
  if (type === "arrival") {
    const landingAtLe = index % 2 === 0;
    const threshold = landingAtLe ? geometry.le : geometry.he;
    const farThreshold = landingAtLe ? geometry.he : geometry.le;
    const approachDirection = landingAtLe
      ? geometry.direction
      : { x: -geometry.direction.x, y: -geometry.direction.y };
    const holdCenter = {
      x: threshold.x - approachDirection.x * 250,
      y: threshold.y - approachDirection.y * 250
    };
    const orbitAngle = index * 1.7;
    player.aircraft.push({
      id, callsign, type, phase: "holding",
      x: holdCenter.x + Math.cos(orbitAngle) * 26,
      y: holdCenter.y + Math.sin(orbitAngle) * 26,
      altitude: 4_500 + Math.floor(index / (player.airport.runways.length * 2)) * 1_200,
      heading: atcHeading(approachDirection), holdCenter, holdRadius: 26, orbitAngle,
      target: threshold, farThreshold, approachDirection,
      runwayIdent: landingAtLe ? runway.leIdent : runway.heIdent,
      runwayPair, runwayLength: geometry.length, runwayDirection: geometry.direction,
      createdAt: now
    });
    return;
  }
  const startsAtLe = index % 2 === 0;
  const takeoffStart = startsAtLe ? geometry.le : geometry.he;
  const takeoffEnd = startsAtLe ? geometry.he : geometry.le;
  const takeoffDirection = startsAtLe
    ? geometry.direction
    : { x: -geometry.direction.x, y: -geometry.direction.y };
  const queueIndex = player.aircraft.filter((aircraft) => aircraft.type === "departure").length;
  const lateral = 8 + queueIndex * 38;
  const perpendicular = { x: -takeoffDirection.y, y: takeoffDirection.x };
  player.aircraft.push({
    id, callsign, type, phase: "waiting",
    x: takeoffStart.x - takeoffDirection.x * 4 + perpendicular.x * lateral,
    y: takeoffStart.y - takeoffDirection.y * 4 + perpendicular.y * lateral,
    altitude: 0, heading: atcHeading(takeoffDirection),
    takeoffStart, takeoffEnd, takeoffDirection,
    runwayIdent: startsAtLe ? runway.leIdent : runway.heIdent,
    runwayPair, runwayLength: geometry.length, createdAt: now
  });
}

function startAtcRoom(room, now) {
  room.phase = "playing";
  room.startedAt = room.startAt || now;
  for (const player of room.players.values()) initializeAtcPlayer(player, room.startedAt);
  room.revision += 1;
}

function atcStateFor(room, playerId) {
  const you = room.players.get(playerId);
  const now = Date.now();
  const players = [...room.players.values()].map((player) => ({
    id: player.id,
    name: player.name,
    airport: { icao: player.airport.icao, name: player.airport.name },
    alive: player.alive,
    score: player.score,
    survivalMs: room.phase === "playing" && player.alive && room.startedAt
      ? Math.max(0, now - room.startedAt)
      : player.survivalMs
  }));
  return {
    roomId: room.id,
    roomCode: room.code,
    mode: room.mode,
    phase: room.phase,
    startAt: room.startAt,
    startedAt: room.startedAt,
    revision: room.revision,
    winnerId: room.winnerId,
    you: playerId,
    airport: you.airport,
    alive: you.alive,
    score: you.score,
    survivalMs: room.phase === "playing" && you.alive && room.startedAt
      ? Math.max(0, now - room.startedAt)
      : you.survivalMs,
    collision: you.collision,
    traffic: you.aircraft.map((aircraft) => ({ ...aircraft })),
    players,
    maxPlayers
  };
}

function atcSessionFor(room, player, token) {
  return { token, state: atcStateFor(room, player.id) };
}

function initializeAtcPlayer(player, startAt) {
  player.alive = true;
  player.score = 0;
  player.survivalMs = 0;
  player.aircraft = [];
  player.aircraftCounter = 0;
  player.collision = null;
  spawnAtcAircraft(player, "arrival", startAt);
  spawnAtcAircraft(player, "departure", startAt);
  player.nextAircraftAt = startAt + 8_000;
}

function createAtcSolo({ name, airport }) {
  const normalizedName = normalizeName(name);
  const normalizedAirport = normalizeAtcAirport(airport);
  const room = makeAtcRoom("solo");
  const session = addAtcPlayer(room, normalizedName, normalizedAirport);
  initializeAtcPlayer(session.player, room.startedAt);
  return atcSessionFor(room, session.player, session.token);
}

function createAtcRoomSession({ name, airport }) {
  const normalizedName = normalizeName(name);
  const normalizedAirport = normalizeAtcAirport(airport);
  const room = makeAtcRoom("multiplayer");
  const session = addAtcPlayer(room, normalizedName, normalizedAirport);
  return atcSessionFor(room, session.player, session.token);
}

function joinAtcRoom(codeValue, { name, airport }) {
  const code = typeof codeValue === "string" ? codeValue.trim().toUpperCase() : "";
  if (!new RegExp(`^[${roomCodes}]{${roomCodeLength}}$`).test(code)) {
    throw new GameRoomError(400, "invalid_room_code", "Enter a valid six-character room code.");
  }
  const room = atcRooms.get(code);
  if (!room || room.mode !== "multiplayer") {
    throw new GameRoomError(404, "room_not_found", "That ATC room does not exist or has expired.");
  }
  if (room.phase === "playing" || room.phase === "complete") {
    throw new GameRoomError(409, "game_started", "This ATC room has already started.");
  }
  if (room.players.size >= maxPlayers) {
    throw new GameRoomError(409, "room_full", "This ATC room is full.");
  }
  const session = addAtcPlayer(room, normalizeName(name), normalizeAtcAirport(airport));
  if (room.phase === "lobby" && room.players.size >= 2) {
    room.phase = "countdown";
    room.startAt = Date.now() + 3_000;
  }
  room.revision += 1;
  return atcSessionFor(room, session.player, session.token);
}

function findAtcPlayer(roomId, token) {
  const room = atcRooms.get(roomId);
  if (!room || typeof token !== "string") return null;
  const playerId = room.tokens.get(hashToken(token));
  const player = playerId ? room.players.get(playerId) : null;
  return player ? { room, player } : null;
}

function getAtcRoomState(roomId, token) {
  const session = findAtcPlayer(roomId, token);
  if (!session) throw new GameRoomError(404, "room_not_found", "That ATC room has expired.");
  session.player.lastSeenAt = Date.now();
  return atcStateFor(session.room, session.player.id);
}

function issueAtcClearance(roomId, token, { aircraftId, clearance } = {}) {
  const session = findAtcPlayer(roomId, token);
  if (!session) throw new GameRoomError(404, "room_not_found", "That ATC room has expired.");
  const { room, player } = session;
  player.lastSeenAt = Date.now();
  if (room.phase !== "playing" || !player.alive) {
    throw new GameRoomError(409, "game_not_active", "Clearances are unavailable outside active play.");
  }
  const aircraft = player.aircraft.find((entry) => entry.id === aircraftId);
  if (!aircraft) throw new GameRoomError(404, "aircraft_not_found", "Select an active aircraft first.");
  if (clearance === "land" && aircraft.type === "arrival" && aircraft.phase === "holding") {
    aircraft.phase = "landing";
    aircraft.approachDistance = Math.hypot(aircraft.x - aircraft.target.x, aircraft.y - aircraft.target.y);
  } else if (clearance === "takeoff" && aircraft.type === "departure" && aircraft.phase === "waiting") {
    aircraft.phase = "taxiing";
    aircraft.target = aircraft.takeoffStart;
  } else if (clearance === "go-around" && aircraft.type === "arrival" && aircraft.phase === "landing") {
    aircraft.phase = "go-around";
    aircraft.goAroundStage = "missed";
    aircraft.target = {
      x: aircraft.farThreshold.x + aircraft.approachDirection.x * 170,
      y: aircraft.farThreshold.y + aircraft.approachDirection.y * 170
    };
  } else {
    throw new GameRoomError(409, "invalid_clearance", "That clearance is not available for the selected aircraft.");
  }
  room.revision += 1;
  return atcStateFor(room, player.id);
}

function findAtcCollision(aircraft) {
  for (let firstIndex = 0; firstIndex < aircraft.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < aircraft.length; secondIndex += 1) {
      const first = aircraft[firstIndex];
      const second = aircraft[secondIndex];
      if (Math.abs(first.altitude - second.altitude) <= atcCollisionAltitudeSeparationFt &&
          Math.hypot(first.x - second.x, first.y - second.y) <= atcCollisionRadius) {
        return [first, second];
      }
    }
  }
  return null;
}

function selectAtcWinner(players) {
  const survivors = players.filter((player) => player.alive);
  return survivors.length === 1
    ? survivors[0].id
    : [...players].sort((first, second) => second.survivalMs - first.survivalMs)[0]?.id || null;
}

function moveAtcAircraft(aircraft, player, deltaSeconds) {
  const moveToward = (target, speed) => {
    const dx = target.x - aircraft.x;
    const dy = target.y - aircraft.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= speed * deltaSeconds) {
      aircraft.x = target.x;
      aircraft.y = target.y;
      return true;
    }
    aircraft.x += dx / distance * speed * deltaSeconds;
    aircraft.y += dy / distance * speed * deltaSeconds;
    aircraft.heading = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
    return false;
  };

  if (aircraft.phase === "holding") {
    aircraft.orbitAngle += 0.22 * deltaSeconds;
    aircraft.x = aircraft.holdCenter.x + Math.cos(aircraft.orbitAngle) * aircraft.holdRadius;
    aircraft.y = aircraft.holdCenter.y + Math.sin(aircraft.orbitAngle) * aircraft.holdRadius;
    aircraft.heading = (aircraft.orbitAngle * 180 / Math.PI + 90 + 360) % 360;
  } else if (aircraft.phase === "landing") {
    const landed = moveToward(aircraft.target, atcAircraftSpeed);
    const remaining = Math.hypot(aircraft.x - aircraft.target.x, aircraft.y - aircraft.target.y);
    aircraft.altitude = Math.min(aircraft.altitude, remaining * 18);
    if (landed || remaining < 1) {
      aircraft.phase = "landing-roll";
      aircraft.target = aircraft.farThreshold;
      aircraft.altitude = 0;
      aircraft.heading = atcHeading(aircraft.approachDirection);
    }
  } else if (aircraft.phase === "landing-roll") {
    if (moveToward(aircraft.target, atcAircraftSpeed * 0.45)) {
      player.score += 1;
      return false;
    }
  } else if (aircraft.phase === "go-around") {
    const complete = moveToward(aircraft.target, atcAircraftSpeed * 1.15);
    aircraft.altitude = Math.min(5_000, aircraft.altitude + 600 * deltaSeconds);
    if (complete) {
      if (aircraft.goAroundStage === "missed") {
        aircraft.goAroundStage = "rejoin";
        aircraft.target = aircraft.holdCenter;
      } else {
        aircraft.orbitAngle = Math.atan2(aircraft.y - aircraft.holdCenter.y, aircraft.x - aircraft.holdCenter.x);
        aircraft.phase = "holding";
        aircraft.goAroundStage = undefined;
        aircraft.target = undefined;
      }
    }
  } else if (aircraft.phase === "taxiing") {
    aircraft.altitude = 0;
    if (moveToward(aircraft.target, atcAircraftSpeed * 0.6)) {
      aircraft.phase = "takeoff-roll";
      aircraft.target = aircraft.takeoffEnd;
      aircraft.heading = atcHeading(aircraft.takeoffDirection);
    }
  } else if (aircraft.phase === "takeoff-roll") {
    aircraft.altitude = 0;
    if (moveToward(aircraft.target, atcAircraftSpeed * 0.8)) {
      aircraft.phase = "departure";
      aircraft.target = {
        x: aircraft.takeoffEnd.x + aircraft.takeoffDirection.x * 230,
        y: aircraft.takeoffEnd.y + aircraft.takeoffDirection.y * 230
      };
    }
  } else if (aircraft.phase === "departure") {
    aircraft.altitude = Math.min(10_000, aircraft.altitude + 600 * deltaSeconds);
    if (moveToward(aircraft.target, atcAircraftSpeed * 1.1)) {
      player.score += 1;
      return false;
    }
  }
  return true;
}

function finishAtcRoom(room) {
  const players = [...room.players.values()];
  for (const player of players) {
    if (player.alive && room.startedAt) player.survivalMs = Math.max(0, Date.now() - room.startedAt);
  }
  room.phase = "complete";
  room.winnerId = selectAtcWinner(players);
  room.revision += 1;
}

function simulateAtcRoom(room, now, deltaSeconds) {
  for (const player of [...room.players.values()]) {
    if (now - player.lastSeenAt > disconnectTimeoutMs) {
      room.tokens.forEach((playerId, tokenHash) => {
        if (playerId === player.id) room.tokens.delete(tokenHash);
      });
      room.players.delete(player.id);
    }
  }
  if (!room.players.size) {
    atcRooms.delete(room.id);
    return;
  }
  if (room.phase === "countdown" && room.players.size < 2) {
    room.phase = "lobby";
    room.startAt = null;
    room.revision += 1;
  } else if (room.phase === "countdown" && now >= room.startAt) {
    startAtcRoom(room, now);
  }
  if (room.phase !== "playing") return;

  room.revision += 1;
  for (const player of room.players.values()) {
    if (!player.alive) continue;
    player.survivalMs = Math.max(0, now - room.startedAt);
    player.aircraft = player.aircraft.filter((aircraft) => moveAtcAircraft(aircraft, player, deltaSeconds));
    if (now >= player.nextAircraftAt && player.aircraft.length < atcMaxAircraft) {
      spawnAtcAircraft(player, player.aircraftCounter % 2 === 0 ? "arrival" : "departure", now);
      player.nextAircraftAt = now + Math.max(5_000, 8_000 - Math.floor(player.score / 3) * 500);
    }
    const collision = findAtcCollision(player.aircraft);
    if (collision) {
      player.alive = false;
      player.survivalMs = Math.max(0, now - room.startedAt);
      player.collision = { aircraft: collision.map((aircraft) => aircraft.callsign) };
    }
  }
  if (room.mode === "multiplayer" && [...room.players.values()].filter((player) => player.alive).length <= 1) {
    finishAtcRoom(room);
  } else if (room.mode === "solo" && [...room.players.values()].every((player) => !player.alive)) {
    room.phase = "complete";
    room.revision += 1;
  }
}

function leaveAtcRoom(roomId, token) {
  const session = findAtcPlayer(roomId, token);
  if (!session) return false;
  const { room, player } = session;
  room.players.delete(player.id);
  room.tokens.delete(hashToken(token));
  room.revision += 1;
  if (!room.players.size) {
    atcRooms.delete(room.id);
  } else if (room.phase === "countdown" && room.players.size < 2) {
    room.phase = "lobby";
    room.startAt = null;
  } else if (room.phase === "playing" && room.mode === "multiplayer" &&
      [...room.players.values()].filter((entry) => entry.alive).length <= 1) {
    finishAtcRoom(room);
  }
  return true;
}

let lastTickAt = Date.now();
const simulationTimer = setInterval(() => {
  const now = Date.now();
  const deltaSeconds = Math.min((now - lastTickAt) / 1000, 0.1);
  lastTickAt = now;
  for (const room of rooms.values()) simulateRoom(room, deltaSeconds);
  for (const room of [...atcRooms.values()]) simulateAtcRoom(room, now, deltaSeconds);
  simulateGapRooms(now);
}, 50);
simulationTimer.unref();

module.exports = {
  GameRoomError,
  colorOptions,
  createRoom,
  createSolo,
  joinRoom,
  stepRoom,
  getRoomState,
  leaveRoom,
  createGapRoom,
  joinGapRoom,
  getGapRoomState,
  updateGapRun,
  leaveGapRoom,
  createAtcSolo,
  createAtcRoomSession,
  joinAtcRoom,
  getAtcRoomState,
  issueAtcClearance,
  leaveAtcRoom,
  findAtcCollision,
  selectAtcWinner,
  maxPlayers,
  maxActiveRooms
};
