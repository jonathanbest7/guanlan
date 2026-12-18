import Hls, {
  LoadStats,
  type HlsConfig,
  type LoadPolicy,
  type Loader,
  type LoaderCallbacks,
  type LoaderConfiguration,
  type LoaderContext,
  type LoaderStats,
} from 'hls.js';
import mpegts from 'mpegts.js';
import type { FeedLine } from '../../../shared/contract.ts';
import { bridge, message } from './bridge.ts';
import type { FeedHandle, FeedHooks, FeedPort, FeedVideo } from './feed.ts';

const CONNECTION_SPACING_MS = 1_000;
let nextSlotAt = 0;

/** 一次添加多个房间时把建连稍微错开，免得同时抢带宽。 */
async function hold(): Promise<void> {
  const at = Math.max(Date.now(), nextSlotAt);
  nextSlotAt = at + CONNECTION_SPACING_MS;
  const wait = at - Date.now();
  if (wait > 0) await new Promise<void>((resolve) => setTimeout(resolve, wait));
}

async function attachFlv(video: FeedVideo, line: FeedLine, hooks: FeedHooks, bitrate: number): Promise<FeedHandle> {
  const player = mpegts.createPlayer({ type: 'flv', isLive: true, url: await bridge.sign(line, bitrate) }, {
    enableWorker: true,
    enableStashBuffer: false,
    liveBufferLatencyChasing: true,
    autoCleanupSourceBuffer: true,
  });
  // 状态码不对说明这条线路没有这个清晰度，告诉调度器马上换线，不必按故障退避
  const onError = (type: string, detail: string): void => hooks.onError(`${type}：${detail}`, detail === mpegts.ErrorDetails.NETWORK_STATUS_CODE_INVALID);
  const onEnded = (): void => hooks.onEnded();
  player.on(mpegts.Events.ERROR, onError);
  player.on(mpegts.Events.LOADING_COMPLETE, onEnded);
  player.attachMediaElement(video as HTMLVideoElement);
  player.load();
  return {
    dispose: () => {
      player.off(mpegts.Events.ERROR, onError);
      player.off(mpegts.Events.LOADING_COMPLETE, onEnded);
      try {
        player.pause();
        player.unload();
        player.detachMediaElement();
        player.destroy();
      } catch {
        // 半初始化状态下销毁可能抛错，播放器反正要被丢弃
      }
    },
  };
}

/**
 * 节点对播放列表按 IP 限频：连着要十来次就会被拒，被拒之后还继续请求的话会一直拒下去。
 * 所以全应用的播放列表请求排成一条队列、隔开固定间隔；被拒了也不在加载器里重试，交给调度器退避。
 */
const PLAYLIST_SPACING_MS = 9_000;
/** hls.js 拉到播放列表后会紧接着把同一个地址再请求一遍当作分级清单；留给它复用的那份结果的有效期。 */
const PLAYLIST_MEMO_MS = 2_000;
/** 播放列表至少要有两片，只有一片的线路窗口太短，交给调度器换线。 */
const MIN_SEGMENTS = 2;
/** 从窗口里最早的一片起播，两次请求之间留出的余量最长。 */
const LIVE_SYNC_SEGMENTS = 3;
/** 播放列表出错不重试：被限流时越重试拒得越久，换线还是退避都由调度器决定。 */
const NO_RETRY: LoadPolicy = {
  default: { maxTimeToFirstByteMs: 30_000, maxLoadTimeMs: 30_000, timeoutRetry: null, errorRetry: null },
};

type Fetched = { url: string; data: string | ArrayBuffer; status: number };
type PlaylistMemo = { fetched: Fetched; at: number } | null;
/** 这条线路本身不可用（没有这个流，或者窗口太短）：换线就行，不必当作限流去退避。 */
type Usable = { broken: boolean };

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let playlistQueue: Promise<void> = Promise.resolve();
let lastPlaylistAt = -Infinity;

/** 轮到自己、并且距上一次真正发出的请求满一个间隔才返回；排到了却已被取消的请求不占间隔。 */
function playlistSlot(): Promise<void> {
  const turn = playlistQueue.then(async () => {
    const remaining = PLAYLIST_SPACING_MS - (performance.now() - lastPlaylistAt);
    if (remaining > 0) await wait(remaining);
  });
  playlistQueue = turn.catch(() => {});
  return turn;
}

/** 换一套传输前把媒体元素清回初始状态：上一个播放器留下的时间轴会把播放位置带进新缓冲区的末尾。 */
function resetMedia(video: HTMLVideoElement): void {
  video.pause();
  video.removeAttribute('src');
  video.load();
}

/**
 * hls.js 的加载器：请求全部经主进程发出，地址每次现签。播放列表要排进全应用的队列，
 * 分片不带签名，直接拉。
 */
class PulledLoader implements Loader<LoaderContext> {
  readonly #line: FeedLine;
  readonly #bitrate: number;
  readonly #memo: { current: PlaylistMemo };
  readonly #usable: Usable;
  context: LoaderContext | null = null;
  stats: LoaderStats = new LoadStats();

  constructor(line: FeedLine, bitrate: number, memo: { current: PlaylistMemo }, usable: Usable) {
    this.#line = line;
    this.#bitrate = bitrate;
    this.#memo = memo;
    this.#usable = usable;
  }

  async load(context: LoaderContext, _config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>): Promise<void> {
    this.context = context;
    const stats = (this.stats = new LoadStats());
    stats.loading.start = performance.now();
    try {
      const fetched = await this.#fetch(context);
      stats.loading.first = stats.loading.end = performance.now();
      // 代拉的请求发出去就收不回；结果回来时已经取消的话按取消处理
      if (stats.aborted) return callbacks.onAbort?.(stats, context, null);
      if (fetched.status !== 200) {
        callbacks.onError({ code: fetched.status, text: `HTTP ${fetched.status}` }, context, null, stats);
        return;
      }
      context.url = fetched.url;
      const size = typeof fetched.data === 'string' ? fetched.data.length : fetched.data.byteLength;
      stats.loaded = stats.total = size;
      stats.chunkCount = 1;
      stats.bwEstimate = (size * 8 * 1000) / Math.max(1, stats.loading.end - stats.loading.start);
      callbacks.onSuccess({ url: fetched.url, data: fetched.data }, stats, context, null);
    } catch (error) {
      stats.loading.end = performance.now();
      if (!stats.aborted) callbacks.onError({ code: 0, text: message(error) }, context, null, stats);
    }
  }

  async #fetch(context: LoaderContext): Promise<Fetched> {
    // hls.js 把播放列表拉回来后，紧接着会把同一个地址再请求一遍当作分级清单；刚拿到的那份直接给它
    const memo = this.#memo.current;
    if (context.type === 'level' && memo && memo.fetched.url === context.url && performance.now() - memo.at < PLAYLIST_MEMO_MS) {
      this.#memo.current = null;
      return memo.fetched;
    }
    if (context.type !== 'manifest' && context.type !== 'level') return this.#fragment(context.url);
    // loadSource 拿到的地址就是刚签好的，清单这一趟直接用它
    const fetched = await this.#playlist(context.type === 'manifest' ? context.url : null);
    if (fetched.status === 404) this.#usable.broken = true;
    if (fetched.status === 200) {
      const text = typeof fetched.data === 'string' ? fetched.data : '';
      if ((text.match(/#EXTINF/g) ?? []).length < MIN_SEGMENTS) {
        this.#usable.broken = true;
        throw new Error('这条线路的 HLS 窗口太短');
      }
      if (context.type === 'manifest') this.#memo.current = { fetched, at: performance.now() };
    }
    return fetched;
  }

  /** 排到队再签地址：签名里带着时间戳，不等完就签会白白放旧。 */
  async #playlist(ready: string | null): Promise<Fetched> {
    await playlistSlot();
    if (this.stats.aborted) return { url: '', data: '', status: 0 };
    const url = ready ?? (await bridge.sign(this.#line, this.#bitrate));
    const pulled = await bridge.pull(url, 'text');
    lastPlaylistAt = performance.now();
    return { url, data: pulled.body, status: pulled.status };
  }

  async #fragment(url: string): Promise<Fetched> {
    const pulled = await bridge.pull(url, 'bytes');
    return { url, data: pulled.body, status: pulled.status };
  }

  abort(): void {
    this.stats.aborted = true;
  }

  destroy(): void {
    this.context = null;
  }
}

async function attachHls(video: FeedVideo, line: FeedLine, hooks: FeedHooks, bitrate: number): Promise<FeedHandle> {
  if (!Hls.isSupported()) throw new Error('当前系统不支持 HLS 播放');
  const media = video as HTMLVideoElement;
  resetMedia(media);
  const memo: { current: PlaylistMemo } = { current: null };
  const usable: Usable = { broken: false };
  class ResigningLoader extends PulledLoader {
    constructor(_config: HlsConfig) {
      super(line, bitrate, memo, usable);
    }
  }
  const player = new Hls({
    loader: ResigningLoader,
    liveSyncDurationCount: LIVE_SYNC_SEGMENTS,
    maxBufferLength: 30,
    backBufferLength: 30,
    manifestLoadPolicy: NO_RETRY,
    playlistLoadPolicy: NO_RETRY,
  });
  // 丢过一次播放列表时，中间那几片永远补不回来，画面会停在缺口前；缺口后面有数据就直接跳过去
  const jumpHole = (): void => {
    if (media.paused || media.seeking || media.readyState >= 3) return;
    const ranges = media.buffered;
    for (let index = 0; index < ranges.length; index += 1) {
      if (ranges.start(index) > media.currentTime + 0.5) {
        media.currentTime = ranges.start(index) + 0.1;
        return;
      }
    }
  };
  media.addEventListener('waiting', jumpHole);
  media.addEventListener('stalled', jumpHole);
  media.addEventListener('progress', jumpHole);
  // 非致命错误 hls.js 自己会恢复；致命错误交给调度器换线或退避
  const onError = (_event: string, data: { fatal: boolean; type: string; details: string; error?: Error }): void => {
    console.warn(`[guanlan] hls ${data.fatal ? '致命' : ''}错误 ${data.type}：${data.details}`, data.error?.message ?? '');
    // 线路本身不可用时马上换线；别的错误多半是节点限流，退避之后再试
    if (data.fatal) hooks.onError(`${data.type}：${data.details}`, usable.broken);
  };
  player.on(Hls.Events.ERROR, onError);
  player.loadSource(await bridge.sign(line, bitrate));
  player.attachMedia(media);
  return {
    dispose: () => {
      media.removeEventListener('waiting', jumpHole);
      media.removeEventListener('stalled', jumpHole);
      media.removeEventListener('progress', jumpHole);
      player.off(Hls.Events.ERROR, onError);
      player.destroy();
    },
  };
}

export function createFeedPort(): FeedPort {
  return {
    resolve: bridge.resolveFeed,
    // 探测发不出去说明这条线路的参数本来就过不了校验，建连时也会被拒，直接当作不可用
    available: (line: FeedLine, bitrate: number): Promise<boolean> => bridge.probe(line, bitrate).then((result) => result.ok, () => false),
    attach(video: FeedVideo, line: FeedLine, hooks: FeedHooks, bitrate: number): Promise<FeedHandle> {
      return line.kind === 'flv' ? attachFlv(video, line, hooks, bitrate) : attachHls(video, line, hooks, bitrate);
    },
    hold,
    now: () => performance.now(),
    random: Math.random,
    setTimer: (task, delayMs) => setTimeout(task, delayMs),
    clearTimer: (handle) => clearTimeout(handle as number),
  };
}
