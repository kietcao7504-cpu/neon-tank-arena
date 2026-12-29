'use strict';

(function () {
  class NeonSound {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.lastShootTime = 0;
    }

    unlock() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    toggleMute() {
      this.muted = !this.muted;
      return this.muted;
    }

    tone(type, f1, f2, dur, vol = 0.08, delay = 0) {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(f1, now);
      if (f2 !== f1) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, f2), now + dur);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(vol, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    playShoot(weaponId) {
      const nowMs = performance.now();
      if (nowMs - this.lastShootTime < 55) return;
      this.lastShootTime = nowMs;

      if (weaponId === '0' || weaponId === 0) {
        this.tone('triangle', 680, 220, 0.07, 0.045);
      } else if (weaponId === '1' || weaponId === 1) {
        this.tone('sawtooth', 360, 120, 0.11, 0.055);
      } else {
        this.tone('square', 220, 75, 0.18, 0.07);
      }
    }

    playBoom() {
      this.tone('sawtooth', 140, 34, 0.28, 0.09);
      this.tone('triangle', 90, 28, 0.32, 0.07);
    }

    playKill() {
      this.tone('triangle', 420, 680, 0.09, 0.055);
    }

    playPickup() {
      this.tone('sine', 523, 523, 0.09, 0.07, 0);
      this.tone('sine', 659, 659, 0.1, 0.07, 0.06);
      this.tone('sine', 784, 988, 0.14, 0.08, 0.12);
    }

    playHit() {
      this.tone('sawtooth', 180, 95, 0.09, 0.06);
    }

    playWave(isBoss = false) {
      if (isBoss) {
        this.tone('sawtooth', 180, 130, 0.28, 0.08, 0);
        this.tone('sawtooth', 165, 110, 0.36, 0.08, 0.24);
        this.tone('square', 140, 90, 0.45, 0.09, 0.5);
      } else {
        this.tone('triangle', 440, 440, 0.12, 0.07, 0);
        this.tone('triangle', 554, 554, 0.14, 0.07, 0.1);
        this.tone('triangle', 659, 880, 0.22, 0.08, 0.2);
      }
    }

    playVictory() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, idx) => {
        this.tone('triangle', n, n, 0.28, 0.09, idx * 0.13);
      });
      this.tone('sine', 1046.5, 1318.5, 0.55, 0.09, 0.56);
    }
  }

  window.NeonSound = NeonSound;
})();
