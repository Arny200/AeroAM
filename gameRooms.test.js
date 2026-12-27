"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const rooms = require("./gameRooms");

const origin = { lat: 51.8985, lon: -8.4756 };
const corkAirport = {
  icao: "EICK", name: "Cork Airport", country: "Ireland", lat: 51.849, lon: -8.491,
  runways: [{ leIdent: "17", heIdent: "35", leLat: 51.847, leLon: -8.499, heLat: 51.86, heLon: -8.48, lengthFt: 7000 }]
};
const heathrowAirport = {
  icao: "EGLL", name: "London Heathrow Airport", country: "United Kingdom", lat: 51.47, lon: -0.4543,
  runways: [{ leIdent: "09L", heIdent: "27R", leLat: 51.464, leLon: -0.49, heLat: 51.477, heLon: -0.42, lengthFt: 12_000 }]
};

test("private rooms receive unique codes and expose no player tokens", () => {
  const first = rooms.createRoom({ name: "Aero", color: "#8da8ff", origin });
  const second = rooms.createRoom({ name: "Pilot", color: "#8da8ff", origin });
  try {
    assert.match(first.state.roomCode, /^[A-HJ-NP-Z2-9]{6}$/);
    assert.notEqual(first.state.roomCode, second.state.roomCode);
    assert.equal(JSON.stringify(first.state).includes(first.token), false);
    assert.equal(first.state.availableColors.some((color) => color.value === "#8da8ff"), false);
  } finally {
    rooms.leaveRoom(first.state.roomId, first.token);
    rooms.leaveRoom(second.state.roomId, second.token);
  }
});

test("Gap flight parties sync run scores, preserve best scores, and clean up on leave", () => {
  const host = rooms.createGapRoom({ name: "Host" });
  let guest;
  try {
    assert.match(host.state.roomCode, /^[A-HJ-NP-Z2-9]{6}$/);
    assert.equal(JSON.stringify(host.state).includes(host.token), false);
    guest = rooms.joinGapRoom(host.state.roomCode.toLowerCase(), { name: "Guest" });
    assert.equal(guest.state.roomId, host.state.roomId);
    assert.equal(guest.state.players.length, 2);

    let state = rooms.updateGapRun(host.state.roomId, host.token, { score: 3, status: "flying" });
    const pilot = state.players.find((player) => player.id === state.you);
    assert.equal(pilot.score, 3);
    assert.equal(pilot.bestScore, 3);
    state = rooms.updateGapRun(host.state.roomId, host.token, { score: 0, status: "flying" });
    assert.equal(state.players.find((player) => player.id === state.you).bestScore, 3);
    assert.throws(
      () => rooms.updateGapRun(host.state.roomId, host.token, { score: 1.5, status: "flying" }),
      { code: "invalid_score" }
    );
    assert.throws(
      () => rooms.getGapRoomState(host.state.roomId, "0".repeat(64)),
      { code: "game_session_invalid" }
    );

    rooms.leaveGapRoom(guest.state.roomId, guest.token);
    guest = null;
    rooms.leaveGapRoom(host.state.roomId, host.token);
    assert.throws(() => rooms.getGapRoomState(host.state.roomId, host.token), { code: "room_not_found" });
  } finally {
    if (guest) rooms.leaveGapRoom(guest.state.roomId, guest.token);
    try {
      rooms.leaveGapRoom(host.state.roomId, host.token);
    } catch (error) {
      if (error.code !== "room_not_found") throw error;
    }
  }
});

test("joining rejects a colour already in use and returns available colours", () => {
  const host = rooms.createRoom({ name: "Host", color: "#8da8ff", origin });
  try {
    assert.throws(
      () => rooms.joinRoom(host.state.roomCode, { name: "Guest", color: "#8da8ff" }),
      (error) => error.code === "color_taken" && error.details.availableColors.length === 7
    );
    const guest = rooms.joinRoom(host.state.roomCode, { name: "Guest", color: "#d9ad7c" });
    assert.equal(guest.state.players.length, 2);
    assert.notEqual(guest.state.players[0].color, guest.state.players[1].color);
    rooms.leaveRoom(guest.state.roomId, guest.token);
  } finally {
    rooms.leaveRoom(host.state.roomId, host.token);
  }
});

test("head-on contact awards a point to both pilots", async () => {
  const host = rooms.createRoom({ name: "Host", color: "#8da8ff", origin });
  let guest;
  try {
    guest = rooms.joinRoom(host.state.roomCode, { name: "Guest", color: "#d9ad7c" });
    const hostPlayer = host.state.players.find((player) => player.id === host.state.you);
    const guestPlayer = guest.state.players.find((player) => player.id === guest.state.you);
    const dx = guestPlayer.x - hostPlayer.x;
    const dy = guestPlayer.y - hostPlayer.y;
    const distance = Math.hypot(dx, dy);
    rooms.stepRoom(host.state.roomId, host.token, { x: dx / distance, y: dy / distance });
    rooms.stepRoom(guest.state.roomId, guest.token, { x: -dx / distance, y: -dy / distance });
    await new Promise((resolve) => setTimeout(resolve, 700));
    const hostAfter = rooms.getRoomState(host.state.roomId, host.token);
    const guestAfter = rooms.getRoomState(guest.state.roomId, guest.token);
    assert.ok(hostAfter.players.find((player) => player.id === hostAfter.you).score >= 1);
    assert.ok(guestAfter.players.find((player) => player.id === guestAfter.you).score >= 1);
  } finally {
    if (guest) rooms.leaveRoom(guest.state.roomId, guest.token);
    rooms.leaveRoom(host.state.roomId, host.token);
  }
});

test("server applies validated input and removes rooms when their players leave", async () => {
  const session = rooms.createSolo({ name: "Solo", color: "#8da8ff", origin });
  let left = false;
  try {
    const initial = session.state.players.find((player) => player.id === session.state.you);
    assert.ok(session.state.movement.speed > 0);
    assert.ok(session.state.movement.acceleration > 0);
    assert.equal(typeof initial.vx, "number");
    assert.equal(typeof initial.vy, "number");
    assert.throws(
      () => rooms.stepRoom(session.state.roomId, session.token, { x: "1", y: 0 }),
      { code: "invalid_input" }
    );
    rooms.stepRoom(session.state.roomId, session.token, { x: 1, y: 0 });
    await new Promise((resolve) => setTimeout(resolve, 220));
    const updated = rooms.getRoomState(session.state.roomId, session.token);
    const moved = updated.players.find((player) => player.id === updated.you);
    assert.ok(moved.x > initial.x);
    assert.ok(moved.vx > 0);
    assert.ok(moved.x <= 982);
    assert.equal(updated.players.filter((player) => player.isAI).length, 2);
    rooms.leaveRoom(session.state.roomId, session.token);
    left = true;
    assert.throws(() => rooms.getRoomState(session.state.roomId, session.token), { code: "room_not_found" });
  } finally {
    if (!left) rooms.leaveRoom(session.state.roomId, session.token);
  }
});

test("ATC singleplayer validates an airport and applies landing, go-around, and take-off clearances", () => {
  const session = rooms.createAtcSolo({ name: "Controller", airport: corkAirport });
  try {
    assert.equal(session.state.phase, "playing");
    assert.equal(session.state.airport.icao, "EICK");
    assert.deepEqual(session.state.traffic.map((aircraft) => aircraft.type).sort(), ["arrival", "departure"]);
    assert.equal(JSON.stringify(session.state).includes(session.token), false);
    assert.throws(
      () => rooms.getAtcRoomState(session.state.roomId, "0".repeat(64)),
      { code: "room_not_found" }
    );

    const arrival = session.state.traffic.find((aircraft) => aircraft.type === "arrival");
    const longitudeScale = Math.cos(corkAirport.lat * Math.PI / 180);
    const expectedLandingX = 500 + (corkAirport.runways[0].leLon - corkAirport.lon) *
      111_320 * longitudeScale * 1000 / 30_000;
    const expectedLandingY = 500 - (corkAirport.runways[0].leLat - corkAirport.lat) *
      111_320 * 1000 / 30_000;
    assert.equal(arrival.runwayIdent, "17");
    assert.ok(Math.abs(arrival.target.x - expectedLandingX) < 1);
    assert.ok(Math.abs(arrival.target.y - expectedLandingY) < 1);
    let state = rooms.issueAtcClearance(session.state.roomId, session.token, {
      aircraftId: arrival.id, clearance: "land"
    });
    assert.equal(state.traffic.find((aircraft) => aircraft.id === arrival.id).phase, "landing");
    state = rooms.issueAtcClearance(session.state.roomId, session.token, {
      aircraftId: arrival.id, clearance: "go-around"
    });
    assert.equal(state.traffic.find((aircraft) => aircraft.id === arrival.id).phase, "go-around");

    const departure = state.traffic.find((aircraft) => aircraft.type === "departure");
    state = rooms.issueAtcClearance(session.state.roomId, session.token, {
      aircraftId: departure.id, clearance: "takeoff"
    });
    const clearedDeparture = state.traffic.find((aircraft) => aircraft.id === departure.id);
    const expectedTakeoffX = 500 + (corkAirport.runways[0].heLon - corkAirport.lon) *
      111_320 * longitudeScale * 1000 / 30_000;
    assert.equal(clearedDeparture.phase, "taxiing");
    assert.equal(clearedDeparture.runwayIdent, "35");
    assert.ok(Math.abs(clearedDeparture.target.x - expectedTakeoffX) < 1);
    assert.throws(
      () => rooms.createAtcSolo({ name: "Invalid", airport: { ...corkAirport, icao: "XXX" } }),
      { code: "invalid_airport" }
    );
  } finally {
    rooms.leaveAtcRoom(session.state.roomId, session.token);
  }
});

test("ATC airport centering handles runway endpoints across the antimeridian", () => {
  const session = rooms.createAtcSolo({
    name: "Controller",
    airport: {
      icao: "AAAA", name: "Dateline Airport", country: "International",
      lat: 0, lon: 179.99,
      runways: [{
        leIdent: "09", heIdent: "27",
        leLat: 0, leLon: 179.98, heLat: 0, heLon: -179.99
      }]
    }
  });
  try {
    const longitudeDifference = ((session.state.airport.mapLon - 179.995 + 540) % 360) - 180;
    assert.ok(Math.abs(longitudeDifference) < 0.001);
  } finally {
    rooms.leaveAtcRoom(session.state.roomId, session.token);
  }
});

test("ATC private rooms start together and keep each pilot's airport traffic separate", async () => {
  const host = rooms.createAtcRoomSession({ name: "Host", airport: corkAirport });
  let guest;
  try {
    assert.match(host.state.roomCode, /^[A-HJ-NP-Z2-9]{6}$/);
    guest = rooms.joinAtcRoom(host.state.roomCode, { name: "Guest", airport: heathrowAirport });
    assert.equal(host.state.phase, "lobby");
    assert.equal(guest.state.phase, "countdown");
    assert.equal(host.state.traffic.length, 0);

    await new Promise((resolve) => setTimeout(resolve, 3_200));
    const hostState = rooms.getAtcRoomState(host.state.roomId, host.token);
    const guestState = rooms.getAtcRoomState(guest.state.roomId, guest.token);
    assert.equal(hostState.phase, "playing");
    assert.equal(guestState.phase, "playing");
    assert.equal(hostState.airport.icao, "EICK");
    assert.equal(guestState.airport.icao, "EGLL");
    assert.equal(hostState.traffic.length, 2);
    assert.equal(guestState.traffic.length, 2);
    assert.equal(hostState.players.length, 2);
  } finally {
    if (guest) rooms.leaveAtcRoom(guest.state.roomId, guest.token);
    rooms.leaveAtcRoom(host.state.roomId, host.token);
  }
});

test("ATC collision detection respects horizontal and vertical separation", () => {
  const traffic = [
    { callsign: "AER021", x: 500, y: 500, altitude: 4_000 },
    { callsign: "SKY022", x: 520, y: 510, altitude: 4_500 }
  ];
  assert.equal(rooms.findAtcCollision(traffic)?.map((aircraft) => aircraft.callsign).join(","), "AER021,SKY022");
  traffic[1].altitude = 5_200;
  assert.equal(rooms.findAtcCollision(traffic), null);
  traffic[1].altitude = 4_500;
  traffic[1].x = 540;
  assert.equal(rooms.findAtcCollision(traffic), null);
});

test("ATC awards the room to the last survivor or the longest-surviving pilot", () => {
  assert.equal(rooms.selectAtcWinner([
    { id: "host", alive: false, survivalMs: 12_000 },
    { id: "guest", alive: true, survivalMs: 12_000 }
  ]), "guest");
  assert.equal(rooms.selectAtcWinner([
    { id: "host", alive: false, survivalMs: 19_000 },
    { id: "guest", alive: false, survivalMs: 22_000 }
  ]), "guest");
});
