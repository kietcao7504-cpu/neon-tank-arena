'use strict';

(function () {
  const canvas = document.getElementById('game-canvas');
  const joinScreen = document.getElementById('join-screen');
  const joinForm = document.getElementById('join-form');
  const nameInput = document.getElementById('player-name');
  const joinBtn = document.getElementById('join-btn');
  const joinStatus = document.getElementById('join-status');

  const hud = document.getElementById('hud');
  const roomBadge = document.getElementById('room-badge');
  const hpFill = document.getElementById('hp-fill');
  const hpText = document.getElementById('hp-text');
  const shieldTrack = document.getElementById('shield-track');
  const shieldFill = document.getElementById('shield-fill');
  const shieldText = document.getElementById('shield-text');
  const wavePill = document.getElementById('wave-pill');
  const bossBarWrap = document.getElementById('boss-bar-wrap');
  const bossHpFill = document.getElementById('boss-hp-fill');
  const bossHpPct = document.getElementById('boss-hp-pct');
  const scorePill = document.getElementById('score-pill');
  const muteBtn = document.getElementById('mute-btn');
  const waveBanner = document.getElementById('wave-banner');
  const respawnOverlay = document.getElementById('respawn-overlay');
  const respawnCountdown = document.getElementById('respawn-countdown');
  const connToast = document.getElementById('conn-toast');

  const victoryScreen = document.getElementById('victory-screen');
  const fireworksCanvas = document.getElementById('fireworks-canvas');
  const vicRoom = document.getElementById('vic-room');
  const vicMyName = document.getElementById('vic-my-name');
  const vicMyScore = document.getElementById('vic-my-score');
  const vicMyKills = document.getElementById('vic-my-kills');
  const vicDuration = document.getElementById('vic-duration');
  const vicLeaderboard = document.getElementById('vic-leaderboard');
  const saveCardBtn = document.getElementById('save-card-btn');
  const playAgainBtn = document.getElementById('play-again-btn');

  const sound = new window.NeonSound();
  const renderer = new window.NeonRenderer(canvas);
  const controls = new window.NeonControls(canvas);

  let ws = null;
  let myId = null;
  let myName = localStorage.getItem('neon_tank_name') || '';
  if (myName) nameInput.value = myName;

  let latestSnapshot = null;
  let lastWave = 0;
  let bannerTimer = null;
  let inputInterval = null;
  let lastVictoryPayload = null;
  let fireworksRaf = null;
  let intentionalClose = false;

  // Resize / VisualViewport / Fullscreen sync handler
  function handleViewportResize() {
    renderer.resize();
    if (fireworksCanvas && !victoryScreen.classList.contains('hidden')) {
      const vv = window.visualViewport;
      fireworksCanvas.width = Math.round(vv ? vv.width : window.innerWidth);
      fireworksCanvas.height = Math.round(vv ? vv.height : window.innerHeight);
    }
  }
  window.addEventListener('resize', handleViewportResize);
  window.addEventListener('orientationchange', () => setTimeout(handleViewportResize, 120));
  document.addEventListener('fullscreenchange', handleViewportResize);
  document.addEventListener('webkitfullscreenchange', handleViewportResize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', handleViewportResize);
  }

  // Auto-enter fullscreen on touch devices to reclaim browser bar height (Method 2)
  function tryEnterMobileFullscreen() {
    const isTouchDevice = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || navigator.maxTouchPoints > 0;
    if (!isTouchDevice) return;
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    const el = document.documentElement;
    try {
      if (el.requestFullscreen) {
        const p = el.requestFullscreen({ navigationUI: 'hide' });
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } else if (el.webkitRequestFullscreen) {
        el.webkitRequestFullscreen();
      }
    } catch {
      // Safari iOS doesn't support arbitrary Fullscreen API — falls back cleanly to visualViewport
    }
  }

  // Mute button
  muteBtn.addEventListener('click', () => {
    sound.unlock();
    const muted = sound.toggleMute();
    muteBtn.textContent = muted ? '🔇' : '🔊';
  });

  // Join form
  joinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    sound.unlock();
    tryEnterMobileFullscreen();
    myName = nameInput.value.trim().slice(0, 18);
    if (myName) localStorage.setItem('neon_tank_name', myName);
    joinBtn.disabled = true;
    joinStatus.textContent = 'Đang ghép phòng ngẫu nhiên...';
    connectAndJoin();
  });

  function getWsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  function connectAndJoin() {
    intentionalClose = false;
    if (ws) {
      try { ws.close(); } catch {}
    }

    ws = new WebSocket(getWsUrl());

    ws.onopen = () => {
      connToast.classList.add('hidden');
      ws.send(JSON.stringify({ t: 'join', name: myName }));
    };

    ws.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.t === 'init') {
        handleInit(msg);
      } else if (msg.t === 's') {
        handleSnapshot(msg);
      } else if (msg.t === 'victory') {
        handleVictory(msg);
      } else if (msg.t === 'reset') {
        stopFireworks();
        victoryScreen.classList.add('hidden');
        hud.classList.remove('hidden');
        showBanner('🔄 Giáo viên đã đặt lại phòng!', false);
      }
    };

    ws.onclose = () => {
      if (intentionalClose) return;
      if (!joinScreen.classList.contains('hidden')) {
        joinBtn.disabled = false;
        joinStatus.textContent = 'Không kết nối được máy chủ. Thầy/bạn thử lại nhé!';
        return;
      }
      connToast.classList.remove('hidden');
      setTimeout(() => {
        if (!intentionalClose && (!ws || ws.readyState === WebSocket.CLOSED)) {
          connectAndJoin();
        }
      }, 2000);
    };

    ws.onerror = () => {
      // handled in onclose
    };
  }

  function handleInit(msg) {
    myId = msg.id;
    myName = msg.name;
    lastWave = msg.wave || 1;
    latestSnapshot = null;
    lastVictoryPayload = null;
    stopFireworks();

    renderer.setArena(msg.arena, msg.obstacles);
    joinScreen.classList.add('hidden');
    victoryScreen.classList.add('hidden');
    hud.classList.remove('hidden');
    joinBtn.disabled = false;
    joinStatus.textContent = '';

    showBanner(msg.waveTitle || `Vào ${msg.roomName}!`, msg.wave === 3);

    if (inputInterval) clearInterval(inputInterval);
    inputInterval = setInterval(() => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      if (!victoryScreen.classList.contains('hidden')) return;
      const me = getMyPlayerFromSnapshot();
      const packet = controls.sampleInput(renderer, me ? { x: me[1], y: me[2] } : null);
      ws.send(JSON.stringify(packet));
    }, 50); // 20Hz input updates
  }

  function getMyPlayerFromSnapshot() {
    if (!latestSnapshot || !latestSnapshot.p) return null;
    for (let i = 0; i < latestSnapshot.p.length; i++) {
      if (latestSnapshot.p[i][0] === myId) return latestSnapshot.p[i];
    }
    return null;
  }

  function handleSnapshot(snap) {
    latestSnapshot = snap;

    // Room badge
    const pCount = snap.p ? snap.p.length : 0;
    roomBadge.textContent = `${snap.rn} • ${pCount}/${snap.mc}`;

    // Wave / Boss HUD
    if (snap.w !== lastWave) {
      lastWave = snap.w;
      if (snap.w === 2) {
        showBanner('ĐỢT 2: QUÂN ĐOÀN THIẾT GIÁP!', false);
        sound.playWave(false);
      } else if (snap.w === 3) {
        showBanner('⚠️ CẢNH BÁO: SIÊU BOSS XUẤT HIỆN!', true);
        sound.playWave(true);
      }
    }

    if (snap.w === 3 && snap.b) {
      wavePill.classList.add('hidden');
      bossBarWrap.classList.remove('hidden');
      const pct = Math.max(0, Math.round((snap.b[2] / snap.b[3]) * 100));
      bossHpFill.style.width = `${pct}%`;
      bossHpPct.textContent = `${pct}%`;
    } else {
      bossBarWrap.classList.add('hidden');
      wavePill.classList.remove('hidden');
      wavePill.textContent = snap.wb > 0
        ? `Chuẩn bị Đợt ${snap.w + 1}... ${snap.wb}s`
        : `Đợt ${snap.w} • ${snap.wk}/${snap.wt}`;
    }

    // Personal stats
    const me = getMyPlayerFromSnapshot();
    if (me) {
      const hp = Math.max(0, me[4]);
      const shield = Math.max(0, me[5]);
      const dead = me[6] === 1;
      const respawnTimer = me[7];
      const weapon = me[8] || 0;
      const upgrades = Array.isArray(me[9]) ? me[9] : [0, 0, 0];
      const activeUpg = upgrades[weapon] || 0;
      const score = me[10];

      hpFill.style.width = `${Math.min(100, hp)}%`;
      hpText.textContent = `HP ${hp}/100`;

      if (shield > 0) {
        shieldTrack.classList.remove('hidden');
        shieldFill.style.width = `${Math.min(100, (shield / 55) * 100)}%`;
        shieldText.textContent = `KHIÊN ${shield}`;
      } else {
        shieldTrack.classList.add('hidden');
      }

      scorePill.textContent = `${score}đ • ${activeUpg >= 3 ? 'MAX' : `${activeUpg}/3`}`;

      // Sync each weapon button's independent 3-pip upgrade bar
      const wBtns = document.querySelectorAll('.weapon-btn');
      wBtns.forEach((btn) => {
        const wIdx = Number(btn.dataset.w) || 0;
        const upg = upgrades[wIdx] || 0;
        btn.classList.toggle('maxed', upg >= 3);
        const pips = btn.querySelectorAll('.w-pips i');
        pips.forEach((pip, idx) => {
          pip.classList.toggle('filled', idx < upg);
        });
      });

      if (dead) {
        respawnOverlay.classList.remove('hidden');
        respawnCountdown.textContent = `Hồi sinh sau ${Math.max(1, respawnTimer)}s`;
      } else {
        respawnOverlay.classList.add('hidden');
      }
    }

    // Process transient events for particles, shake & sound
    if (snap.ev && snap.ev.length > 0) {
      for (let i = 0; i < snap.ev.length; i++) {
        const [type, x, y, val, color, r] = snap.ev[i];
        if (type === 'shoot') {
          if (me && Math.hypot(x - me[1], y - me[2]) < 160) {
            sound.playShoot(val);
          }
        } else if (type === 'hit') {
          renderer.spawnParticles(x, y, color || '#00f5ff', 4, 110);
        } else if (type === 'boom') {
          renderer.spawnRing(x, y, r || 95, color || '#ff2e93', 0.34);
          renderer.spawnParticles(x, y, color || '#ff2e93', 16, 230);
          renderer.addShake(5);
          sound.playBoom();
        } else if (type === 'kill') {
          renderer.spawnRing(x, y, r || 42, color || '#ff5d8f', 0.28);
          renderer.spawnParticles(x, y, color || '#ff5d8f', 12, 190);
          renderer.spawnText(x, y, val, '#ffd166', 14);
          sound.playKill();
        } else if (type === 'pickup') {
          renderer.spawnText(x, y, val, color || '#38ef7d', 15);
          sound.playPickup();
        } else if (type === 'phit') {
          renderer.spawnText(x, y, val, '#ff4d6d', 15);
          if (me && Math.hypot(x - me[1], y - me[2]) < 40) {
            renderer.addShake(6);
            sound.playHit();
          }
        } else if (type === 'pdeath') {
          renderer.spawnRing(x, y, 70, color || '#ff2e93', 0.45);
          renderer.spawnParticles(x, y, color || '#ff2e93', 20, 220);
        } else if (type === 'wave_clear') {
          showBanner(`✨ ĐÃ VƯỢT ĐỢT ${val}!`, false);
        } else if (type === 'boss_phase2') {
          showBanner(`🔥 ${val}`, true);
          renderer.spawnRing(x, y, r || 180, '#ff2e93', 0.6);
          renderer.addShake(10);
          sound.playWave(true);
        } else if (type === 'boss_death') {
          showBanner('🎉 SIÊU BOSS ĐÃ BỊ HẠ GỤC!', false);
          renderer.spawnRing(x, y, 260, '#ffd166', 0.9);
          renderer.spawnParticles(x, y, '#ffd166', 35, 340);
          renderer.spawnParticles(x, y, '#00f5ff', 30, 320);
          renderer.addShake(14);
          sound.playVictory();
        }
      }
    }
  }

  function showBanner(text, isBoss) {
    if (bannerTimer) clearTimeout(bannerTimer);
    waveBanner.textContent = text;
    waveBanner.classList.toggle('boss-alert', Boolean(isBoss));
    waveBanner.classList.remove('hidden');
    bannerTimer = setTimeout(() => {
      waveBanner.classList.add('hidden');
    }, 2600);
  }

  function handleVictory(payload) {
    lastVictoryPayload = payload;
    hud.classList.add('hidden');
    respawnOverlay.classList.add('hidden');
    victoryScreen.classList.remove('hidden');

    vicRoom.textContent = payload.roomName || 'Phòng';
    const mins = Math.floor((payload.durationSec || 0) / 60);
    const secs = String((payload.durationSec || 0) % 60).padStart(2, '0');
    vicDuration.textContent = `${mins}:${secs}`;

    const board = payload.leaderboard || [];
    const me = board.find((item) => item.id === myId) || { name: myName, score: 0, kills: 0 };
    vicMyName.textContent = me.name;
    vicMyScore.textContent = me.score;
    vicMyKills.textContent = me.kills;

    // Render Top 5
    vicLeaderboard.innerHTML = '';
    const top = board.slice(0, 5);
    top.forEach((entry, idx) => {
      const row = document.createElement('div');
      row.className = 'vic-row' + (entry.id === myId ? ' me' : '');

      const left = document.createElement('div');
      left.className = 'vic-row-name';
      const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`;
      const dot = document.createElement('span');
      dot.className = 'vic-dot';
      dot.style.background = entry.color || '#00f5ff';
      const txt = document.createElement('span');
      txt.textContent = `${medal} ${entry.name}`;
      left.append(dot, txt);

      const right = document.createElement('div');
      right.className = 'vic-row-score';
      right.textContent = `${entry.score}đ • ${entry.kills} hạ`;

      row.append(left, right);
      vicLeaderboard.appendChild(row);
    });

    sound.playVictory();
    startFireworks();
  }

  // Play Again -> join fresh random room
  playAgainBtn.addEventListener('click', () => {
    sound.unlock();
    stopFireworks();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ t: 'play_again', name: myName }));
    } else {
      connectAndJoin();
    }
  });

  // Save Keepsake Card (PNG)
  saveCardBtn.addEventListener('click', () => {
    if (!lastVictoryPayload) return;
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 720;
    const ctx = c.getContext('2d');

    // Dark neon gradient background
    const bg = ctx.createLinearGradient(0, 0, 1200, 720);
    bg.addColorStop(0, '#060914');
    bg.addColorStop(0.5, '#0f1b3d');
    bg.addColorStop(1, '#1a0b2e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1200, 720);

    // Decorative neon borders
    ctx.strokeStyle = '#00f5ff';
    ctx.lineWidth = 6;
    ctx.strokeRect(36, 36, 1128, 648);
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.5)';
    ctx.lineWidth = 2;
    ctx.strokeRect(52, 52, 1096, 616);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd166';
    ctx.font = '800 24px "Be Vietnam Pro", Arial, sans-serif';
    ctx.fillText(`NEON TANK — CHIẾN ĐỘI LỚP HỌC • ${lastVictoryPayload.roomName}`, 600, 125);

    ctx.fillStyle = '#00f5ff';
    ctx.font = '900 44px "Be Vietnam Pro", Arial, sans-serif';
    ctx.fillText('Thầy Kiệt chúc các bạn hạnh phúc', 600, 265);
    ctx.fillStyle = '#ff85c0';
    ctx.fillText('trên con đường mình đã chọn', 600, 325);

    ctx.fillStyle = '#e6f0ff';
    ctx.font = 'italic 600 28px "Be Vietnam Pro", Arial, sans-serif';
    ctx.fillText('“Chọn làm điều mình tin, tin vào điều mình làm”', 600, 415);

    const me = (lastVictoryPayload.leaderboard || []).find((i) => i.id === myId) || {
      name: myName, score: 0, kills: 0,
    };
    ctx.fillStyle = '#38ef7d';
    ctx.font = '800 26px "Be Vietnam Pro", Arial, sans-serif';
    ctx.fillText(`Chiến binh: ${me.name}   •   Điểm: ${me.score}   •   Hạ gục: ${me.kills}`, 600, 530);

    ctx.fillStyle = '#9cb2d4';
    ctx.font = '600 18px "Be Vietnam Pro", Arial, sans-serif';
    ctx.fillText('Kỷ niệm cùng Thầy Kiệt — Chúc các bạn luôn vững bước!', 600, 610);

    const link = document.createElement('a');
    link.download = `Ky-niem-Thay-Kiet-${Date.now()}.png`;
    link.href = c.toDataURL('image/png');
    link.click();
  });

  // Live Neon Fireworks on Victory
  function startFireworks() {
    stopFireworks();
    fireworksCanvas.width = window.innerWidth;
    fireworksCanvas.height = window.innerHeight;
    const fctx = fireworksCanvas.getContext('2d');
    const sparks = [];
    const palette = ['#00f5ff', '#ff2e93', '#ffd166', '#38ef7d', '#a78bfa'];
    let spawnClock = 0;

    function launch() {
      const cx = 80 + Math.random() * (fireworksCanvas.width - 160);
      const cy = 60 + Math.random() * (fireworksCanvas.height * 0.45);
      const color = palette[Math.floor(Math.random() * palette.length)];
      for (let i = 0; i < 32; i++) {
        const ang = (i * Math.PI * 2) / 32 + Math.random() * 0.15;
        const spd = 80 + Math.random() * 190;
        sparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          life: 0.9 + Math.random() * 0.55,
          maxLife: 1.45,
          color,
        });
      }
    }

    launch();
    let prev = performance.now();

    function frame(now) {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      fctx.clearRect(0, 0, fireworksCanvas.width, fireworksCanvas.height);

      spawnClock += dt;
      if (spawnClock > 0.65) {
        spawnClock = 0;
        launch();
      }

      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.life -= dt;
        if (s.life <= 0) {
          sparks.splice(i, 1);
          continue;
        }
        s.vy += 120 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        fctx.globalAlpha = Math.max(0, s.life / s.maxLife);
        fctx.fillStyle = s.color;
        fctx.beginPath();
        fctx.arc(s.x, s.y, 3, 0, Math.PI * 2);
        fctx.fill();
      }
      fctx.globalAlpha = 1;
      fireworksRaf = requestAnimationFrame(frame);
    }

    fireworksRaf = requestAnimationFrame(frame);
  }

  function stopFireworks() {
    if (fireworksRaf) {
      cancelAnimationFrame(fireworksRaf);
      fireworksRaf = null;
    }
  }

  // Main Render Loop (60fps smooth)
  let lastFrame = performance.now();
  function renderLoop(now) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    renderer.render(latestSnapshot, myId, dt);
    requestAnimationFrame(renderLoop);
  }
  requestAnimationFrame(renderLoop);
})();
