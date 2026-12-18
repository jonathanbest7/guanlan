import { LanePool } from './lanes.ts';
import type { BarrageSettings } from './workspace.ts';

const MAX_ACTIVE = 80;

/** 一个格子的弹幕层：DOM 节点 + Web Animations，按泳道排布，泳道满了就丢弃。 */
export class BarrageLayer {
  readonly #host: HTMLElement;
  readonly #observer: ResizeObserver;
  readonly #lanes = new LanePool();
  readonly #active = new Set<Animation>();
  #settings: BarrageSettings;
  #width = 0;

  constructor(host: HTMLElement, settings: BarrageSettings) {
    this.#host = host;
    this.#settings = settings;
    this.#observer = new ResizeObserver(() => this.#relayout());
    this.#observer.observe(host);
    this.#relayout();
    this.#apply();
  }

  configure(settings: BarrageSettings): void {
    this.#settings = settings;
    this.#apply();
    this.clear();
  }

  push(text: string, color: string): void {
    if (!this.#settings.enabled || !text.trim() || this.#active.size >= MAX_ACTIVE) return;
    const { fontSize, gap, speed } = this.#settings;
    const node = document.createElement('span');
    node.className = 'barrage-item';
    node.textContent = text;
    node.style.color = color;
    node.style.fontSize = `${fontSize}px`;
    this.#host.append(node);
    const width = node.offsetWidth;
    const lane = this.#lanes.acquire(performance.now(), (width / speed) * 1000);
    if (lane < 0) return node.remove();
    node.style.top = `${lane * (fontSize + gap)}px`;
    const travel = this.#width + width;
    const animation = node.animate(
      [{ transform: 'translateX(0)' }, { transform: `translateX(-${travel}px)` }],
      { duration: (travel / speed) * 1000, easing: 'linear', fill: 'forwards' },
    );
    const drop = (): void => {
      this.#active.delete(animation);
      node.remove();
    };
    this.#active.add(animation);
    animation.onfinish = drop;
    animation.oncancel = drop;
  }

  clear(): void {
    for (const animation of this.#active) animation.cancel();
    this.#active.clear();
    this.#host.replaceChildren();
    this.#lanes.clear();
  }

  dispose(): void {
    this.clear();
    this.#observer.disconnect();
  }

  #relayout(): void {
    const { height } = this.#host.getBoundingClientRect();
    this.#width = this.#host.clientWidth;
    const { fontSize, gap } = this.#settings;
    this.#lanes.resize(Math.max(1, Math.floor(height / (fontSize + gap))));
  }

  #apply(): void {
    this.#host.style.visibility = this.#settings.enabled ? 'visible' : 'hidden';
    this.#host.style.opacity = String(this.#settings.opacity);
    this.#relayout();
  }
}
