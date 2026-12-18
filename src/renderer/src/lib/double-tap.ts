export type TapTimers = {
  setTimer(task: () => void, delayMs: number): unknown;
  clearTimer(handle: unknown): void;
}

type Waiting = { key: string; single: () => void; handle: unknown };

/**
 * 区分同一个键的单击与连按两次。单击的动作要等到双击窗口过去才执行，
 * 连按两次时第一次的单击作废，这样"连按两次放大"不会顺手把声音切一下。
 */
export class DoubleTap {
  readonly #windowMs: number;
  readonly #timers: TapTimers;
  #waiting: Waiting | null = null;

  constructor(windowMs: number, timers: TapTimers) {
    this.#windowMs = windowMs;
    this.#timers = timers;
  }

  /** 还在等第二次按键的键；没有则返回 null。 */
  get waiting(): string | null {
    return this.#waiting?.key ?? null;
  }

  tap(key: string, single: () => void, twice: () => void): void {
    const held = this.#take();
    if (held) {
      if (held.key === key) return twice();
      held.single();
    }
    const handle = this.#timers.setTimer(() => {
      this.#waiting = null;
      single();
    }, this.#windowMs);
    this.#waiting = { key, single, handle };
  }

  /** 等着的单击不等了，直接作废（卸载时用）。 */
  cancel(): void {
    this.#take();
  }

  #take(): Waiting | null {
    const held = this.#waiting;
    this.#waiting = null;
    if (held) this.#timers.clearTimer(held.handle);
    return held;
  }
}
