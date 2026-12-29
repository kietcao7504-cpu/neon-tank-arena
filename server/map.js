'use strict';

const { ARENA_W, ARENA_H } = require('./config');

// 6 symmetrical glowing energy-shield obstacles with wide corridors (>=180px)
const OBSTACLES = [
  // Top-left & Top-right horizontal shields
  { x: 260, y: 210, w: 200, h: 46 },
  { x: 1140, y: 210, w: 200, h: 46 },
  // Bottom-left & Bottom-right horizontal shields
  { x: 260, y: 744, w: 200, h: 46 },
  { x: 1140, y: 744, w: 200, h: 46 },
  // Inner vertical energy pillars flanking center arena
  { x: 470, y: 420, w: 46, h: 160 },
  { x: 1084, y: 420, w: 46, h: 160 },
];

// 10 well-spaced player spawn points around the center ring (away from obstacles)
const PLAYER_SPAWNS = [
  { x: 800, y: 500 },
  { x: 660, y: 430 },
  { x: 940, y: 430 },
  { x: 660, y: 570 },
  { x: 940, y: 570 },
  { x: 800, y: 340 },
  { x: 800, y: 660 },
  { x: 620, y: 500 },
  { x: 980, y: 500 },
  { x: 800, y: 220 },
];

// Edge enemy spawn portals
const ENEMY_PORTALS = [
  { x: 70, y: 90 },
  { x: 800, y: 60 },
  { x: 1530, y: 90 },
  { x: 60, y: 500 },
  { x: 1540, y: 500 },
  { x: 70, y: 910 },
  { x: 800, y: 940 },
  { x: 1530, y: 910 },
];

function clampToArena(entity) {
  const r = entity.radius || 0;
  if (entity.x < r) entity.x = r;
  else if (entity.x > ARENA_W - r) entity.x = ARENA_W - r;
  if (entity.y < r) entity.y = r;
  else if (entity.y > ARENA_H - r) entity.y = ARENA_H - r;
}

function resolveCircleRect(entity, rect) {
  const r = entity.radius || 0;
  const closestX = Math.max(rect.x, Math.min(entity.x, rect.x + rect.w));
  const closestY = Math.max(rect.y, Math.min(entity.y, rect.y + rect.h));
  const dx = entity.x - closestX;
  const dy = entity.y - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= r * r) return false;

  if (distSq > 0.0001) {
    const dist = Math.sqrt(distSq);
    const push = r - dist;
    entity.x += (dx / dist) * push;
    entity.y += (dy / dist) * push;
  } else {
    // Center is inside rect — push out via shallowest side
    const left = entity.x - rect.x;
    const right = rect.x + rect.w - entity.x;
    const top = entity.y - rect.y;
    const bottom = rect.y + rect.h - entity.y;
    const minPen = Math.min(left, right, top, bottom);
    if (minPen === left) entity.x = rect.x - r;
    else if (minPen === right) entity.x = rect.x + rect.w + r;
    else if (minPen === top) entity.y = rect.y - r;
    else entity.y = rect.y + rect.h + r;
  }
  return true;
}

function resolveCircleObstacles(entity, obstacles = OBSTACLES) {
  let hit = false;
  for (let i = 0; i < obstacles.length; i++) {
    if (resolveCircleRect(entity, obstacles[i])) hit = true;
  }
  clampToArena(entity);
  return hit;
}

function bulletHitsObstacle(x, y, r, obstacles = OBSTACLES) {
  if (x < -r || x > ARENA_W + r || y < -r || y > ARENA_H + r) return true;
  for (let i = 0; i < obstacles.length; i++) {
    const rect = obstacles[i];
    const cx = Math.max(rect.x, Math.min(x, rect.x + rect.w));
    const cy = Math.max(rect.y, Math.min(y, rect.y + rect.h));
    const dx = x - cx;
    const dy = y - cy;
    if (dx * dx + dy * dy <= r * r) return true;
  }
  return false;
}

function pickPickupSpot() {
  for (let attempt = 0; attempt < 25; attempt++) {
    const x = 140 + Math.random() * (ARENA_W - 280);
    const y = 130 + Math.random() * (ARENA_H - 260);
    let blocked = false;
    for (let i = 0; i < OBSTACLES.length; i++) {
      const o = OBSTACLES[i];
      if (x > o.x - 42 && x < o.x + o.w + 42 && y > o.y - 42 && y < o.y + o.h + 42) {
        blocked = true;
        break;
      }
    }
    if (!blocked) return { x, y };
  }
  return { x: ARENA_W / 2, y: ARENA_H / 2 };
}

module.exports = {
  OBSTACLES,
  PLAYER_SPAWNS,
  ENEMY_PORTALS,
  clampToArena,
  resolveCircleObstacles,
  bulletHitsObstacle,
  pickPickupSpot,
};
