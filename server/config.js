'use strict';

const ARENA_W = 1600;
const ARENA_H = 1000;

const SIM_HZ = 25;
const DT = 1 / SIM_HZ;
const BROADCAST_HZ = 20;
const BROADCAST_INTERVAL_MS = Math.round(1000 / BROADCAST_HZ);

const MAX_PLAYERS_PER_ROOM = 10;
const NEW_ROOM_THRESHOLD = 10;
const MAX_ROOMS = 20;
const EMPTY_ROOM_TTL_MS = 15000;

const VICTORY_MESSAGE = 'Thầy Kiệt chúc các bạn hạnh phúc trên con đường mình đã chọn';
const VICTORY_QUOTE = 'Chọn làm điều mình tin, tin vào điều mình làm';

const TANK_COLORS = [
  '#00f5ff', // Cyan
  '#38ef7d', // Neon green
  '#ffd166', // Gold
  '#ff6b9d', // Neon rose
  '#a78bfa', // Electric violet
  '#38bdf8', // Sky pulse
  '#fb923c', // Solar orange
  '#2dd4bf', // Teal glow
  '#f472b6', // Hot pink
  '#facc15', // Volt yellow
];

const PLAYER_DEFAULTS = {
  radius: 22,
  maxHp: 100,
  speed: 245,
  respawnTime: 5.0,
  invulnTime: 2.5,
  shieldValue: 55,
  shieldDuration: 11.0,
  boostDuration: 8.5,
  boostSpeedMult: 1.35,
  boostFireMult: 1.30,
};

const MAX_WEAPON_UPGRADES = 3;

// 3 weapons: free switch anytime, infinite ammo, each has 3 independent upgrades (levels[0] base -> levels[3] MAX)
const WEAPONS = [
  {
    id: 0,
    key: 'rapid',
    name: 'Liên thanh',
    icon: 'laser',
    color: '#00f5ff',
    speed: 740,
    range: 680,
    bulletRadius: 7,
    levels: [
      { cooldown: 0.19, count: 1, dmg: 18, spreadDeg: 0, offsetSide: 0 },
      { cooldown: 0.18, count: 2, dmg: 13, spreadDeg: 0, offsetSide: 10 },
      { cooldown: 0.16, count: 3, dmg: 11, spreadDeg: 6, offsetSide: 0 },
      { cooldown: 0.14, count: 4, dmg: 10, spreadDeg: 8, offsetSide: 9 },
    ],
  },
  {
    id: 1,
    key: 'spread',
    name: 'Chùm tia',
    icon: 'scatter',
    color: '#ffb703',
    speed: 600,
    range: 430,
    bulletRadius: 8,
    levels: [
      { cooldown: 0.48, count: 3, dmg: 15, spreadDeg: 22 },
      { cooldown: 0.45, count: 5, dmg: 15, spreadDeg: 32 },
      { cooldown: 0.42, count: 7, dmg: 15, spreadDeg: 42 },
      { cooldown: 0.38, count: 9, dmg: 15, spreadDeg: 52 },
    ],
  },
  {
    id: 2,
    key: 'rocket',
    name: 'Đại bác',
    icon: 'cannon',
    color: '#ff2e93',
    speed: 480,
    range: 580,
    bulletRadius: 12,
    aoe: true,
    levels: [
      { cooldown: 0.88, count: 1, dmg: 45, aoeRadius: 90, knockback: 180 },
      { cooldown: 0.80, count: 1, dmg: 62, aoeRadius: 112, knockback: 215 },
      { cooldown: 0.72, count: 1, dmg: 80, aoeRadius: 134, knockback: 250 },
      { cooldown: 0.66, count: 2, dmg: 54, aoeRadius: 145, knockback: 280, offsetSide: 14 },
    ],
  },
];

const PICKUP_TYPES = {
  heal: { key: 'heal', label: 'Hồi máu', color: '#38ef7d', radius: 17, healAmount: 45 },
  upgrade: { key: 'upgrade', label: 'Nâng cấp', color: '#ffd166', radius: 18 },
  shield: { key: 'shield', label: 'Khiên giáp', color: '#00f5ff', radius: 18 },
  speed: { key: 'speed', label: 'Tăng tốc', color: '#ff6b9d', radius: 17 },
};

const PICKUP_TTL = 22.0;

const ENEMY_TYPES = {
  scout: {
    key: 'scout',
    radius: 17,
    hp: 46,
    speed: 148,
    score: 25,
    touchDmg: 14,
    shootCooldown: 0,
    color: '#ff5d8f',
  },
  striker: {
    key: 'striker',
    radius: 21,
    hp: 78,
    speed: 102,
    score: 40,
    touchDmg: 14,
    shootCooldown: 1.95,
    bulletSpeed: 310,
    bulletDmg: 12,
    bulletRange: 560,
    preferredDist: 280,
    color: '#fb8500',
  },
  sniper: {
    key: 'sniper',
    radius: 20,
    hp: 86,
    speed: 88,
    score: 55,
    touchDmg: 14,
    shootCooldown: 2.35,
    bulletSpeed: 400,
    bulletDmg: 16,
    bulletRange: 720,
    preferredDist: 420,
    color: '#c084fc',
  },
  heavy: {
    key: 'heavy',
    radius: 30,
    hp: 210,
    speed: 68,
    score: 100,
    touchDmg: 22,
    shootCooldown: 2.6,
    bulletSpeed: 280,
    bulletDmg: 15,
    bulletRange: 520,
    preferredDist: 260,
    dropPickup: true,
    color: '#ff2e63',
  },
};

const WAVE_INFO = {
  1: {
    title: 'Đợt 1: Bầy Drone Trinh Sát',
    short: 'Đợt 1',
    target: (n) => Math.round(12 + n * 3),
    maxAlive: (n) => Math.min(18, 6 + Math.ceil(n * 1.4)),
    spawnInterval: (n) => Math.max(0.75, 1.85 - n * 0.1),
  },
  2: {
    title: 'Đợt 2: Quân Đoàn Thiết Giáp',
    short: 'Đợt 2',
    target: (n) => Math.round(15 + n * 3.5),
    maxAlive: (n) => Math.min(22, 8 + Math.ceil(n * 1.5)),
    spawnInterval: (n) => Math.max(0.65, 1.65 - n * 0.09),
  },
  3: {
    title: 'Đợt 3: Siêu Boss — Lõi Hủy Diệt Omega',
    short: 'BOSS',
    bossName: 'Lõi Hủy Diệt Omega',
    bossRadius: 62,
    bossHp: (n) => Math.round(1350 + n * 900),
    bossTouchDmg: 26,
  },
};

const CALLSIGNS = [
  'Tia Chớp', 'Sao Băng', 'Bão Neon', 'Phượng Hoàng', 'Rồng Lửa',
  'Sói Bạc', 'Ưng Xanh', 'Sấm Sét', 'Ánh Dương', 'Vệ Tinh',
  'Thiên Hà', 'Hải Âu', 'Chiến Binh', 'Cánh Diều', 'Mũi Tên',
  'Đom Đóm', 'Ngôi Sao', 'Hồng Tâm', 'Lốc Xoáy', 'Bình Minh',
];

function sanitizeName(raw) {
  if (typeof raw === 'string') {
    const cleaned = raw
      .replace(/[\u0000-\u001f\u007f<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 18);
    if (cleaned.length > 0) return cleaned;
  }
  const prefix = CALLSIGNS[Math.floor(Math.random() * CALLSIGNS.length)];
  const num = Math.floor(10 + Math.random() * 89);
  return `${prefix} #${num}`;
}

module.exports = {
  ARENA_W,
  ARENA_H,
  SIM_HZ,
  DT,
  BROADCAST_HZ,
  BROADCAST_INTERVAL_MS,
  MAX_PLAYERS_PER_ROOM,
  NEW_ROOM_THRESHOLD,
  MAX_ROOMS,
  EMPTY_ROOM_TTL_MS,
  VICTORY_MESSAGE,
  VICTORY_QUOTE,
  TANK_COLORS,
  PLAYER_DEFAULTS,
  MAX_WEAPON_UPGRADES,
  WEAPONS,
  PICKUP_TYPES,
  PICKUP_TTL,
  ENEMY_TYPES,
  WAVE_INFO,
  sanitizeName,
};
