'use strict';

(function () {
  class NeonControls {
    constructor(canvas, onWeaponChange) {
      this.canvas = canvas;
      this.onWeaponChange = onWeaponChange || (() => {});

      this.state = {
        mx: 0,
        my: 0,
        aimAngle: 0,
        fire: false,
        autoAim: true,
        weapon: 0,
      };

      // Keyboard & Mouse
      this.keys = new Set();
      this.mouseDown = false;
      this.mouseX = window.innerWidth / 2;
      this.mouseY = window.innerHeight / 2;
      this.hasMouseMoved = false;

      // Multi-touch tracking by touch.identifier
      this.moveTouchId = null;
      this.moveOriginX = 0;
      this.moveOriginY = 0;
      this.moveVecX = 0;
      this.moveVecY = 0;

      this.fireTouchId = null;
      this.fireOriginX = 0;
      this.fireOriginY = 0;

      // DOM Elements
      this.joyHint = document.getElementById('joy-hint');
      this.joyBase = document.getElementById('move-joy-base');
      this.joyKnob = document.getElementById('move-joy-knob');
      this.fireZone = document.getElementById('fire-stick-zone');
      this.fireKnob = document.getElementById('fire-knob');
      this.weaponBtns = Array.from(document.querySelectorAll('.weapon-btn'));

      this.updateLayout();
      this.bindEvents();
    }

    // Dynamic viewport-adaptive polar layout (Method 1)
    updateLayout() {
      const vv = window.visualViewport;
      const vw = Math.round(vv ? vv.width : window.innerWidth);
      const vh = Math.round(vv ? vv.height : window.innerHeight);
      if (vw <= 0 || vh <= 0) return;

      const shortSide = Math.min(vw, vh);
      const isLandscape = vw > vh;
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

      const fire = Math.round(isLandscape ? clamp(shortSide * 0.21, 66, 92) : clamp(shortSide * 0.22, 74, 94));
      const fireKnob = Math.round(fire * 0.70);
      const skill = Math.round(clamp(fire * 0.61, 44, 58));
      const gap = Math.round(clamp(shortSide * 0.024, 8, 11));
      const pad = 6;
      const fireCenter = pad + fire / 2;
      const R = fire / 2 + skill / 2 + gap;

      // Exact polar arc coordinates hugging the Fire stick (angles 183°, 135°, 87°)
      const angles = [183, 135, 87];
      const pos = angles.map((deg) => {
        const rad = (deg * Math.PI) / 180;
        return {
          r: Math.round(fireCenter - Math.cos(rad) * R - skill / 2),
          b: Math.round(fireCenter + Math.sin(rad) * R - skill / 2),
        };
      });

      const clusterSize = Math.ceil(fireCenter + R + skill / 2 + 8);
      const arcSize = Math.round(R * 2);
      const arcOffset = Math.round(fireCenter - R);
      const joyHint = Math.round(clamp(shortSide * 0.225, 76, 102));
      const joyHintDot = Math.round(joyHint * 0.42);
      const edgeX = isLandscape ? Math.round(clamp(vw * 0.028, 14, 34)) : Math.round(clamp(vw * 0.024, 8, 18));
      const edgeY = isLandscape ? Math.round(clamp(vh * 0.032, 10, 22)) : Math.round(clamp(vh * 0.022, 12, 24));
      const svgSize = Math.round(skill * 0.44);
      const pipW = Math.max(7, Math.round(skill * 0.15));

      const root = document.documentElement.style;
      root.setProperty('--vv-h', `${vh}px`);
      root.setProperty('--fire-size', `${fire}px`);
      root.setProperty('--fire-knob', `${fireKnob}px`);
      root.setProperty('--skill-size', `${skill}px`);
      root.setProperty('--skill-svg', `${svgSize}px`);
      root.setProperty('--pip-w', `${pipW}px`);
      root.setProperty('--cluster-size', `${clusterSize}px`);
      root.setProperty('--arc-size', `${arcSize}px`);
      root.setProperty('--arc-offset', `${arcOffset}px`);
      root.setProperty('--w0-r', `${pos[0].r}px`);
      root.setProperty('--w0-b', `${pos[0].b}px`);
      root.setProperty('--w1-r', `${pos[1].r}px`);
      root.setProperty('--w1-b', `${pos[1].b}px`);
      root.setProperty('--w2-r', `${pos[2].r}px`);
      root.setProperty('--w2-b', `${pos[2].b}px`);
      root.setProperty('--joy-hint-size', `${joyHint}px`);
      root.setProperty('--joy-hint-dot', `${joyHintDot}px`);
      root.setProperty('--edge-x', `${edgeX}px`);
      root.setProperty('--edge-y', `${edgeY}px`);
    }

    bindEvents() {
      const scheduleLayout = () => {
        this.updateLayout();
        setTimeout(() => this.updateLayout(), 120);
      };
      window.addEventListener('resize', scheduleLayout);
      window.addEventListener('orientationchange', scheduleLayout);
      document.addEventListener('fullscreenchange', scheduleLayout);
      document.addEventListener('webkitfullscreenchange', scheduleLayout);
      if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', () => this.updateLayout());
        window.visualViewport.addEventListener('scroll', () => this.updateLayout());
      }

      // Weapon buttons
      this.weaponBtns.forEach((btn) => {
        const select = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const w = Number(btn.dataset.w) || 0;
          this.setWeapon(w);
        };
        btn.addEventListener('touchstart', select, { passive: false });
        btn.addEventListener('mousedown', select);
      });

      // Fire / Aim stick (Brawl Stars style: tap/hold = auto-aim, drag = manual aim)
      this.fireZone.addEventListener('touchstart', (e) => {
        e.preventDefault();
        if (this.fireTouchId !== null) return;
        const touch = e.changedTouches[0];
        this.fireTouchId = touch.identifier;
        const rect = this.fireZone.getBoundingClientRect();
        this.fireOriginX = rect.left + rect.width / 2;
        this.fireOriginY = rect.top + rect.height / 2;
        this.state.fire = true;
        this.state.autoAim = true;
        this.fireZone.classList.add('firing');
        this.updateFireStick(touch.clientX, touch.clientY);
      }, { passive: false });

      this.fireZone.addEventListener('touchmove', (e) => {
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const touch = e.changedTouches[i];
          if (touch.identifier === this.fireTouchId) {
            this.updateFireStick(touch.clientX, touch.clientY);
          }
        }
      }, { passive: false });

      const endFireTouch = (e) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === this.fireTouchId) {
            this.fireTouchId = null;
            this.state.fire = false;
            this.state.autoAim = true;
            this.fireZone.classList.remove('firing');
            this.fireKnob.style.transform = 'translate(0px, 0px)';
          }
        }
      };
      this.fireZone.addEventListener('touchend', endFireTouch);
      this.fireZone.addEventListener('touchcancel', endFireTouch);

      // Left / Arena dynamic floating movement joystick
      document.addEventListener('touchstart', (e) => {
        if (e.target.closest('button, input, .overlay, .fire-stick-zone, .weapon-btn, .weapon-dock')) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          const touch = e.changedTouches[i];
          if (this.moveTouchId === null && touch.clientX < window.innerWidth * 0.52) {
            this.moveTouchId = touch.identifier;
            this.moveOriginX = touch.clientX;
            this.moveOriginY = touch.clientY;
            this.moveVecX = 0;
            this.moveVecY = 0;
            this.joyBase.style.left = `${this.moveOriginX}px`;
            this.joyBase.style.top = `${this.moveOriginY}px`;
            this.joyKnob.style.transform = 'translate(0px, 0px)';
            this.joyBase.classList.remove('hidden');
            if (this.joyHint) this.joyHint.classList.add('active');
          }
        }
      }, { passive: true });

      document.addEventListener('touchmove', (e) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          const touch = e.changedTouches[i];
          if (touch.identifier === this.moveTouchId) {
            const dx = touch.clientX - this.moveOriginX;
            const dy = touch.clientY - this.moveOriginY;
            const maxR = 46;
            const dist = Math.hypot(dx, dy);
            const clamped = Math.min(dist, maxR);
            const ang = Math.atan2(dy, dx);
            const kx = dist > 0 ? Math.cos(ang) * clamped : 0;
            const ky = dist > 0 ? Math.sin(ang) * clamped : 0;
            this.moveVecX = kx / maxR;
            this.moveVecY = ky / maxR;
            this.joyKnob.style.transform = `translate(${kx}px, ${ky}px)`;
          } else if (touch.identifier === this.fireTouchId) {
            this.updateFireStick(touch.clientX, touch.clientY);
          }
        }
      }, { passive: true });

      const endMoveTouch = (e) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          const tid = e.changedTouches[i].identifier;
          if (tid === this.moveTouchId) {
            this.moveTouchId = null;
            this.moveVecX = 0;
            this.moveVecY = 0;
            this.joyBase.classList.add('hidden');
            this.joyKnob.style.transform = 'translate(0px, 0px)';
            if (this.joyHint) this.joyHint.classList.remove('active');
          }
          if (tid === this.fireTouchId) {
            this.fireTouchId = null;
            this.state.fire = false;
            this.state.autoAim = true;
            this.fireZone.classList.remove('firing');
            this.fireKnob.style.transform = 'translate(0px, 0px)';
          }
        }
      };
      document.addEventListener('touchend', endMoveTouch);
      document.addEventListener('touchcancel', endMoveTouch);

      // Keyboard controls (Desktop)
      window.addEventListener('keydown', (e) => {
        if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
        const k = e.key.toLowerCase();
        if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
          this.keys.add(k);
        }
        if (k === '1') this.setWeapon(0);
        else if (k === '2') this.setWeapon(1);
        else if (k === '3') this.setWeapon(2);
      });

      window.addEventListener('keyup', (e) => {
        this.keys.delete(e.key.toLowerCase());
      });

      window.addEventListener('blur', () => {
        this.keys.clear();
        this.mouseDown = false;
      });

      // Mouse controls (Desktop)
      this.canvas.addEventListener('mousedown', (e) => {
        if (e.button === 0) {
          this.mouseDown = true;
          this.mouseX = e.clientX;
          this.mouseY = e.clientY;
        }
      });
      window.addEventListener('mouseup', (e) => {
        if (e.button === 0) this.mouseDown = false;
      });
      window.addEventListener('mousemove', (e) => {
        this.mouseX = e.clientX;
        this.mouseY = e.clientY;
        this.hasMouseMoved = true;
      });
      window.addEventListener('wheel', (e) => {
        if (document.querySelector('.overlay:not(.hidden)')) return;
        const dir = e.deltaY > 0 ? 1 : -1;
        this.setWeapon((this.state.weapon + dir + 3) % 3);
      }, { passive: true });
    }

    updateFireStick(clientX, clientY) {
      const dx = clientX - this.fireOriginX;
      const dy = clientY - this.fireOriginY;
      const maxR = 30;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(dist, maxR);
      const ang = Math.atan2(dy, dx);
      const kx = dist > 0 ? Math.cos(ang) * clamped : 0;
      const ky = dist > 0 ? Math.sin(ang) * clamped : 0;
      this.fireKnob.style.transform = `translate(${kx}px, ${ky}px)`;

      // Threshold: light drag (>14px) switches to manual aim
      if (dist > 14) {
        this.state.autoAim = false;
        this.state.aimAngle = ang;
      } else {
        this.state.autoAim = true;
      }
    }

    setWeapon(w) {
      this.state.weapon = w;
      this.weaponBtns.forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.w) === w);
      });
      this.onWeaponChange(w);
    }

    sampleInput(renderer, myPos) {
      let mx = this.moveVecX;
      let my = this.moveVecY;

      if (this.moveTouchId === null) {
        mx = 0;
        my = 0;
        if (this.keys.has('a') || this.keys.has('arrowleft')) mx -= 1;
        if (this.keys.has('d') || this.keys.has('arrowright')) mx += 1;
        if (this.keys.has('w') || this.keys.has('arrowup')) my -= 1;
        if (this.keys.has('s') || this.keys.has('arrowdown')) my += 1;
      }

      this.state.mx = +mx.toFixed(2);
      this.state.my = +my.toFixed(2);

      // Desktop firing & aiming
      if (this.fireTouchId === null) {
        const keyFire = this.keys.has(' ');
        this.state.fire = this.mouseDown || keyFire;
        if (this.hasMouseMoved && myPos) {
          this.state.autoAim = false;
          this.state.aimAngle = +renderer.screenToWorldAngle(this.mouseX, this.mouseY, myPos.x, myPos.y).toFixed(2);
        } else {
          this.state.autoAim = true;
        }
      }

      return {
        t: 'i',
        mx: this.state.mx,
        my: this.state.my,
        a: +this.state.aimAngle.toFixed(2),
        f: this.state.fire ? 1 : 0,
        aa: this.state.autoAim ? 1 : 0,
        w: this.state.weapon,
      };
    }
  }

  window.NeonControls = NeonControls;
})();
