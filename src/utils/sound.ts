/**
 * 零依赖 Web Audio API 实时合成音效引擎：
 * 首次用户交互惰性初始化并恢复 AudioContext，支持静音状态同步。
 */

interface WebkitWindow extends Window {
  webkitAudioContext?: typeof AudioContext;
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
  }

  /**
   * 在首次用户触控手势（pointerdown / touchstart）中预解锁 AudioContext，
   * 解决 iOS / iPadOS Safari 在异步或 pointermove 中触发音效被静音策略拦截的问题。
   */
  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {
          // 忽略自动播放策略限制
        });
      }
      // 播放 1 采样静默缓冲区以确保 iOS Safari 解除音频静音门禁
      const buffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
    } catch {
      // 忽略异常环境
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') {
      return null;
    }

    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext || (window as WebkitWindow).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {
          // 忽略自动播放策略限制
        });
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private scheduleTone(
    ctx: AudioContext,
    options: {
      type: OscillatorType;
      startFreq: number;
      endFreq?: number;
      startTime: number;
      duration: number;
      peakGain: number;
    }
  ): void {
    const { type, startFreq, endFreq, startTime, duration, peakGain } = options;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, startTime);
    if (endFreq !== undefined && endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, endFreq),
        startTime + duration
      );
    }

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.015, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.01);
  }

  /** 从托盘撕起贴纸：轻快纸张上扬音 */
  public playPickup(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.scheduleTone(ctx, {
      type: 'triangle',
      startFreq: 340,
      endFreq: 580,
      startTime: now,
      duration: 0.075,
      peakGain: 0.12,
    });
  }

  /** 贴纸精准吸附：清脆柔和的木质敲击 + 和弦泛音 */
  public playSnap(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.scheduleTone(ctx, {
      type: 'sine',
      startFreq: 523.25, // C5
      endFreq: 587.33, // D5
      startTime: now,
      duration: 0.11,
      peakGain: 0.16,
    });
    this.scheduleTone(ctx, {
      type: 'triangle',
      startFreq: 783.99, // G5
      startTime: now + 0.035,
      duration: 0.13,
      peakGain: 0.11,
    });
  }

  /** 错位回弹：柔和低沉的下行提示音 */
  public playMiss(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.scheduleTone(ctx, {
      type: 'triangle',
      startFreq: 250,
      endFreq: 155,
      startTime: now,
      duration: 0.14,
      peakGain: 0.13,
    });
  }

  /** 阶段解锁：明亮上行三音琶音 */
  public playStageUnlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99]; // C5 E5 G5
    notes.forEach((freq, index) => {
      this.scheduleTone(ctx, {
        type: 'sine',
        startFreq: freq,
        startTime: now + index * 0.08,
        duration: 0.18,
        peakGain: 0.14,
      });
    });
  }

  /** 通关庆祝：温暖五音和弦琶音 */
  public playComplete(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5]; // C5 E5 G5 B5 C6
    notes.forEach((freq, index) => {
      this.scheduleTone(ctx, {
        type: 'triangle',
        startFreq: freq,
        startTime: now + index * 0.09,
        duration: index === notes.length - 1 ? 0.42 : 0.22,
        peakGain: 0.15,
      });
    });
  }
}

export const soundEngine = new SoundEngine();
