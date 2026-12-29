'use strict';

const {
  ARENA_W,
  ARENA_H,
  DT,
  MAX_PLAYERS_PER_ROOM,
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
} = require('./config');

const {
  OBSTACLES,
  PLAYER_SPAWNS,
  ENEMY_PORTALS,
  clampToArena,
  resolveCircleObstacles,
  bulletHitsObstacle,
  pickPickupSpot,
} = require('./map');

class GameRoom {
  constructor(id, number, onNotifyChange) {
    this.id = id;
    this.number = number;
    this.name = `Phòng ${number}`;
    this.onNotifyChange = onNotifyChange || (() => {});

    this.status = 'playing'; // 'playing' | 'victory'
    this.wave = 1;
    this.waveKills = 0;
    this.waveTarget = WAVE_INFO[1].target(1);
    this.waveBreakTimer = 0;
    this.bossDeathTimer = 0;

    this.players = new Map(); // playerId -> player
    this.enemies = [];
    this.boss = null;
    this.bullets = [];
    this.pickups = [];
    this.telegraphs = [];
    this.pendingEvents = [];

    this.nextEntityId = 1;
    this.enemySpawnTimer = 0.9;
    this.pickupSpawnTimer = 5.5;
    this.colorCursor = 0;

    this.startedAt = Date.now();
    this.finishedAt = null;
    this.emptySince = null;
    this.simTime = 0;
    this.victoryPayload = null;
    this.hasSentVictory = false;
  }

  get playerCount() {
    return this.players.size;
  }

  isJoinable() {
    if (this.status !== 'playing') return false;
    if (this.players.size >= MAX_PLAYERS_PER_ROOM) return false;
    if (this.wave === 3 && this.boss && this.boss.hp < this.boss.maxHp * 0.5) {
      return false;
    }
    return true;
  }

  getActivePlayerCount() {
    return Math.max(1, this.players.size);
  }

  getEnemyHpScale() {
    const n = this.getActivePlayerCount();
    return 1 + (n - 1) * 0.22;
  }

  addPlayer(playerId, ws, rawName) {
    this.emptySince = null;
    const name = sanitizeName(rawName);
    const color = TANK_COLORS[this.colorCursor % TANK_COLORS.length];
    this.colorCursor += 1;

    const spawn = this.pickSafePlayerSpawn();
    const player = {
      id: playerId,
      ws,
      name,
      color,
      x: spawn.x,
      y: spawn.y,
      radius: PLAYER_DEFAULTS.radius,
      angle: 0,
      hp: PLAYER_DEFAULTS.maxHp,
      maxHp: PLAYER_DEFAULTS.maxHp,
      shield: 0,
      shieldTimer: 0,
      boostTimer: 0,
      overdriveTimer: 0,
      invulnTimer: PLAYER_DEFAULTS.invulnTime,
      dead: false,
      respawnTimer: 0,
      weapon: 0,
      weaponUpgrades: [0, 0, 0],
      fireCooldown: 0,
      score: 0,
      kills: 0,
      bossDamage: 0,
      input: {
        mx: 0,
        my: 0,
        aimAngle: 0,
        fire: false,
        autoAim: true,
      },
      lastHitFlash: 0,
    };

    this.players.set(playerId, player);
    const n = this.getActivePlayerCount();

    // Dynamically adjust wave kill targets / Boss HP early in fight
    if (this.wave === 1 || this.wave === 2) {
      this.waveTarget = Math.max(this.waveKills + 3, WAVE_INFO[this.wave].target(n));
    } else if (this.wave === 3 && this.boss && this.boss.hp > this.boss.maxHp * 0.6) {
      const ratio = this.boss.hp / this.boss.maxHp;
      const newMax = WAVE_INFO[3].bossHp(n);
      if (newMax > this.boss.maxHp) {
        this.boss.maxHp = newMax;
        this.boss.hp = Math.round(newMax * ratio);
      }
    }

    // Send init packet
    this.safeSend(ws, JSON.stringify({
      t: 'init',
      id: playerId,
      roomId: this.id,
      roomName: this.name,
      color,
      name,
      arena: { w: ARENA_W, h: ARENA_H },
      obstacles: OBSTACLES,
      weapons: WEAPONS.map((w) => ({ id: w.id, key: w.key, name: w.name, icon: w.icon, color: w.color })),
      wave: this.wave,
      waveTitle: WAVE_INFO[this.wave].title,
    }));

    this.pushEvent('join', player.x, player.y, name, color);
    this.onNotifyChange();
    return player;
  }

  removePlayer(playerId) {
    const existed = this.players.delete(playerId);
    if (existed) {
      if (this.players.size === 0) {
        this.emptySince = Date.now();
      }
      this.onNotifyChange();
    }
    return existed;
  }

  handleInput(playerId, msg) {
    const p = this.players.get(playerId);
    if (!p) return;

    if (typeof msg.mx === 'number' && Number.isFinite(msg.mx)) {
      p.input.mx = Math.max(-1, Math.min(1, msg.mx));
    }
    if (typeof msg.my === 'number' && Number.isFinite(msg.my)) {
      p.input.my = Math.max(-1, Math.min(1, msg.my));
    }
    if (typeof msg.w === 'number' && msg.w >= 0 && msg.w < WEAPONS.length) {
      p.weapon = msg.w | 0;
    }
    if (typeof msg.f === 'boolean') {
      p.input.fire = msg.f;
    } else if (typeof msg.f === 'number') {
      p.input.fire = msg.f === 1;
    }
    if (typeof msg.aa === 'boolean') {
      p.input.autoAim = msg.aa;
    } else if (typeof msg.aa === 'number') {
      p.input.autoAim = msg.aa === 1;
    }
    if (typeof msg.a === 'number' && Number.isFinite(msg.a)) {
      p.input.aimAngle = msg.a;
    }
  }

  pickSafePlayerSpawn() {
    let best = PLAYER_SPAWNS[Math.floor(Math.random() * PLAYER_SPAWNS.length)];
    let bestScore = -1;

    for (let i = 0; i < PLAYER_SPAWNS.length; i++) {
      const s = PLAYER_SPAWNS[i];
      let minDistSq = Infinity;
      for (let j = 0; j < this.enemies.length; j++) {
        const e = this.enemies[j];
        const dx = e.x - s.x;
        const dy = e.y - s.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minDistSq) minDistSq = d2;
      }
      if (this.boss && !this.boss.dead) {
        const dx = this.boss.x - s.x;
        const dy = this.boss.y - s.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minDistSq) minDistSq = d2;
      }
      // Small jitter so simultaneous spawns don't stack identically
      const score = minDistSq + Math.random() * 5000;
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }

    return {
      x: best.x + (Math.random() - 0.5) * 28,
      y: best.y + (Math.random() - 0.5) * 28,
    };
  }

  pushEvent(type, x, y, val = '', color = '', r = 0) {
    if (this.pendingEvents.length < 60) {
      this.pendingEvents.push([type, Math.round(x), Math.round(y), val, color, Math.round(r)]);
    }
  }

  step(dt = DT) {
    this.simTime += dt;
    if (this.players.size === 0) return;

    // Handle victory celebration countdown after Boss dies
    if (this.bossDeathTimer > 0) {
      this.bossDeathTimer -= dt;
      if (this.bossDeathTimer <= 0 && !this.hasSentVictory) {
        this.triggerVictory();
      }
      return;
    }

    if (this.status === 'victory') return;

    // Brief breather between waves
    if (this.waveBreakTimer > 0) {
      this.waveBreakTimer -= dt;
      if (this.waveBreakTimer <= 0) {
        this.startNextWave();
      }
    }

    this.updatePlayers(dt);
    this.updateSpawning(dt);
    this.updateEnemies(dt);
    this.updateBoss(dt);
    this.updateBullets(dt);
    this.updatePickups(dt);
    this.updateTelegraphs(dt);
  }

  updatePlayers(dt) {
    for (const p of this.players.values()) {
      if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
      if (p.shieldTimer > 0) {
        p.shieldTimer = Math.max(0, p.shieldTimer - dt);
        if (p.shieldTimer === 0) p.shield = 0;
      }
      if (p.boostTimer > 0) p.boostTimer = Math.max(0, p.boostTimer - dt);
      if (p.overdriveTimer > 0) p.overdriveTimer = Math.max(0, p.overdriveTimer - dt);
      if (p.lastHitFlash > 0) p.lastHitFlash = Math.max(0, p.lastHitFlash - dt);

      if (p.dead) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          const spawn = this.pickSafePlayerSpawn();
          p.dead = false;
          p.x = spawn.x;
          p.y = spawn.y;
          p.hp = p.maxHp;
          p.shield = 0;
          p.shieldTimer = 0;
          p.invulnTimer = PLAYER_DEFAULTS.invulnTime;
          this.pushEvent('respawn', p.x, p.y, '', p.color);
        }
        continue;
      }

      // Movement
      let mx = p.input.mx;
      let my = p.input.my;
      const mag = Math.hypot(mx, my);
      if (mag > 1) {
        mx /= mag;
        my /= mag;
      }
      const speedMult = (p.boostTimer > 0 ? PLAYER_DEFAULTS.boostSpeedMult : 1) * (p.overdriveTimer > 0 ? 1.15 : 1);
      const speed = PLAYER_DEFAULTS.speed * speedMult;
      p.x += mx * speed * dt;
      p.y += my * speed * dt;
      resolveCircleObstacles(p, OBSTACLES);

      // Aiming (auto-aim nearest enemy/boss if enabled)
      let aimAngle = p.input.aimAngle;
      if (p.input.autoAim) {
        const target = this.findNearestTarget(p.x, p.y, 820);
        if (target) {
          aimAngle = Math.atan2(target.y - p.y, target.x - p.x);
        } else if (mag > 0.2) {
          aimAngle = Math.atan2(my, mx);
        }
      }
      p.angle = aimAngle;

      // Firing
      if (p.fireCooldown > 0) p.fireCooldown -= dt;
      if (p.input.fire && p.fireCooldown <= 0) {
        this.firePlayerWeapon(p);
      }
    }
  }

  findNearestTarget(x, y, maxRange) {
    let best = null;
    let bestDistSq = maxRange * maxRange;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      const dx = e.x - x;
      const dy = e.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = e;
      }
    }

    if (this.boss && !this.boss.dead) {
      const dx = this.boss.x - x;
      const dy = this.boss.y - y;
      const d2 = Math.max(0, Math.sqrt(dx * dx + dy * dy) - this.boss.radius) ** 2;
      if (d2 < bestDistSq) {
        best = this.boss;
      }
    }
    return best;
  }

  findNearestAlivePlayer(x, y) {
    let best = null;
    let bestDistSq = Infinity;
    for (const p of this.players.values()) {
      if (p.dead) continue;
      const dx = p.x - x;
      const dy = p.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = p;
      }
    }
    return best;
  }

  firePlayerWeapon(p) {
    const w = WEAPONS[p.weapon] || WEAPONS[0];
    const upg = Math.max(0, Math.min(MAX_WEAPON_UPGRADES, (p.weaponUpgrades && p.weaponUpgrades[p.weapon]) || 0));
    const lv = w.levels[upg] || w.levels[0];
    const fireMult = (p.boostTimer > 0 ? PLAYER_DEFAULTS.boostFireMult : 1) * (p.overdriveTimer > 0 ? 1.2 : 1);
    p.fireCooldown = lv.cooldown / fireMult;

    const cos = Math.cos(p.angle);
    const sin = Math.sin(p.angle);
    const muzzleDist = p.radius + 14;
    const bx0 = p.x + cos * muzzleDist;
    const by0 = p.y + sin * muzzleDist;

    if (w.key === 'rapid') {
      if (lv.count === 1) {
        this.spawnPlayerBullet(p, w, bx0, by0, p.angle, lv.dmg);
      } else if (lv.count === 2) {
        const px = -sin * lv.offsetSide;
        const py = cos * lv.offsetSide;
        this.spawnPlayerBullet(p, w, bx0 + px, by0 + py, p.angle, lv.dmg);
        this.spawnPlayerBullet(p, w, bx0 - px, by0 - py, p.angle, lv.dmg);
      } else if (lv.count === 3) {
        const rad = (lv.spreadDeg * Math.PI) / 180;
        this.spawnPlayerBullet(p, w, bx0, by0, p.angle, lv.dmg);
        this.spawnPlayerBullet(p, w, bx0, by0, p.angle - rad, lv.dmg);
        this.spawnPlayerBullet(p, w, bx0, by0, p.angle + rad, lv.dmg);
      } else {
        const px = -sin * lv.offsetSide;
        const py = cos * lv.offsetSide;
        const rad = (lv.spreadDeg * Math.PI) / 180;
        this.spawnPlayerBullet(p, w, bx0 + px, by0 + py, p.angle, lv.dmg);
        this.spawnPlayerBullet(p, w, bx0 - px, by0 - py, p.angle, lv.dmg);
        this.spawnPlayerBullet(p, w, bx0 + px, by0 + py, p.angle + rad, lv.dmg);
        this.spawnPlayerBullet(p, w, bx0 - px, by0 - py, p.angle - rad, lv.dmg);
      }
      this.pushEvent('shoot', bx0, by0, '0', w.color);
    } else if (w.key === 'spread') {
      const halfSpread = ((lv.spreadDeg * Math.PI) / 180) / 2;
      const step = lv.count > 1 ? (halfSpread * 2) / (lv.count - 1) : 0;
      for (let i = 0; i < lv.count; i++) {
        const ang = p.angle - halfSpread + i * step;
        this.spawnPlayerBullet(p, w, bx0, by0, ang, lv.dmg);
      }
      this.pushEvent('shoot', bx0, by0, '1', w.color);
    } else {
      // Rocket AoE
      if (lv.count >= 2) {
        const off = lv.offsetSide || 14;
        const px = -sin * off;
        const py = cos * off;
        this.spawnPlayerBullet(p, w, bx0 + px, by0 + py, p.angle, lv.dmg, lv.aoeRadius, lv.knockback);
        this.spawnPlayerBullet(p, w, bx0 - px, by0 - py, p.angle, lv.dmg, lv.aoeRadius, lv.knockback);
      } else {
        this.spawnPlayerBullet(p, w, bx0, by0, p.angle, lv.dmg, lv.aoeRadius, lv.knockback);
      }
      this.pushEvent('shoot', bx0, by0, '2', w.color);
    }
  }

  spawnPlayerBullet(p, weapon, x, y, angle, dmg, aoeRadius = 0, knockback = 0) {
    if (this.bullets.length > 420) return;
    const vx = Math.cos(angle) * weapon.speed;
    const vy = Math.sin(angle) * weapon.speed;
    this.bullets.push({
      id: this.nextEntityId++,
      ownerId: p.id,
      team: 'p',
      w: weapon.id,
      x,
      y,
      vx,
      vy,
      r: weapon.bulletRadius,
      dmg,
      life: weapon.range / weapon.speed,
      aoeRadius,
      knockback,
      color: weapon.color,
    });
  }

  spawnEnemyBullet(x, y, angle, speed, dmg, range, color = '#ff3b7f', r = 7) {
    if (this.bullets.length > 460) return;
    this.bullets.push({
      id: this.nextEntityId++,
      ownerId: null,
      team: 'e',
      w: 9,
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      r,
      dmg,
      life: range / speed,
      aoeRadius: 0,
      knockback: 0,
      color,
    });
  }

  updateSpawning(dt) {
    const n = this.getActivePlayerCount();

    // Periodic pickups
    this.pickupSpawnTimer -= dt;
    const maxPickups = this.wave === 3 ? 7 : 5;
    if (this.pickupSpawnTimer <= 0 && this.pickups.length < maxPickups) {
      this.pickupSpawnTimer = Math.max(4.0, 8.2 - n * 0.25);
      this.spawnRandomPickup();
    }

    if (this.waveBreakTimer > 0) return;

    if (this.wave === 1 || this.wave === 2) {
      const info = WAVE_INFO[this.wave];
      const remainingToSpawn = this.waveTarget - (this.waveKills + this.enemies.length);
      this.enemySpawnTimer -= dt;

      if (remainingToSpawn > 0 && this.enemies.length < info.maxAlive(n) && this.enemySpawnTimer <= 0) {
        this.enemySpawnTimer = info.spawnInterval(n);
        const type = this.pickEnemyTypeForWave(this.wave);
        this.spawnEnemy(type);
      }

      if (this.waveKills >= this.waveTarget && this.enemies.length === 0) {
        this.waveBreakTimer = 2.6;
        // Drop a couple of reward pickups between waves
        this.spawnPickup('heal');
        this.spawnPickup('upgrade');
        this.pushEvent('wave_clear', ARENA_W / 2, ARENA_H / 2, String(this.wave), '#38ef7d');
      }
    }
  }

  pickEnemyTypeForWave(wave) {
    const r = Math.random();
    if (wave === 1) {
      return r < 0.68 ? 'scout' : 'striker';
    }
    if (r < 0.32) return 'scout';
    if (r < 0.56) return 'striker';
    if (r < 0.80) return 'sniper';
    return 'heavy';
  }

  spawnEnemy(typeKey, customX, customY) {
    const def = ENEMY_TYPES[typeKey] || ENEMY_TYPES.scout;
    const portal = ENEMY_PORTALS[Math.floor(Math.random() * ENEMY_PORTALS.length)];
    const x = customX !== undefined ? customX : portal.x + (Math.random() - 0.5) * 40;
    const y = customY !== undefined ? customY : portal.y + (Math.random() - 0.5) * 40;
    const maxHp = Math.round(def.hp * this.getEnemyHpScale());

    const enemy = {
      id: this.nextEntityId++,
      type: def.key,
      x,
      y,
      radius: def.radius,
      hp: maxHp,
      maxHp,
      speed: def.speed,
      score: def.score,
      touchDmg: def.touchDmg,
      shootCooldown: def.shootCooldown > 0 ? 0.7 + Math.random() * def.shootCooldown * 0.7 : 0,
      angle: 0,
      color: def.color,
      dropPickup: Boolean(def.dropPickup),
      hitFlash: 0,
    };
    clampToArena(enemy);
    this.enemies.push(enemy);
    this.pushEvent('spawn', enemy.x, enemy.y, '', def.color);
    return enemy;
  }

  startNextWave() {
    this.wave += 1;
    const n = this.getActivePlayerCount();
    this.waveKills = 0;

    if (this.wave === 2) {
      this.waveTarget = WAVE_INFO[2].target(n);
      this.enemySpawnTimer = 0.6;
      this.pushEvent('wave', ARENA_W / 2, ARENA_H / 2, '2', '#ffb703');
    } else if (this.wave === 3) {
      this.spawnBoss();
      this.pushEvent('wave', ARENA_W / 2, ARENA_H / 2, '3', '#ff2e93');
    }
    this.onNotifyChange();
  }

  spawnBoss() {
    const n = this.getActivePlayerCount();
    const info = WAVE_INFO[3];
    const maxHp = info.bossHp(n);
    this.boss = {
      id: this.nextEntityId++,
      name: info.bossName,
      x: ARENA_W / 2,
      y: 230,
      radius: info.bossRadius,
      hp: maxHp,
      maxHp,
      phase: 1,
      dead: false,
      angle: Math.PI / 2,
      moveAngle: 0,
      attackTimer: 2.2,
      attackIndex: 0,
      hitFlash: 0,
      enragedSent: false,
    };
    this.spawnPickup('heal');
    this.spawnPickup('shield');
    this.spawnPickup('upgrade');
  }

  updateEnemies(dt) {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);

      const target = this.findNearestAlivePlayer(e.x, e.y);
      if (!target) continue;

      const dx = target.x - e.x;
      const dy = target.y - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      e.angle = Math.atan2(dy, dx);

      const def = ENEMY_TYPES[e.type];
      if (e.type === 'scout') {
        e.x += (dx / dist) * e.speed * dt;
        e.y += (dy / dist) * e.speed * dt;
      } else {
        const pref = def.preferredDist || 280;
        if (dist > pref + 35) {
          e.x += (dx / dist) * e.speed * dt;
          e.y += (dy / dist) * e.speed * dt;
        } else if (dist < pref - 55) {
          e.x -= (dx / dist) * e.speed * 0.65 * dt;
          e.y -= (dy / dist) * e.speed * 0.65 * dt;
        } else {
          // Strafe gently
          const strafeSign = (e.id % 2 === 0 ? 1 : -1);
          e.x += (-dy / dist) * e.speed * 0.45 * strafeSign * dt;
          e.y += (dx / dist) * e.speed * 0.45 * strafeSign * dt;
        }
      }

      // Soft separation from other enemies
      for (let j = i - 1; j >= 0; j--) {
        const o = this.enemies[j];
        const sx = e.x - o.x;
        const sy = e.y - o.y;
        const minD = e.radius + o.radius + 4;
        const d2 = sx * sx + sy * sy;
        if (d2 > 0.01 && d2 < minD * minD) {
          const d = Math.sqrt(d2);
          const push = (minD - d) * 0.35;
          const nx = sx / d;
          const ny = sy / d;
          e.x += nx * push;
          e.y += ny * push;
          o.x -= nx * push;
          o.y -= ny * push;
        }
      }

      resolveCircleObstacles(e, OBSTACLES);

      // Enemy shooting
      if (def.shootCooldown > 0) {
        e.shootCooldown -= dt;
        if (e.shootCooldown <= 0 && dist < def.bulletRange + 140) {
          e.shootCooldown = def.shootCooldown + Math.random() * 0.45;
          const mx = e.x + Math.cos(e.angle) * (e.radius + 10);
          const my = e.y + Math.sin(e.angle) * (e.radius + 10);

          if (e.type === 'striker') {
            this.spawnEnemyBullet(mx, my, e.angle, def.bulletSpeed, def.bulletDmg, def.bulletRange, '#fb8500', 7);
          } else if (e.type === 'sniper') {
            this.spawnEnemyBullet(mx, my, e.angle - 0.06, def.bulletSpeed, def.bulletDmg, def.bulletRange, '#c084fc', 7);
            this.spawnEnemyBullet(mx, my, e.angle + 0.06, def.bulletSpeed, def.bulletDmg, def.bulletRange, '#c084fc', 7);
          } else if (e.type === 'heavy') {
            for (let k = -1; k <= 1; k++) {
              this.spawnEnemyBullet(mx, my, e.angle + k * 0.24, def.bulletSpeed, def.bulletDmg, def.bulletRange, '#ff2e63', 9);
            }
          }
        }
      }

      // Contact damage with players
      for (const p of this.players.values()) {
        if (p.dead || p.invulnTimer > 0) continue;
        const px = p.x - e.x;
        const py = p.y - e.y;
        const minR = p.radius + e.radius;
        if (px * px + py * py < minR * minR) {
          this.damagePlayer(p, e.touchDmg);
          const pd = Math.hypot(px, py) || 1;
          e.x -= (px / pd) * 14;
          e.y -= (py / pd) * 14;
          resolveCircleObstacles(e, OBSTACLES);
        }
      }
    }
  }

  updateBoss(dt) {
    const b = this.boss;
    if (!b || b.dead) return;
    if (b.hitFlash > 0) b.hitFlash = Math.max(0, b.hitFlash - dt);

    // Phase 2 Enrage at <50% HP
    if (b.phase === 1 && b.hp <= b.maxHp * 0.5) {
      b.phase = 2;
      if (!b.enragedSent) {
        b.enragedSent = true;
        this.pushEvent('boss_phase2', b.x, b.y, 'OMEGA NỔI GIẬN!', '#ff2e93', 180);
        this.spawnPickup('heal');
        this.spawnPickup('heal');
        this.spawnPickup('shield');
        this.spawnPickup('upgrade');
        this.onNotifyChange();
      }
    }

    const target = this.findNearestAlivePlayer(b.x, b.y);
    if (target) {
      b.angle = Math.atan2(target.y - b.y, target.x - b.x);
    }

    // Smooth figure-8 patrol in center arena so players have clean cover lines
    b.moveAngle += dt * (b.phase === 2 ? 0.58 : 0.36);
    const goalX = ARENA_W / 2 + Math.sin(b.moveAngle) * 260;
    const goalY = ARENA_H / 2 + Math.sin(b.moveAngle * 2) * 130;
    const speed = b.phase === 2 ? 96 : 64;
    const dx = goalX - b.x;
    const dy = goalY - b.y;
    const d = Math.hypot(dx, dy) || 1;
    b.x += (dx / d) * Math.min(d, speed * dt);
    b.y += (dy / d) * Math.min(d, speed * dt);
    clampToArena(b);

    // Boss contact damage
    for (const p of this.players.values()) {
      if (p.dead || p.invulnTimer > 0) continue;
      const px = p.x - b.x;
      const py = p.y - b.y;
      const minR = p.radius + b.radius;
      if (px * px + py * py < minR * minR) {
        this.damagePlayer(p, WAVE_INFO[3].bossTouchDmg);
        const pd = Math.hypot(px, py) || 1;
        p.x += (px / pd) * 26;
        p.y += (py / pd) * 26;
        resolveCircleObstacles(p, OBSTACLES);
      }
    }

    // Telegraphed attacks cycle
    b.attackTimer -= dt;
    if (b.attackTimer <= 0) {
      b.attackTimer = b.phase === 2 ? 2.15 : 3.05;
      const pattern = b.attackIndex % 3;
      b.attackIndex += 1;

      if (pattern === 0) {
        // Radial plasma ring (telegraphed)
        this.telegraphs.push({
          id: this.nextEntityId++,
          kind: 'ring',
          x: b.x,
          y: b.y,
          r: b.radius + 70,
          timer: 0.72,
          color: '#ff2e93',
          count: b.phase === 2 ? 16 : 12,
        });
      } else if (pattern === 1) {
        // Aimed barrage toward nearest player
        const ang = target ? Math.atan2(target.y - b.y, target.x - b.x) : b.angle;
        this.telegraphs.push({
          id: this.nextEntityId++,
          kind: 'barrage',
          x: b.x,
          y: b.y,
          angle: ang,
          r: b.radius + 45,
          timer: 0.55,
          color: '#ffb703',
          shots: b.phase === 2 ? 5 : 3,
        });
      } else {
        // Summon scout minions
        const maxMinions = Math.min(10, 3 + Math.ceil(this.getActivePlayerCount() * 0.6));
        if (this.enemies.length < maxMinions) {
          this.telegraphs.push({
            id: this.nextEntityId++,
            kind: 'summon',
            x: b.x,
            y: b.y,
            r: b.radius + 90,
            timer: 0.65,
            color: '#c084fc',
            count: b.phase === 2 ? 3 : 2,
          });
        } else {
          this.telegraphs.push({
            id: this.nextEntityId++,
            kind: 'ring',
            x: b.x,
            y: b.y,
            r: b.radius + 70,
            timer: 0.65,
            color: '#ff2e93',
            count: b.phase === 2 ? 14 : 10,
          });
        }
      }
    }
  }

  updateTelegraphs(dt) {
    const b = this.boss;
    for (let i = this.telegraphs.length - 1; i >= 0; i--) {
      const tg = this.telegraphs[i];
      if (b && !b.dead && tg.kind !== 'summon') {
        tg.x = b.x;
        tg.y = b.y;
      }
      tg.timer -= dt;
      if (tg.timer > 0) continue;

      this.telegraphs.splice(i, 1);
      if (!b || b.dead) continue;

      if (tg.kind === 'ring') {
        const offset = Math.random() * Math.PI * 2;
        const speed = b.phase === 2 ? 310 : 255;
        for (let k = 0; k < tg.count; k++) {
          const ang = offset + (k * Math.PI * 2) / tg.count;
          this.spawnEnemyBullet(
            b.x + Math.cos(ang) * (b.radius + 6),
            b.y + Math.sin(ang) * (b.radius + 6),
            ang,
            speed,
            b.phase === 2 ? 18 : 14,
            780,
            '#ff2e93',
            9
          );
        }
        this.pushEvent('boss_attack', b.x, b.y, 'ring', '#ff2e93', 110);
      } else if (tg.kind === 'barrage') {
        const spread = 0.22;
        const half = Math.floor(tg.shots / 2);
        const speed = b.phase === 2 ? 410 : 350;
        for (let k = -half; k <= half; k++) {
          const ang = tg.angle + k * spread;
          this.spawnEnemyBullet(
            b.x + Math.cos(ang) * (b.radius + 10),
            b.y + Math.sin(ang) * (b.radius + 10),
            ang,
            speed,
            b.phase === 2 ? 20 : 16,
            820,
            '#ffb703',
            10
          );
        }
        this.pushEvent('boss_attack', b.x, b.y, 'barrage', '#ffb703', 80);
      } else if (tg.kind === 'summon') {
        for (let k = 0; k < tg.count; k++) {
          const ang = Math.random() * Math.PI * 2;
          const sx = b.x + Math.cos(ang) * (b.radius + 48);
          const sy = b.y + Math.sin(ang) * (b.radius + 48);
          this.spawnEnemy('scout', sx, sy);
        }
      }
    }
  }

  updateBullets(dt) {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const bl = this.bullets[i];
      bl.x += bl.vx * dt;
      bl.y += bl.vy * dt;
      bl.life -= dt;

      let remove = false;

      if (bulletHitsObstacle(bl.x, bl.y, bl.r, OBSTACLES)) {
        if (bl.aoeRadius > 0) this.triggerExplosion(bl);
        remove = true;
      } else if (bl.life <= 0) {
        if (bl.aoeRadius > 0) this.triggerExplosion(bl);
        remove = true;
      } else if (bl.team === 'p') {
        // Player bullet -> check enemies (friendly fire strictly OFF)
        for (let j = this.enemies.length - 1; j >= 0; j--) {
          const e = this.enemies[j];
          const dx = e.x - bl.x;
          const dy = e.y - bl.y;
          const rr = e.radius + bl.r;
          if (dx * dx + dy * dy <= rr * rr) {
            if (bl.aoeRadius > 0) {
              this.triggerExplosion(bl);
            } else {
              this.damageEnemy(e, j, bl.dmg, bl.ownerId);
              this.pushEvent('hit', bl.x, bl.y, String(bl.dmg), bl.color);
            }
            remove = true;
            break;
          }
        }

        // Player bullet -> check Boss
        if (!remove && this.boss && !this.boss.dead) {
          const b = this.boss;
          const dx = b.x - bl.x;
          const dy = b.y - bl.y;
          const rr = b.radius + bl.r;
          if (dx * dx + dy * dy <= rr * rr) {
            if (bl.aoeRadius > 0) {
              this.triggerExplosion(bl);
            } else {
              this.damageBoss(bl.dmg, bl.ownerId);
              this.pushEvent('hit', bl.x, bl.y, String(bl.dmg), bl.color);
            }
            remove = true;
          }
        }
      } else {
        // Enemy bullet -> check players
        for (const p of this.players.values()) {
          if (p.dead || p.invulnTimer > 0) continue;
          const dx = p.x - bl.x;
          const dy = p.y - bl.y;
          const rr = p.radius + bl.r;
          if (dx * dx + dy * dy <= rr * rr) {
            this.damagePlayer(p, bl.dmg);
            remove = true;
            break;
          }
        }
      }

      if (remove) this.bullets.splice(i, 1);
    }
  }

  triggerExplosion(bl) {
    this.pushEvent('boom', bl.x, bl.y, String(bl.dmg), bl.color, bl.aoeRadius);
    const r2 = bl.aoeRadius * bl.aoeRadius;

    for (let j = this.enemies.length - 1; j >= 0; j--) {
      const e = this.enemies[j];
      const dx = e.x - bl.x;
      const dy = e.y - bl.y;
      const distSq = dx * dx + dy * dy;
      if (distSq <= (bl.aoeRadius + e.radius) ** 2) {
        const dist = Math.sqrt(distSq) || 1;
        const falloff = Math.max(0.55, 1 - dist / (bl.aoeRadius * 1.45));
        const dmg = Math.round(bl.dmg * falloff);
        // Gentle knockback
        e.x += (dx / dist) * (bl.knockback * 0.16);
        e.y += (dy / dist) * (bl.knockback * 0.16);
        resolveCircleObstacles(e, OBSTACLES);
        this.damageEnemy(e, j, dmg, bl.ownerId);
      }
    }

    if (this.boss && !this.boss.dead) {
      const b = this.boss;
      const dx = b.x - bl.x;
      const dy = b.y - bl.y;
      if (dx * dx + dy * dy <= (bl.aoeRadius + b.radius) ** 2 || (dx * dx + dy * dy <= r2)) {
        this.damageBoss(bl.dmg, bl.ownerId);
      }
    }
  }

  damageEnemy(e, idx, dmg, ownerId) {
    e.hp -= dmg;
    e.hitFlash = 0.12;
    if (e.hp > 0) return;

    this.enemies.splice(idx, 1);
    if (this.wave === 1 || this.wave === 2) {
      this.waveKills += 1;
    }

    const p = ownerId ? this.players.get(ownerId) : null;
    if (p) {
      p.kills += 1;
      p.score += e.score;
    }

    this.pushEvent('kill', e.x, e.y, `+${e.score}`, e.color, e.radius * 2.2);

    // Pickup drop chance
    if (e.dropPickup) {
      this.spawnRandomPickup(e.x, e.y);
    } else if (Math.random() < 0.24) {
      this.spawnRandomPickup(e.x, e.y);
    }
  }

  damageBoss(dmg, ownerId) {
    const b = this.boss;
    if (!b || b.dead) return;
    const actual = Math.min(b.hp, dmg);
    b.hp -= actual;
    b.hitFlash = 0.1;

    const p = ownerId ? this.players.get(ownerId) : null;
    if (p) {
      p.bossDamage += actual;
      p.score += Math.ceil(actual * 0.6);
    }

    if (b.hp <= 0) {
      b.hp = 0;
      b.dead = true;
      if (p) {
        p.kills += 1;
        p.score += 300;
      }
      this.enemies.length = 0;
      this.bullets.length = 0;
      this.telegraphs.length = 0;
      this.bossDeathTimer = 1.8;
      this.pushEvent('boss_death', b.x, b.y, 'CHIẾN THẮNG!', '#ffd166', 240);
      this.onNotifyChange();
    }
  }

  damagePlayer(p, dmg) {
    if (p.dead || p.invulnTimer > 0) return;
    let remaining = dmg;
    if (p.shield > 0) {
      const absorbed = Math.min(p.shield, remaining);
      p.shield -= absorbed;
      remaining -= absorbed;
      if (p.shield === 0) p.shieldTimer = 0;
    }
    if (remaining > 0) {
      p.hp -= remaining;
      p.lastHitFlash = 0.18;
    }
    this.pushEvent('phit', p.x, p.y, `-${dmg}`, '#ff4d6d');

    if (p.hp <= 0) {
      p.hp = 0;
      p.dead = true;
      p.respawnTimer = PLAYER_DEFAULTS.respawnTime;
      p.weaponUpgrades[p.weapon] = Math.max(0, (p.weaponUpgrades[p.weapon] || 0) - 1);
      p.score = Math.max(0, p.score - 50);
      p.shield = 0;
      p.shieldTimer = 0;
      p.boostTimer = 0;
      this.pushEvent('pdeath', p.x, p.y, '', p.color, 64);
    }
  }

  spawnRandomPickup(customX, customY) {
    const r = Math.random();
    let type = 'heal';
    if (r < 0.36) type = 'heal';
    else if (r < 0.62) type = 'upgrade';
    else if (r < 0.82) type = 'shield';
    else type = 'speed';
    return this.spawnPickup(type, customX, customY);
  }

  spawnPickup(type, customX, customY) {
    if (this.pickups.length >= 12) return null;
    const def = PICKUP_TYPES[type] || PICKUP_TYPES.heal;
    const pos = customX !== undefined && customY !== undefined
      ? { x: customX, y: customY }
      : pickPickupSpot();
    const pk = {
      id: this.nextEntityId++,
      type: def.key,
      x: Math.max(60, Math.min(ARENA_W - 60, pos.x)),
      y: Math.max(60, Math.min(ARENA_H - 60, pos.y)),
      r: def.radius,
      ttl: PICKUP_TTL,
    };
    this.pickups.push(pk);
    return pk;
  }

  updatePickups(dt) {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const pk = this.pickups[i];
      pk.ttl -= dt;
      if (pk.ttl <= 0) {
        this.pickups.splice(i, 1);
        continue;
      }

      for (const p of this.players.values()) {
        if (p.dead) continue;
        const dx = p.x - pk.x;
        const dy = p.y - pk.y;
        const rr = p.radius + pk.r + 6;
        if (dx * dx + dy * dy <= rr * rr) {
          this.applyPickup(p, pk);
          this.pickups.splice(i, 1);
          break;
        }
      }
    }
  }

  applyPickup(p, pk) {
    if (pk.type === 'heal') {
      const gain = Math.min(p.maxHp - p.hp, PICKUP_TYPES.heal.healAmount);
      p.hp = Math.min(p.maxHp, p.hp + PICKUP_TYPES.heal.healAmount);
      p.score += 15;
      this.pushEvent('pickup', p.x, p.y, gain > 0 ? `+${gain} HP` : 'ĐẦY MÁU', '#38ef7d');
    } else if (pk.type === 'upgrade') {
      const wIdx = Math.max(0, Math.min(WEAPONS.length - 1, p.weapon));
      const w = WEAPONS[wIdx] || WEAPONS[0];
      const curr = p.weaponUpgrades[wIdx] || 0;
      if (curr < MAX_WEAPON_UPGRADES) {
        const nextUpg = curr + 1;
        p.weaponUpgrades[wIdx] = nextUpg;
        p.score += 40;
        const label = nextUpg >= MAX_WEAPON_UPGRADES
          ? `${w.name.toUpperCase()} MAX!`
          : `${w.name.toUpperCase()} +${nextUpg}/3`;
        this.pushEvent('pickup', p.x, p.y, label, w.color);
      } else {
        p.score += 150;
        p.overdriveTimer = 6.0;
        const hasOtherUnmaxed = p.weaponUpgrades.some((u, idx) => idx !== wIdx && u < MAX_WEAPON_UPGRADES);
        this.pushEvent('pickup', p.x, p.y, hasOtherUnmaxed ? 'SÚNG ĐÃ MAX • +150' : 'QUÁ TẢI +150', '#ffd166');
      }
    } else if (pk.type === 'shield') {
      p.shield = PLAYER_DEFAULTS.shieldValue;
      p.shieldTimer = PLAYER_DEFAULTS.shieldDuration;
      p.score += 20;
      this.pushEvent('pickup', p.x, p.y, 'KHIÊN NĂNG LƯỢNG', '#00f5ff');
    } else if (pk.type === 'speed') {
      p.boostTimer = PLAYER_DEFAULTS.boostDuration;
      p.score += 20;
      this.pushEvent('pickup', p.x, p.y, 'TĂNG TỐC!', '#ff6b9d');
    }
  }

  getLeaderboard() {
    return Array.from(this.players.values())
      .map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        score: p.score,
        kills: p.kills,
        bossDamage: p.bossDamage,
      }))
      .sort((a, b) => b.score - a.score || b.bossDamage - a.bossDamage);
  }

  triggerVictory() {
    this.status = 'victory';
    this.finishedAt = Date.now();
    this.hasSentVictory = true;

    const payload = {
      t: 'victory',
      roomName: this.name,
      message: VICTORY_MESSAGE,
      quote: VICTORY_QUOTE,
      durationSec: Math.max(1, Math.round((this.finishedAt - this.startedAt) / 1000)),
      leaderboard: this.getLeaderboard(),
    };
    this.victoryPayload = JSON.stringify(payload);

    for (const p of this.players.values()) {
      this.safeSend(p.ws, this.victoryPayload);
    }
    this.onNotifyChange();
  }

  buildSnapshotJson() {
    const players = [];
    for (const p of this.players.values()) {
      players.push([
        p.id,
        Math.round(p.x),
        Math.round(p.y),
        +p.angle.toFixed(2),
        Math.round(p.hp),
        Math.round(p.shield),
        p.dead ? 1 : 0,
        Math.ceil(p.respawnTimer),
        p.weapon,
        p.weaponUpgrades.slice(),
        p.score,
        p.color,
        p.name,
        (p.invulnTimer > 0 ? 1 : 0) | (p.boostTimer > 0 ? 2 : 0) | (p.lastHitFlash > 0 ? 4 : 0) | (p.overdriveTimer > 0 ? 8 : 0),
      ]);
    }

    const enemies = [];
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      enemies.push([
        e.id,
        e.type,
        Math.round(e.x),
        Math.round(e.y),
        Math.round(e.hp),
        e.maxHp,
        +e.angle.toFixed(2),
        e.hitFlash > 0 ? 1 : 0,
      ]);
    }

    const bullets = [];
    for (let i = 0; i < this.bullets.length; i++) {
      const bl = this.bullets[i];
      bullets.push([
        Math.round(bl.x),
        Math.round(bl.y),
        bl.w,
        bl.team === 'p' ? 1 : 0,
        Math.round(bl.r),
        bl.color,
      ]);
    }

    const pickups = [];
    for (let i = 0; i < this.pickups.length; i++) {
      const pk = this.pickups[i];
      pickups.push([pk.id, pk.type, Math.round(pk.x), Math.round(pk.y), pk.ttl < 5 ? 1 : 0]);
    }

    const telegraphs = [];
    for (let i = 0; i < this.telegraphs.length; i++) {
      const tg = this.telegraphs[i];
      telegraphs.push([tg.kind, Math.round(tg.x), Math.round(tg.y), Math.round(tg.r), +tg.timer.toFixed(2), tg.color]);
    }

    const boss = this.boss && !this.boss.dead
      ? [
          Math.round(this.boss.x),
          Math.round(this.boss.y),
          Math.round(this.boss.hp),
          this.boss.maxHp,
          this.boss.phase,
          +this.boss.angle.toFixed(2),
          this.boss.hitFlash > 0 ? 1 : 0,
        ]
      : null;

    const events = this.pendingEvents.length > 0 ? this.pendingEvents.splice(0) : [];

    return JSON.stringify({
      t: 's',
      st: this.status === 'victory' ? 1 : 0,
      rn: this.name,
      mc: MAX_PLAYERS_PER_ROOM,
      w: this.wave,
      wk: this.waveKills,
      wt: this.waveTarget,
      wb: this.waveBreakTimer > 0 ? Math.ceil(this.waveBreakTimer) : 0,
      p: players,
      e: enemies,
      b: boss,
      bl: bullets,
      pk: pickups,
      tg: telegraphs,
      ev: events,
    });
  }

  broadcastSnapshot() {
    if (this.players.size === 0 || this.status === 'victory') return;
    const json = this.buildSnapshotJson();
    for (const p of this.players.values()) {
      this.safeSend(p.ws, json);
    }
  }

  safeSend(ws, data) {
    if (ws && ws.readyState === 1 && ws.bufferedAmount < 65536) {
      ws.send(data);
    }
  }

  getTeacherSummary() {
    let bossHpPct = null;
    if (this.wave === 3 && this.boss) {
      bossHpPct = Math.max(0, Math.round((this.boss.hp / this.boss.maxHp) * 100));
    }
    return {
      id: this.id,
      name: this.name,
      playersCount: this.players.size,
      maxPlayers: MAX_PLAYERS_PER_ROOM,
      wave: this.wave,
      waveKills: this.waveKills,
      waveTarget: this.waveTarget,
      status: this.status,
      bossHpPct,
      bossPhase: this.boss ? this.boss.phase : null,
      players: Array.from(this.players.values())
        .map((p) => ({ name: p.name, color: p.color, score: p.score, kills: p.kills, bossDamage: p.bossDamage }))
        .sort((a, b) => b.score - a.score),
    };
  }
}

module.exports = GameRoom;
