"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const rooms = require("./gameRooms");

const origin = { lat: 51.8985, lon: -8.4756 };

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
