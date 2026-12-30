'use strict';

(function () {
  const PICKUP_STYLE = {
    heal: { color: '#38ef7d', icon: '+' },
    upgrade: { color: '#ffd166', icon: '⚡' },
    shield: { color: '#00f5ff', icon: '🛡' },
    speed: { color: '#ff6b9d', icon: '»' },
  };

  class NeonRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      this.arenaW = 1600;
      this.arenaH = 1000;
      this.obstacles = [];

      this.camX = this.arenaW / 2;
      this.camY = this.arenaH / 2;
      this.zoom = 1;
      this.shakeMag = 0;

      this.particles = [];
      this.rings = [];
      this.floatTexts = [];
      this.time = 0;

      // Ambient starfield dots in arena space
      this.stars = [];
      for (let i = 0; i < 65; i++) {
        this.stars.push({
          x: Math.random() * 1600,
          y: Math.random() * 1000,
          r: 1 + Math.random() * 1.8,
          a: 0.15 + Math.random() * 0.3,
        });
      }

      this.resize();
    }

    resize() {
      const vv = window.visualViewport;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = Math.round(vv ? vv.width : window.innerWidth);
      this.height = Math.round(vv ? vv.height : window.innerHeight);
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      // Dynamic camera zoom for both Portrait and Landscape mobile screens
      const minDim = Math.min(this.width, this.height);
      if (this.width < this.height) {
        // Portrait phone: show comfortable horizontal arena slice
        this.zoom = Math.max(0.58, Math.min(0.92, this.width / 660));
      } else if (this.height < 540) {
        // Landscape phone: wider MOBA battlefield visibility
        this.zoom = Math.max(0.54, Math.min(0.82, this.height / 540));
      } else {
        // Tablet Landscape / Desktop
        this.zoom = Math.max(0.68, Math.min(1.05, minDim / 680));
      }
    }

    setArena(arena, obstacles) {
      if (arena) {
        this.arenaW = arena.w || 1600;
        this.arenaH = arena.h || 1000;
      }
      if (Array.isArray(obstacles)) {
        this.obstacles = obstacles;
      }
    }

    screenToWorldAngle(sx, sy, playerX, playerY) {
      const wx = (sx - this.width / 2) / this.zoom + this.camX;
      const wy = (sy - this.height / 2) / this.zoom + this.camY;
      return Math.atan2(wy - playerY, wx - playerX);
    }

    addShake(mag) {
      this.shakeMag = Math.min(16, Math.max(this.shakeMag, mag));
    }

    spawnParticles(x, y, color, count = 10, speed = 180) {
      if (this.particles.length > 220) return;
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = (0.35 + Math.random() * 0.75) * speed;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          r: 2 + Math.random() * 3.5,
          life: 0.25 + Math.random() * 0.3,
          maxLife: 0.55,
          color,
        });
      }
    }

    spawnRing(x, y, maxR, color, dur = 0.35) {
      if (this.rings.length > 40) return;
      this.rings.push({ x, y, r: 8, maxR, color, life: dur, maxLife: dur });
    }

    spawnText(x, y, text, color = '#ffffff', size = 14) {
      if (this.floatTexts.length > 45 || !text) return;
      this.floatTexts.push({
        x: x + (Math.random() - 0.5) * 18,
        y: y - 14,
        vy: -56,
        text,
        color,
        size,
        life: 0.78,
        maxLife: 0.78,
      });
    }

    render(snapshot, myId, dt) {
      this.time += dt;
      const ctx = this.ctx;

      // Background clear
      ctx.fillStyle = '#060914';
      ctx.fillRect(0, 0, this.width, this.height);

      // Update camera toward local player
      let me = null;
      if (snapshot && snapshot.p) {
        for (let i = 0; i < snapshot.p.length; i++) {
          if (snapshot.p[i][0] === myId) {
            me = snapshot.p[i];
            break;
          }
        }
      }

      if (me) {
        const lerp = 1 - Math.exp(-8 * dt);
        this.camX += (me[1] - this.camX) * lerp;
        this.camY += (me[2] - this.camY) * lerp;
      }

      // Camera bounds clamp gently
      const halfViewW = this.width / (2 * this.zoom);
      const halfViewH = this.height / (2 * this.zoom);
      if (halfViewW * 2 >= this.arenaW) {
        this.camX = this.arenaW / 2;
      } else {
        this.camX = Math.max(halfViewW - 40, Math.min(this.arenaW - halfViewW + 40, this.camX));
      }
      if (halfViewH * 2 >= this.arenaH) {
        this.camY = this.arenaH / 2;
      } else {
        this.camY = Math.max(halfViewH - 40, Math.min(this.arenaH - halfViewH + 40, this.camY));
      }

      // Screen shake
      let shX = 0;
      let shY = 0;
      if (this.shakeMag > 0.2) {
        shX = (Math.random() - 0.5) * this.shakeMag * 2;
        shY = (Math.random() - 0.5) * this.shakeMag * 2;
        this.shakeMag *= Math.exp(-12 * dt);
      } else {
        this.shakeMag = 0;
      }

      ctx.save();
      ctx.translate(this.width / 2 + shX, this.height / 2 + shY);
      ctx.scale(this.zoom, this.zoom);
      ctx.translate(-this.camX, -this.camY);

      this.drawArenaFloor(ctx);
      this.drawObstacles(ctx);

      if (snapshot) {
        this.drawTelegraphs(ctx, snapshot.tg);
        this.drawPickups(ctx, snapshot.pk);
        this.drawTargetReticle(ctx, snapshot, me);
        this.drawEnemies(ctx, snapshot.e);
        if (snapshot.b) this.drawBoss(ctx, snapshot.b);
        this.drawPlayers(ctx, snapshot.p, myId);
        this.drawBullets(ctx, snapshot.bl);
      }

      this.updateAndDrawEffects(ctx, dt);
      ctx.restore();

      if (snapshot) {
        this.drawMiniMap(ctx, snapshot, myId);
      }
    }

    drawArenaFloor(ctx) {
      // Base arena dark plate
      ctx.fillStyle = '#091024';
      ctx.fillRect(0, 0, this.arenaW, this.arenaH);

      // Ambient stars
      for (let i = 0; i < this.stars.length; i++) {
        const s = this.stars[i];
        ctx.fillStyle = `rgba(120, 210, 255, ${s.a})`;
        ctx.fillRect(s.x, s.y, s.r, s.r);
      }

      // Cyber grid
      ctx.strokeStyle = 'rgba(0, 245, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= this.arenaW; x += 80) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, this.arenaH);
      }
      for (let y = 0; y <= this.arenaH; y += 80) {
        ctx.moveTo(0, y);
        ctx.lineTo(this.arenaW, y);
      }
      ctx.stroke();

      // Center holographic ring
      ctx.strokeStyle = 'rgba(0, 245, 255, 0.14)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(this.arenaW / 2, this.arenaH / 2, 130, 0, Math.PI * 2);
      ctx.stroke();

      // Neon arena border
      ctx.strokeStyle = 'rgba(0, 245, 255, 0.25)';
      ctx.lineWidth = 12;
      ctx.strokeRect(0, 0, this.arenaW, this.arenaH);
      ctx.strokeStyle = '#00f5ff';
      ctx.lineWidth = 3;
      ctx.strokeRect(0, 0, this.arenaW, this.arenaH);
    }

    drawObstacles(ctx) {
      const pulse = 0.72 + Math.sin(this.time * 3.2) * 0.15;
      for (let i = 0; i < this.obstacles.length; i++) {
        const o = this.obstacles[i];
        // Outer glow
        ctx.fillStyle = 'rgba(0, 245, 255, 0.11)';
        ctx.fillRect(o.x - 6, o.y - 6, o.w + 12, o.h + 12);
        // Core barrier
        ctx.fillStyle = 'rgba(10, 28, 56, 0.92)';
        ctx.fillRect(o.x, o.y, o.w, o.h);
        // Diagonal energy stripes
        ctx.strokeStyle = `rgba(0, 245, 255, ${0.28 * pulse})`;
        ctx.lineWidth = 2;
        ctx.strokeRect(o.x + 5, o.y + 5, o.w - 10, o.h - 10);
        // Crisp rim
        ctx.strokeStyle = `rgba(0, 245, 255, ${pulse})`;
        ctx.lineWidth = 2.5;
        ctx.strokeRect(o.x, o.y, o.w, o.h);
      }
    }

    drawTelegraphs(ctx, telegraphs) {
      if (!telegraphs || telegraphs.length === 0) return;
      for (let i = 0; i < telegraphs.length; i++) {
        const [, x, y, r, timer, color] = telegraphs[i];
        const pulse = 0.35 + Math.sin(this.time * 24) * 0.25;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = pulse + 0.3;
        ctx.lineWidth = 4;
        ctx.setLineDash([12, 8]);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.globalAlpha = Math.max(0.06, (0.75 - timer) * 0.22);
        ctx.fill();
        ctx.restore();
      }
    }

    drawPickups(ctx, pickups) {
      if (!pickups) return;
      for (let i = 0; i < pickups.length; i++) {
        const [id, type, x, y, expiring] = pickups[i];
        if (expiring && Math.floor(this.time * 10) % 2 === 0) continue;
        const st = PICKUP_STYLE[type] || PICKUP_STYLE.heal;
        const bob = Math.sin(this.time * 4.5 + id) * 3.5;

        // Soft halo (no shadowBlur!)
        ctx.fillStyle = st.color;
        ctx.globalAlpha = 0.2;
        ctx.beginPath();
        ctx.arc(x, y + bob, 24, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = 0.96;
        ctx.fillStyle = '#091229';
        ctx.beginPath();
        ctx.arc(x, y + bob, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = st.color;
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.fillStyle = st.color;
        ctx.font = 'bold 16px "Be Vietnam Pro", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(st.icon, x, y + bob + 1);
        ctx.globalAlpha = 1;
      }
    }

    drawTargetReticle(ctx, snapshot, me) {
      if (!me || me[6] === 1) return;
      const mx = me[1];
      const my = me[2];
      let bestX = null;
      let bestY = null;
      let bestR = 24;
      let bestDistSq = 820 * 820;

      if (snapshot.e) {
        for (let i = 0; i < snapshot.e.length; i++) {
          const e = snapshot.e[i];
          const dx = e[2] - mx;
          const dy = e[3] - my;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestX = e[2];
            bestY = e[3];
            bestR = e[1] === 'heavy' ? 36 : 24;
          }
        }
      }
      if (snapshot.b) {
        const dx = snapshot.b[0] - mx;
        const dy = snapshot.b[1] - my;
        const d2 = Math.max(0, Math.hypot(dx, dy) - 62) ** 2;
        if (d2 < bestDistSq) {
          bestX = snapshot.b[0];
          bestY = snapshot.b[1];
          bestR = 72;
        }
      }

      if (bestX !== null) {
        ctx.save();
        ctx.translate(bestX, bestY);
        ctx.rotate(this.time * 2.2);
        ctx.strokeStyle = 'rgba(255, 209, 102, 0.72)';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([10, 8]);
        ctx.beginPath();
        ctx.arc(0, 0, bestR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    drawPlayers(ctx, players, myId) {
      if (!players) return;
      for (let i = 0; i < players.length; i++) {
        const p = players[i];
        const [id, x, y, angle, hp, shield, dead, , weapon, weaponUpgrades, , color, name, flags] = p;
        const activeUpg = Array.isArray(weaponUpgrades) ? (weaponUpgrades[weapon] || 0) : (Number(weaponUpgrades) || 0);
        const activeWeaponCol = weapon === 1 ? '#ffb703' : weapon === 2 ? '#ff2e93' : '#00f5ff';
        if (dead) continue;

        const invuln = (flags & 1) !== 0;
        const boost = (flags & 2) !== 0;
        const hitFlash = (flags & 4) !== 0;
        const overdrive = (flags & 8) !== 0;

        if (invuln && Math.floor(this.time * 12) % 2 === 0) {
          ctx.globalAlpha = 0.5;
        }

        // Turbo / overdrive glow ring
        if (boost || overdrive) {
          ctx.fillStyle = overdrive ? 'rgba(255, 209, 102, 0.22)' : 'rgba(255, 107, 157, 0.22)';
          ctx.beginPath();
          ctx.arc(x, y, 31, 0, Math.PI * 2);
          ctx.fill();
        }

        // Local player highlight ring
        if (id === myId) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x, y, 30, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Tank body & turret
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);

        // Glow aura
        ctx.fillStyle = hitFlash ? '#ffffff' : color;
        ctx.globalAlpha = (invuln ? 0.14 : 0.22);
        ctx.beginPath();
        ctx.arc(0, 0, 27, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = invuln && Math.floor(this.time * 12) % 2 === 0 ? 0.55 : 1;

        // Treads
        ctx.fillStyle = '#0c162c';
        ctx.strokeStyle = hitFlash ? '#ffffff' : color;
        ctx.lineWidth = 2;
        ctx.fillRect(-19, -20, 38, 10);
        ctx.strokeRect(-19, -20, 38, 10);
        ctx.fillRect(-19, 10, 38, 10);
        ctx.strokeRect(-19, 10, 38, 10);

        // Chassis
        ctx.fillStyle = hitFlash ? '#ffffff' : '#101d3b';
        ctx.strokeStyle = hitFlash ? '#ffffff' : color;
        ctx.lineWidth = 3;
        this.roundRect(ctx, -16, -14, 32, 28, 7);
        ctx.fill();
        ctx.stroke();

        // Barrel(s) showing active weapon's independent upgrade tier (0..3)
        ctx.fillStyle = hitFlash ? '#ffffff' : color;
        if (activeUpg >= 3) {
          ctx.fillRect(6, -10, 26, 5);
          ctx.fillRect(6, 5, 26, 5);
          ctx.fillRect(8, -3, 30, 6);
          if (!hitFlash) {
            ctx.fillStyle = activeWeaponCol;
            ctx.fillRect(30, -3.5, 8, 7);
          }
        } else if (activeUpg === 2) {
          ctx.fillRect(6, -8, 24, 5);
          ctx.fillRect(6, 3, 24, 5);
          ctx.fillRect(8, -2.5, 28, 5);
        } else if (activeUpg === 1) {
          ctx.fillRect(6, -8, 24, 5);
          ctx.fillRect(6, 3, 24, 5);
        } else {
          ctx.fillRect(6, -4, 25, 8);
        }

        // Turret dome
        ctx.fillStyle = hitFlash ? '#ffffff' : color;
        ctx.beginPath();
        ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#060914';
        ctx.beginPath();
        ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();

        // Shield dome
        if (shield > 0) {
          ctx.strokeStyle = 'rgba(0, 245, 255, 0.85)';
          ctx.fillStyle = 'rgba(0, 245, 255, 0.14)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(x, y, 31 + Math.sin(this.time * 8) * 1.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Name tag + mini HP bar
        ctx.globalAlpha = 1;
        const barW = 44;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.fillRect(x - barW / 2, y - 36, barW, 5);
        ctx.fillStyle = hp > 45 ? '#38ef7d' : '#ff4d6d';
        ctx.fillRect(x - barW / 2, y - 36, barW * Math.max(0, Math.min(1, hp / 100)), 5);

        ctx.font = '700 11px "Be Vietnam Pro", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = id === myId ? '#ffffff' : '#d2e4ff';
        ctx.fillText(name, x, y - 39);
      }
    }

    drawEnemies(ctx, enemies) {
      if (!enemies) return;
      for (let i = 0; i < enemies.length; i++) {
        const [, type, x, y, hp, maxHp, angle, hitFlash] = enemies[i];
        const color = type === 'scout' ? '#ff5d8f'
          : type === 'striker' ? '#fb8500'
          : type === 'sniper' ? '#c084fc'
          : '#ff2e63';
        const r = type === 'heavy' ? 30 : type === 'striker' ? 21 : type === 'sniper' ? 20 : 17;

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);

        ctx.fillStyle = hitFlash ? '#ffffff' : color;
        ctx.globalAlpha = 0.2;
        ctx.beginPath();
        ctx.arc(0, 0, r + 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;

        ctx.fillStyle = hitFlash ? '#ffffff' : '#1b0d26';
        ctx.strokeStyle = hitFlash ? '#ffffff' : color;
        ctx.lineWidth = type === 'heavy' ? 4 : 2.5;

        if (type === 'scout') {
          // Sharp triangle drone
          ctx.beginPath();
          ctx.moveTo(r + 4, 0);
          ctx.lineTo(-r, -r * 0.85);
          ctx.lineTo(-r * 0.55, 0);
          ctx.lineTo(-r, r * 0.85);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (type === 'sniper') {
          // Diamond + long barrel
          ctx.fillRect(4, -3, r + 11, 6);
          ctx.beginPath();
          ctx.moveTo(r, 0);
          ctx.lineTo(0, -r);
          ctx.lineTo(-r, 0);
          ctx.lineTo(0, r);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (type === 'heavy') {
          // Octagon armored tank
          this.drawPolygon(ctx, r, 8);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = hitFlash ? '#ffffff' : color;
          ctx.fillRect(4, -9, r + 6, 5);
          ctx.fillRect(4, 4, r + 6, 5);
        } else {
          // Striker square tank
          this.roundRect(ctx, -r, -r, r * 2, r * 2, 5);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = hitFlash ? '#ffffff' : color;
          ctx.fillRect(4, -4, r + 5, 8);
        }

        ctx.restore();

        // Enemy HP bar (when damaged or heavy)
        if (hp < maxHp || type === 'heavy') {
          const bw = type === 'heavy' ? 54 : 34;
          ctx.fillStyle = 'rgba(0,0,0,0.75)';
          ctx.fillRect(x - bw / 2, y - r - 12, bw, 5);
          ctx.fillStyle = color;
          ctx.fillRect(x - bw / 2, y - r - 12, bw * Math.max(0, hp / maxHp), 5);
        }
      }
    }

    drawBoss(ctx, boss) {
      const [x, y, , , phase, angle, hitFlash] = boss;
      const r = 62;
      const primary = phase === 2 ? '#ff2e93' : '#a855f7';
      const secondary = phase === 2 ? '#ffd166' : '#00f5ff';

      ctx.save();
      ctx.translate(x, y);

      // Outer pulsing aura
      const auraR = r + 24 + Math.sin(this.time * (phase === 2 ? 9 : 4)) * 7;
      ctx.fillStyle = primary;
      ctx.globalAlpha = phase === 2 ? 0.24 : 0.16;
      ctx.beginPath();
      ctx.arc(0, 0, auraR, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;

      // Rotating outer hex shield
      ctx.save();
      ctx.rotate(this.time * (phase === 2 ? 1.4 : 0.6));
      ctx.strokeStyle = hitFlash ? '#ffffff' : primary;
      ctx.fillStyle = hitFlash ? '#ffffff' : '#1b0b2e';
      ctx.lineWidth = 6;
      this.drawPolygon(ctx, r, 6);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Rotating inner energy triangles
      ctx.save();
      ctx.rotate(-this.time * (phase === 2 ? 2.4 : 1.1));
      ctx.strokeStyle = secondary;
      ctx.lineWidth = 3.5;
      this.drawPolygon(ctx, r * 0.66, 3);
      ctx.stroke();
      ctx.restore();

      // Aimed twin cannons
      ctx.save();
      ctx.rotate(angle);
      ctx.fillStyle = hitFlash ? '#ffffff' : secondary;
      ctx.fillRect(10, -20, 62, 12);
      ctx.fillRect(10, 8, 62, 12);
      ctx.restore();

      // Glowing core eye
      ctx.fillStyle = hitFlash ? '#ffffff' : '#ff2e93';
      ctx.beginPath();
      ctx.arc(0, 0, 20 + Math.sin(this.time * 7) * 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    drawBullets(ctx, bullets) {
      if (!bullets) return;
      for (let i = 0; i < bullets.length; i++) {
        const [x, y, w, isPlayer, r, color] = bullets[i];
        // Fast neon halo (no shadowBlur!)
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.28;
        ctx.beginPath();
        ctx.arc(x, y, r * (w === 2 ? 2.1 : 1.8), 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = 1;
        ctx.fillStyle = isPlayer ? '#ffffff' : color;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = color;
        ctx.lineWidth = w === 2 ? 3.5 : 2;
        ctx.stroke();
      }
    }

    updateAndDrawEffects(ctx, dt) {
      // Explosion rings
      for (let i = this.rings.length - 1; i >= 0; i--) {
        const rg = this.rings[i];
        rg.life -= dt;
        if (rg.life <= 0) {
          this.rings.splice(i, 1);
          continue;
        }
        const prog = 1 - rg.life / rg.maxLife;
        const currR = rg.r + (rg.maxR - rg.r) * prog;
        ctx.strokeStyle = rg.color;
        ctx.globalAlpha = 1 - prog;
        ctx.lineWidth = 5 * (1 - prog * 0.6);
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, currR, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Particles
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i];
        pt.life -= dt;
        if (pt.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vx *= 0.92;
        pt.vy *= 0.92;
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        ctx.fillRect(pt.x - pt.r / 2, pt.y - pt.r / 2, pt.r, pt.r);
      }
      ctx.globalAlpha = 1;

      // Floating texts
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = this.floatTexts.length - 1; i >= 0; i--) {
        const ft = this.floatTexts[i];
        ft.life -= dt;
        if (ft.life <= 0) {
          this.floatTexts.splice(i, 1);
          continue;
        }
        ft.y += ft.vy * dt;
        ctx.globalAlpha = Math.min(1, (ft.life / ft.maxLife) * 1.4);
        ctx.font = `800 ${ft.size}px "Be Vietnam Pro", sans-serif`;
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, ft.x, ft.y);
      }
      ctx.globalAlpha = 1;
    }

    drawMiniMap(ctx, snapshot, myId) {
      const isPhoneLandscape = this.width > this.height && this.height < 540;
      const mw = isPhoneLandscape ? 88 : (this.width < 600 ? 96 : 132);
      const mh = Math.round(mw * (this.arenaH / this.arenaW));
      const mx = this.width - mw - (isPhoneLandscape ? 16 : 12);
      const my = isPhoneLandscape ? 46 : (this.width < 600 ? 110 : 62);
      const sx = mw / this.arenaW;
      const sy = mh / this.arenaH;

      ctx.save();
      ctx.fillStyle = 'rgba(6, 12, 28, 0.72)';
      ctx.strokeStyle = 'rgba(0, 245, 255, 0.4)';
      ctx.lineWidth = 1.5;
      this.roundRect(ctx, mx, my, mw, mh, 8);
      ctx.fill();
      ctx.stroke();

      // Obstacles
      ctx.fillStyle = 'rgba(0, 245, 255, 0.35)';
      for (let i = 0; i < this.obstacles.length; i++) {
        const o = this.obstacles[i];
        ctx.fillRect(mx + o.x * sx, my + o.y * sy, o.w * sx, o.h * sy);
      }

      // Enemies
      ctx.fillStyle = '#ff5d8f';
      if (snapshot.e) {
        for (let i = 0; i < snapshot.e.length; i++) {
          ctx.fillRect(mx + snapshot.e[i][2] * sx - 1.5, my + snapshot.e[i][3] * sy - 1.5, 3, 3);
        }
      }

      // Boss
      if (snapshot.b) {
        ctx.fillStyle = '#ff2e93';
        ctx.beginPath();
        ctx.arc(mx + snapshot.b[0] * sx, my + snapshot.b[1] * sy, 5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Players
      if (snapshot.p) {
        for (let i = 0; i < snapshot.p.length; i++) {
          const p = snapshot.p[i];
          if (p[6] === 1) continue;
          ctx.fillStyle = p[0] === myId ? '#ffffff' : '#38ef7d';
          ctx.beginPath();
          ctx.arc(mx + p[1] * sx, my + p[2] * sy, p[0] === myId ? 3.5 : 2.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    drawPolygon(ctx, r, sides) {
      ctx.beginPath();
      for (let i = 0; i < sides; i++) {
        const a = (i * Math.PI * 2) / sides;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    }

    roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }
  }

  window.NeonRenderer = NeonRenderer;
})();
