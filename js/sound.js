/**
 * AulaViva — Web Audio Synthesizer for Classroom Sound Effects
 * Zero external audio assets needed; mute state persisted locally.
 */

const MUTE_KEY = 'aulaviva_sound_muted';

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem(MUTE_KEY) === '1';
  }

  isMuted() {
    return this.muted;
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    return this.muted;
  }

  _ensureCtx() {
    if (this.muted) return null;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  _tone(freq, duration, type = 'sine', volume = 0.08, delay = 0) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playJoin() {
    this._tone(523.25, 0.11, 'triangle', 0.07, 0);
    this._tone(659.25, 0.14, 'triangle', 0.07, 0.07);
  }

  playTick(urgent = false) {
    this._tone(urgent ? 880 : 620, 0.07, 'sine', urgent ? 0.09 : 0.045, 0);
  }

  playAnswerLock() {
    this._tone(440, 0.08, 'sine', 0.06, 0);
    this._tone(587.33, 0.1, 'sine', 0.06, 0.05);
  }

  playReveal() {
    this._tone(392.0, 0.12, 'triangle', 0.08, 0);
    this._tone(523.25, 0.12, 'triangle', 0.08, 0.09);
    this._tone(659.25, 0.24, 'triangle', 0.09, 0.18);
  }

  playCorrect() {
    this._tone(587.33, 0.11, 'triangle', 0.09, 0);
    this._tone(880.0, 0.22, 'triangle', 0.09, 0.09);
  }

  playWrong() {
    this._tone(260, 0.15, 'sawtooth', 0.045, 0);
    this._tone(200, 0.22, 'sawtooth', 0.045, 0.12);
  }

  playPodium() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this._tone(n, idx === 3 ? 0.45 : 0.15, 'triangle', 0.1, idx * 0.11);
    });
  }
}

export const sound = new SoundEngine();
