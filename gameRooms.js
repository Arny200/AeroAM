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
const collisionRadius = 34;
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
  } while (rooms.has(code));
  return code;
}

function makeRoom(mode, origin) {
  if (rooms.size >= maxActiveRooms) {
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

let lastTickAt = Date.now();
const simulationTimer = setInterval(() => {
  const now = Date.now();
  const deltaSeconds = Math.min((now - lastTickAt) / 1000, 0.1);
  lastTickAt = now;
  for (const room of rooms.values()) simulateRoom(room, deltaSeconds);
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
  maxPlayers,
  maxActiveRooms
};
