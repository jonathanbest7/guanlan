import type { FeedKind, FeedLine, FeedPlan } from '../../../shared/contract.ts';

export type FeedPhase = 'connecting' | 'playing' | 'stalled' | 'offline' | 'failed';
export type FeedStatus = { phase: FeedPhase; note: string; cdn: string };

/** 调度只用到 video 元素的这几个成员，这样不依赖浏览器也能验证逻辑。 */
export type FeedVideo = { currentTime: number; play(): Promise<void> };
export type FeedHandle = { dispose(): void };
/** quick 为真表示线路本身不可用，调度器应该马上换线，而不是当成限流去退避。 */
export type FeedHooks = { onError(detail: string, quick?: boolean): void; onEnded(): void };

export interface FeedPort {
  resolve(roomId: string, bitrate: number): Promise<FeedPlan>;
  /** 这条线路当前有没有这个清晰度：不是每条线路都提供每个档位，先探一下省得白等。 */
  available(line: FeedLine, bitrate: number): Promise<boolean>;
  /** 建连前由端口按线路材料现签地址；bitrate 是当前清晰度档位。 */
  attach(video: FeedVideo, line: FeedLine, hooks: FeedHooks, bitrate: number): FeedHandle | Promise<FeedHandle>;
  /** 节点按 IP 限制新建连接的频率，全应用的建连在这里排队。 */
  hold(): Promise<void>;
  now(): number;
  random(): number;
  setTimer(task: () => void, delayMs: number): unknown;
  clearTimer(handle: unknown): void;
}

const FIRST_RETRY_MS = 10_000;
const MAX_RETRY_MS = 300_000;
const OFFLINE_RECHECK_MS = 60_000;
const PROBE_INTERVAL_MS = 2_000;
const BUFFERING_MS = 3_000;
const STALL_MS = 8_000;
/** 实际看满这么多秒才算这条线路稳住。 */
const SETTLE_SECONDS = 30;
/** 起播后每半分钟结一次账：画面走的不到一半就是走走停停，干等不如换线。 */
const TRICKLE_WINDOW_MS = 30_000;
const TRICKLE_RATIO = 0.5;
/** 建连后这么快就报错，说明是这条线路本身不通，不值得等。 */
const QUICK_FAIL_MS = 4_000;
/** 播放不到这么久就自行结束，说明节点只给了这个 IP 开头几秒。 */
const EARLY_END_MS = 30_000;
/** 提前结束之后这么久内不再选 FLV：节点的这种差别待遇是临时的，各条 FLV 线路都一样，马上换线只会多挨几次拒绝。 */
const PREVIEW_COOLDOWN_MS = 60_000;
/** HLS 的播放列表要排队，被节点限流时还要重试，等画面和等缓冲都比 FLV 宽松。 */
const HLS_STARTUP_MS = 30_000;
const HLS_STALL_MS = 15_000;

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const label = (line: FeedLine): string => `${line.cdn || '线路'}·${line.kind.toUpperCase()}`;

/**
 * 一个格子的拉流调度：解析线路 → 建连 → 盯着画面是否在走 → 失败后换线重试。
 * 各家节点的好坏随时段变化，所以不写死偏好：
 * - 建连后立刻报错：不等，直接换下一条线路；
 * - 播放几秒就自行结束：节点只给了开头几秒，一分钟内不再碰 FLV，有 HLS 就用它顶替，没有就退避；
 * - 画面走走停停、单次停顿又够不着卡住的判定线：每半分钟结一次账，走的不到一半就换线；
 * - 所有线路都试过，或播放中途断开：十秒起步指数退避，节点对高频建连会返回 403；
 * - 稳定播放半分钟后退避清零，这条线路成为首选，之后重试先回到它。
 */
export class FeedRunner {
  readonly #roomId: string;
  readonly #video: FeedVideo;
  readonly #port: FeedPort;
  readonly #emit: (status: FeedStatus) => void;
  #bitrate: number;
  #epoch = 0;
  #retry: unknown = null;
  #probe: unknown = null;
  #handle: FeedHandle | null = null;
  #failures = 0;
  #tries = 0;
  #quick = 0;
  #lines = 1;
  #kinds: FeedKind[] = [];
  #line = 0;
  #kind: FeedKind = 'flv';
  #good: number | null = null;
  /** 这个时刻之前不选 FLV（0 表示没停用过）。 */
  #flvBanUntil = 0;
  /** 最近一轮探测里没有当前清晰度的线路；换一轮就作废。 */
  #missing = new Set<number>();
  #started = false;
  #settled = false;
  #attachedAt = 0;
  /** 这次建连以来实际看过的秒数 */
  #watched = 0;
  /** 最近一段观察窗的起点与当时的播放位置 */
  #windowAt = 0;
  #windowFrom = 0;
  #position = 0;
  #progressAt = 0;
  #status: FeedStatus = { phase: 'connecting', note: '准备中', cdn: '' };

  constructor(roomId: string, video: FeedVideo, port: FeedPort, emit: (status: FeedStatus) => void, bitrate = 0) {
    this.#roomId = roomId;
    this.#video = video;
    this.#port = port;
    this.#emit = emit;
    this.#bitrate = bitrate;
  }

  get status(): FeedStatus {
    return this.#status;
  }

  start(): void {
    this.#release();
    this.#epoch += 1;
    void this.#attempt(this.#epoch);
  }

  /** 切换清晰度不算故障：立即重连，不影响退避计数。哪条线路有哪个清晰度因档位而异，换了档位就重新探。 */
  setBitrate(bitrate: number): void {
    if (bitrate === this.#bitrate) return;
    this.#bitrate = bitrate;
    this.#good = null;
    this.#flvBanUntil = 0;
    this.#missing.clear();
    this.start();
  }

  /** 手动重载：清空退避、线路记忆与停用期。 */
  restart(): void {
    this.#failures = 0;
    this.#tries = 0;
    this.#quick = 0;
    this.#good = null;
    this.#flvBanUntil = 0;
    this.#missing.clear();
    this.start();
  }

  dispose(): void {
    this.#release();
    this.#epoch += 1;
  }

  async #attempt(epoch: number): Promise<void> {
    const alive = (): boolean => epoch === this.#epoch;
    this.#set({ phase: 'connecting', note: '解析线路', cdn: '' });
    let plan: FeedPlan;
    try {
      plan = await this.#port.resolve(this.#roomId, this.#bitrate);
    } catch (error) {
      if (alive()) this.#fail(epoch, `线路解析失败：${reason(error)}`, false, false);
      return;
    }
    if (!alive()) return;
    if (!plan.live) return this.#away(epoch);

    this.#lines = plan.lines.length;
    this.#kinds = plan.lines.map((item) => item.kind);
    if (this.#flvBanUntil !== 0 && this.#port.now() >= this.#flvBanUntil) {
      // 停用期里 HLS 播稳过的话，它的首选资格随之作废：按原顺序从 FLV 试起
      if (this.#good !== null && this.#kinds[this.#good] === 'hls') {
        this.#good = null;
        this.#tries = 0;
      }
      this.#flvBanUntil = 0;
    }
    // 连续换线共用同一份探测结果，退避过后或重新稳定过才算新一轮
    if (this.#quick === 0) this.#missing.clear();
    // 首选线路在当前清晰度下稳定播过，不必再探；其余 FLV 线路先探一下，没有这个清晰度的跳过。
    // 最多探完一轮，都探过了就按原来的顺序硬着头皮连
    let index = this.#pick(plan.lines.length);
    for (let probed = 0; probed < plan.lines.length; probed += 1) {
      const candidate = plan.lines[index];
      if (!candidate || candidate.kind !== 'flv' || index === this.#good || (await this.#port.available(candidate, this.#bitrate))) break;
      if (!alive()) return;
      this.#missing.add(index);
      index = this.#pick(plan.lines.length);
    }
    const line = plan.lines[index];
    if (!line) return this.#fail(epoch, this.#port.now() < this.#flvBanUntil ? '节点暂时只给了开头几秒' : '没有可用的直播线路', false, false);
    await this.#port.hold();
    if (!alive()) return;

    this.#line = index;
    this.#kind = line.kind;
    this.#started = false;
    this.#settled = false;
    this.#watched = 0;
    this.#set({ phase: 'connecting', note: '连接中', cdn: label(line) });
    this.#position = this.#video.currentTime;
    this.#progressAt = this.#port.now();
    this.#attachedAt = this.#progressAt;
    // 一次建连只结算一次：线路报错后销毁播放器会让 play() 的 promise 被打断，那次打断不再算失败
    let handle: FeedHandle | null = null;
    const current = (): boolean => alive() && this.#handle === handle;
    try {
      handle = await this.#port.attach(
        this.#video,
        line,
        {
          onError: (detail, quick) => {
            if (current()) this.#fail(epoch, detail, true, false, quick);
          },
          onEnded: () => {
            if (!current()) return;
            const early = this.#endedEarly();
            this.#fail(epoch, early ? '节点只给了开头几秒' : '直播流已结束', true, early);
          },
        },
        this.#bitrate,
      );
      // 等签名的这段时间里格子可能已经被关掉或重载
      if (!alive()) return handle.dispose();
      this.#handle = handle;
      // 先把巡检挂上再等 play()：起播慢的时候 play() 会一直挂着，不能让它挡住"一直没有画面"的判定
      this.#probe = this.#port.setTimer(() => this.#probeNow(epoch), PROBE_INTERVAL_MS);
      await this.#video.play();
    } catch (error) {
      if (current()) this.#fail(epoch, `播放器启动失败：${reason(error)}`, true, false);
      return;
    }
  }

  #probeNow(epoch: number): void {
    this.#probe = null;
    if (epoch !== this.#epoch) return;
    const now = this.#port.now();
    // 播放进度倒退说明新流已经接上并重置了时间轴，同样算作画面在走
    const position = this.#video.currentTime;
    if (position > this.#position + 0.05 || position < this.#position) {
      if (!this.#started || position < this.#position) {
        if (!this.#started) {
          this.#started = true;
          this.#quick = 0;
        }
        this.#windowAt = now;
        this.#windowFrom = position;
      } else {
        this.#watched += position - this.#position;
      }
      if (this.#status.phase !== 'playing') this.#set({ phase: 'playing', note: '', cdn: this.#status.cdn });
      this.#position = position;
      this.#progressAt = now;
      if (!this.#settled && this.#watched >= SETTLE_SECONDS) {
        this.#settled = true;
        this.#good = this.#line;
        this.#failures = 0;
        this.#tries = 0;
      }
    } else {
      const idle = now - this.#progressAt;
      const limit = this.#kind === 'hls' ? (this.#started ? HLS_STALL_MS : HLS_STARTUP_MS) : STALL_MS;
      if (idle >= limit) return this.#fail(epoch, this.#started ? '画面卡住' : '连接后一直没有画面', false, false);
      if (this.#started && idle >= BUFFERING_MS && this.#status.phase !== 'stalled') {
        this.#set({ phase: 'stalled', note: '缓冲中', cdn: this.#status.cdn });
      }
    }
    // 走走停停：单次停顿够不着卡住的判定线，就按半分钟结账，走的不到一半换线
    if (this.#started && now - this.#windowAt >= TRICKLE_WINDOW_MS) {
      if (position - this.#windowFrom < ((now - this.#windowAt) / 1000) * TRICKLE_RATIO) {
        return this.#fail(epoch, '画面走走停停', false, false);
      }
      this.#windowAt = now;
      this.#windowFrom = position;
    }
    this.#probe = this.#port.setTimer(() => this.#probeNow(epoch), PROBE_INTERVAL_MS);
  }

  /** 从首选线路起找一个没被排除的；都探不到就作废探测结果按原顺序硬连，停用中的 FLV 除外。 */
  #pick(count: number): number {
    if (count <= 0) return -1;
    const banned = this.#port.now() < this.#flvBanUntil;
    const excluded = (index: number): boolean => this.#missing.has(index) || (banned && this.#kinds[index] === 'flv');
    const start = this.#good ?? 0;
    // 有首选线路时第一次重试先回到它自己，之后才依次往后
    const offset = this.#good === null ? this.#tries : Math.max(0, this.#tries - 1);
    const find = (): number => {
      for (let step = offset; step < offset + count; step++) {
        const candidate = (start + step) % count;
        if (!excluded(candidate)) return candidate;
      }
      return -1;
    };
    const chosen = find();
    if (chosen >= 0) return chosen;
    this.#missing.clear();
    return find();
  }

  /**
   * 直播流被服务端正常结束只有两种情况：主播下播（此前必然已稳定播放），或者节点只给了开头几秒。
   * 开头几秒是一口气下发的，结束通知来得比第一次巡检还早，所以不能依赖"是否出过画面"来判断。
   */
  #endedEarly(): boolean {
    return !this.#settled && this.#port.now() - this.#attachedAt < EARLY_END_MS;
  }

  #fail(epoch: number, note: string, fromConnection: boolean, earlyEnd: boolean, quick = false): void {
    const cdn = this.#status.cdn;
    this.#release();
    this.#tries += 1;
    if (earlyEnd) {
      this.#flvBanUntil = this.#port.now() + PREVIEW_COOLDOWN_MS;
      if (this.#good !== null && this.#kinds[this.#good] === 'flv') this.#good = null;
    }
    // HLS 的错误多半是节点限流，立刻重试只会把额度用光；只有线路本身不可用才马上换线
    const rotate = (quick || this.#kind !== 'hls') && fromConnection && this.#quick < this.#lines && (earlyEnd || quick || this.#port.now() - this.#attachedAt <= QUICK_FAIL_MS);
    let delay = 0;
    let suffix = '换线路重试';
    if (!rotate) {
      const base = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** this.#failures);
      this.#failures += 1;
      this.#quick = 0;
      delay = Math.round(base * (0.75 + 0.5 * this.#port.random()));
      suffix = `${Math.ceil(delay / 1000)} 秒后重试`;
    } else {
      this.#quick += 1;
    }
    this.#set({ phase: 'failed', note: `${note}，${suffix}`, cdn });
    this.#retry = this.#port.setTimer(() => {
      this.#retry = null;
      if (epoch === this.#epoch) void this.#attempt(epoch);
    }, delay);
  }

  #away(epoch: number): void {
    this.#release();
    this.#flvBanUntil = 0;
    this.#missing.clear();
    this.#set({ phase: 'offline', note: '主播未开播，一分钟后自动重试', cdn: '' });
    this.#retry = this.#port.setTimer(() => {
      this.#retry = null;
      if (epoch === this.#epoch) void this.#attempt(epoch);
    }, OFFLINE_RECHECK_MS);
  }

  #release(): void {
    if (this.#retry !== null) this.#port.clearTimer(this.#retry);
    if (this.#probe !== null) this.#port.clearTimer(this.#probe);
    this.#retry = null;
    this.#probe = null;
    const handle = this.#handle;
    this.#handle = null;
    handle?.dispose();
  }

  #set(status: FeedStatus): void {
    this.#status = status;
    this.#emit(status);
  }
}
