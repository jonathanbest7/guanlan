/**
 * 泳道占用表：每条泳道记着"上一条弹幕的尾巴完全进入画面"的时刻。
 * 所有弹幕同速移动，只要新弹幕出发时前一条的尾巴已经进入画面，两者就不会重叠。
 */
export class LanePool {
  readonly #freeAt: number[] = [];

  resize(count: number): void {
    while (this.#freeAt.length < count) this.#freeAt.push(0);
    this.#freeAt.length = count;
  }

  get size(): number {
    return this.#freeAt.length;
  }

  /** 返回可用泳道的下标，全部占用时返回 -1。 */
  acquire(now: number, enterMs: number): number {
    let pick = -1;
    let oldest = Infinity;
    for (let index = 0; index < this.#freeAt.length; index++) {
      const freeAt = this.#freeAt[index] ?? 0;
      if (freeAt > now || freeAt >= oldest) continue;
      pick = index;
      oldest = freeAt;
    }
    if (pick !== -1) this.#freeAt[pick] = now + enterMs;
    return pick;
  }

  clear(): void {
    this.#freeAt.fill(0);
  }
}
