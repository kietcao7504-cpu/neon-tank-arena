'use strict';

const {
  SIM_HZ,
  DT,
  BROADCAST_INTERVAL_MS,
  NEW_ROOM_THRESHOLD,
  MAX_ROOMS,
  EMPTY_ROOM_TTL_MS,
} = require('./config');
const GameRoom = require('./room');

class RoomManager {
  constructor() {
    this.rooms = new Map(); // roomId -> GameRoom
    this.playerToRoom = new Map(); // playerId -> roomId
    this.teachers = new Set(); // teacher WebSockets
    this.nextRoomNumber = 1;
    this.nextPlayerId = 1;
    this.avgTickMs = 0;
    this.tickSamples = 0;
    this.teacherDirty = false;

    this.simTimer = null;
    this.broadcastTimer = null;
    this.teacherTimer = null;
  }

  start() {
    if (this.simTimer) return;
    this.simTimer = setInterval(() => this.tickAll(), Math.round(1000 / SIM_HZ));
    this.broadcastTimer = setInterval(() => this.broadcastAll(), BROADCAST_INTERVAL_MS);
    this.teacherTimer = setInterval(() => this.broadcastTeacherState(), 1000);
  }

  stop() {
    if (this.simTimer) clearInterval(this.simTimer);
    if (this.broadcastTimer) clearInterval(this.broadcastTimer);
    if (this.teacherTimer) clearInterval(this.teacherTimer);
    this.simTimer = null;
    this.broadcastTimer = null;
    this.teacherTimer = null;
  }

  createRoom() {
    const num = this.nextRoomNumber++;
    const id = `room-${num}`;
    const room = new GameRoom(id, num, () => {
      this.teacherDirty = true;
    });
    this.rooms.set(id, room);
    this.teacherDirty = true;
    return room;
  }

  // Balanced random matchmaking (never waits to start)
  pickRoomForNewPlayer() {
    const joinable = [];
    for (const room of this.rooms.values()) {
      if (room.isJoinable()) joinable.push(room);
    }

    // Create a new room if none joinable OR every joinable room already has >= threshold players
    const allCrowded = joinable.length > 0 && joinable.every((r) => r.playerCount >= NEW_ROOM_THRESHOLD);
    if ((joinable.length === 0 || allCrowded) && this.rooms.size < MAX_ROOMS) {
      return this.createRoom();
    }

    if (joinable.length === 0) {
      // Fallback: pick least populated playing room or force new
      let best = null;
      for (const room of this.rooms.values()) {
        if (room.status === 'playing' && (!best || room.playerCount < best.playerCount)) {
          best = room;
        }
      }
      return best || this.createRoom();
    }

    // Random among least populated joinable rooms (within +2 of minCount)
    let minCount = Infinity;
    for (let i = 0; i < joinable.length; i++) {
      if (joinable[i].playerCount < minCount) minCount = joinable[i].playerCount;
    }
    const candidates = joinable.filter((r) => r.playerCount <= minCount + 2);
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  assignPlayer(ws, rawName) {
    // If socket was previously assigned, remove cleanly first
    if (ws.playerId) {
      this.removePlayer(ws.playerId);
    }
    const playerId = this.nextPlayerId++;
    ws.playerId = playerId;
    ws.playerName = rawName;

    const room = this.pickRoomForNewPlayer();
    room.addPlayer(playerId, ws, rawName);
    this.playerToRoom.set(playerId, room.id);
    this.teacherDirty = true;
    return { playerId, room };
  }

  handlePlayerMessage(ws, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'join') {
      this.assignPlayer(ws, msg.name);
      return;
    }
    if (msg.t === 'play_again') {
      const name = typeof msg.name === 'string' ? msg.name : (ws.playerName || '');
      this.assignPlayer(ws, name);
      return;
    }
    if (msg.t === 'i' && ws.playerId) {
      const roomId = this.playerToRoom.get(ws.playerId);
      const room = roomId ? this.rooms.get(roomId) : null;
      if (room) room.handleInput(ws.playerId, msg);
    }
  }

  removePlayer(playerId) {
    if (!playerId) return;
    const roomId = this.playerToRoom.get(playerId);
    this.playerToRoom.delete(playerId);
    if (roomId) {
      const room = this.rooms.get(roomId);
      if (room) room.removePlayer(playerId);
    }
    this.teacherDirty = true;
  }

  addTeacher(ws) {
    this.teachers.add(ws);
    ws.send(JSON.stringify(this.buildTeacherPayload()));
  }

  removeTeacher(ws) {
    this.teachers.delete(ws);
  }

  resetAllRooms() {
    const activeSockets = [];
    for (const room of this.rooms.values()) {
      for (const p of room.players.values()) {
        activeSockets.push({ ws: p.ws, name: p.name });
      }
    }
    this.rooms.clear();
    this.playerToRoom.clear();
    this.nextRoomNumber = 1;

    // Gracefully notify and re-assign connected students to fresh rooms
    for (let i = 0; i < activeSockets.length; i++) {
      const { ws, name } = activeSockets[i];
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ t: 'reset' }));
        this.assignPlayer(ws, name);
      }
    }
    this.teacherDirty = true;
    this.broadcastTeacherState();
  }

  tickAll() {
    const t0 = performance.now();
    const now = Date.now();

    for (const [id, room] of this.rooms) {
      room.step(DT);
      if (room.playerCount === 0 && room.emptySince && now - room.emptySince > EMPTY_ROOM_TTL_MS) {
        this.rooms.delete(id);
        this.teacherDirty = true;
      }
    }

    const elapsed = performance.now() - t0;
    this.avgTickMs = this.tickSamples === 0
      ? elapsed
      : this.avgTickMs * 0.92 + elapsed * 0.08;
    this.tickSamples += 1;
  }

  broadcastAll() {
    for (const room of this.rooms.values()) {
      room.broadcastSnapshot();
    }
    if (this.teacherDirty && this.teachers.size > 0) {
      this.broadcastTeacherState();
    }
  }

  buildTeacherPayload() {
    const roomsList = [];
    const globalPlayers = [];
    let victoryRooms = 0;
    let totalPlayers = 0;

    for (const room of this.rooms.values()) {
      const summary = room.getTeacherSummary();
      roomsList.push(summary);
      totalPlayers += summary.playersCount;
      if (summary.status === 'victory') victoryRooms += 1;
      for (let i = 0; i < summary.players.length; i++) {
        globalPlayers.push({
          ...summary.players[i],
          roomName: summary.name,
        });
      }
    }

    roomsList.sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }));
    globalPlayers.sort((a, b) => b.score - a.score || b.bossDamage - a.bossDamage);

    return {
      t: 'teacher',
      totalPlayers,
      totalRooms: roomsList.length,
      victoryRooms,
      avgTickMs: +this.avgTickMs.toFixed(2),
      rooms: roomsList,
      topPlayers: globalPlayers.slice(0, 12),
    };
  }

  broadcastTeacherState() {
    this.teacherDirty = false;
    if (this.teachers.size === 0) return;
    const json = JSON.stringify(this.buildTeacherPayload());
    for (const ws of this.teachers) {
      if (ws.readyState === 1 && ws.bufferedAmount < 65536) {
        ws.send(json);
      }
    }
  }

  getStats() {
    return {
      rooms: this.rooms.size,
      players: this.playerToRoom.size,
      avgTickMs: +this.avgTickMs.toFixed(2),
    };
  }
}

module.exports = RoomManager;
