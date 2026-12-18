import { JceReader } from './jce/reader.ts';
import { JceWriter } from './jce/writer.ts';
import { packWup } from './jce/wup.ts';

export const SIGNAL_ENDPOINT = 'wss://wsapi.huya.com';
/** 官方网页端的来源标识，服务端据此识别客户端类型。 */
const APP_SOURCE = 'HUYA&ZH&2052';
/** 兜底的客户端版本串；正常情况下会从虎牙页面的播放器版本号动态推导。 */
export const FALLBACK_CLIENT_TAG = 'webh5&2612151823&websocket';

const Command = {
  WupRequest: 3,
  WupReply: 4,
  Push: 7,
  Join: 16,
  JoinResult: 17,
  Heartbeat: 20,
  BatchPush: 22,
} as const;

/** 推送消息的类型编号。 */
export const Notice = {
  Chat: 1400,
  Gift: 6501,
  Popularity: 8006,
} as const;

export interface NoticePacket {
  uri: number;
  body: Uint8Array;
  group: string;
}

export interface ChatText {
  text: string;
  color: string;
  sender: string;
}

function commandFrame(command: number, body: Uint8Array): Uint8Array {
  return new JceWriter().int(0, command).bytes(1, body).finish();
}

/**
 * 一个直播间要订阅的两个分组：房间通知走 live:，弹幕和礼物只走 chat:。
 * 少了 chat: 分组握手照样成功，但收不到任何弹幕。
 */
export function groupsOf(streamerUid: string): string[] {
  return [`live:${streamerUid}`, `chat:${streamerUid}`];
}

export function buildConnectUrl(clientTag: string, endpoint = SIGNAL_ENDPOINT): string {
  const profile = new JceWriter()
    .long(0, 0) // lUid，匿名访问
    .string(1, '') // sGuid
    .string(2, clientTag) // sUA
    .string(3, APP_SOURCE) // sAppSrc
    .string(4, '') // sMid
    .string(5, '') // sExp
    .int(6, 0) // iTokenType
    .string(7, '') // sToken
    .string(8, '') // sCookie
    .string(9, '') // sTraceId
    .map(10, 0) // mCustomHeaders
    .finish();
  return `${endpoint}?baseinfo=${encodeURIComponent(Buffer.from(profile).toString('base64'))}`;
}

export function buildLaunchFrame(clientTag: string, requestId = 1): Uint8Array {
  const request = new JceWriter()
    .long(0, 0)
    .string(1, '')
    .string(2, clientTag)
    .string(3, APP_SOURCE)
    .finish();
  return commandFrame(Command.WupRequest, packWup('launch', 'wsLaunch', { tReq: request }, requestId));
}

export function buildJoinFrame(streamerUid: string): Uint8Array {
  const request = new JceWriter().stringList(0, groupsOf(streamerUid)).string(1, '').finish();
  return commandFrame(Command.Join, request);
}

export function buildHeartbeatFrame(): Uint8Array {
  return commandFrame(Command.Heartbeat, new Uint8Array(0));
}

/** 解析命令帧；服务端用来保活的空帧返回 null。 */
export function parseFrame(frame: Uint8Array): { command: number; body: Uint8Array } | null {
  if (frame.byteLength === 0) return null;
  const reader = new JceReader(frame);
  return { command: reader.int(0), body: reader.bytes(1) ?? new Uint8Array(0) };
}

/** 取出一条帧携带的全部通知：单条推送（7）带一个，批量推送（22）带一串。 */
export function readNotices(frame: Uint8Array): NoticePacket[] {
  const parsed = parseFrame(frame);
  if (!parsed) return [];
  const reader = new JceReader(parsed.body);
  if (parsed.command === Command.Push) {
    const uri = reader.long(1, 0);
    const body = reader.bytes(2);
    return body ? [{ uri, body, group: '' }] : [];
  }
  if (parsed.command === Command.BatchPush) {
    const group = reader.string(0, '');
    const size = reader.beginList(1);
    const packets: NoticePacket[] = [];
    for (let index = 0; index < size; index++) {
      reader.struct(0, (item) => {
        const uri = item.long(0, 0);
        const body = item.bytes(1);
        if (body) packets.push({ uri, body, group });
      });
    }
    return packets;
  }
  return [];
}

/** 解析聊天通知（URI 1400）。文本为空的消息（进场提示等）返回 null。 */
export function readChat(body: Uint8Array): ChatText | null {
  const reader = new JceReader(body);
  let sender = '';
  reader.struct(0, (user) => {
    sender = user.string(2, '');
  });
  const text = reader.string(3, '');
  if (!text) return null;
  let tint = 0;
  reader.struct(6, (bullet) => {
    tint = bullet.int(0, 0);
  });
  return { text, color: tint > 0 && tint <= 0xffffff ? `#${tint.toString(16).padStart(6, '0')}` : '#ffffff', sender };
}

/** 订阅结果帧里的状态码，不是该帧返回 undefined。 */
export function readJoinResult(frame: Uint8Array): number | undefined {
  const parsed = parseFrame(frame);
  if (!parsed || parsed.command !== Command.JoinResult) return undefined;
  return new JceReader(parsed.body).int(0, -1);
}

export type SignalState = 'connecting' | 'online' | 'waiting';

export type SignalEvent =
  | { type: 'state'; state: SignalState; attempt: number; detail: string }
  | ({ type: 'chat' } & ChatText);

export interface SocketSink {
  onOpen(): void;
  onFrame(frame: Uint8Array): void;
  onClose(code: number, reason: string): void;
  onError(message: string): void;
}

export type SocketPort = { send(frame: Uint8Array): void; close(): void };
export type SocketFactory = (url: string, sink: SocketSink) => SocketPort;

export const liveSocketFactory: SocketFactory = (url, sink) => {
  const socket = new WebSocket(url);
  socket.binaryType = 'arraybuffer';
  socket.addEventListener('open', () => sink.onOpen());
  socket.addEventListener('message', (event: MessageEvent) => {
    const data: unknown = event.data;
    if (data instanceof ArrayBuffer) sink.onFrame(new Uint8Array(data));
    else if (data instanceof Blob) void data.arrayBuffer().then((buffer: ArrayBuffer) => sink.onFrame(new Uint8Array(buffer)));
  });
  socket.addEventListener('close', (event) => sink.onClose(event.code, event.reason));
  socket.addEventListener('error', () => sink.onError('连接出错'));
  return {
    send: (frame) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(frame.slice().buffer as ArrayBuffer);
    },
    close: () => socket.close(),
  };
};

export interface SignalOptions {
  clientTag?: string;
  createSocket?: SocketFactory;
  now?: () => number;
  setTimer?: (callback: () => void, delayMs: number) => () => void;
  connectTimeoutMs?: number;
  heartbeatMs?: number;
  silenceMs?: number;
  retryDelayMs?: (attempt: number) => number;
}

const defaultTimer: NonNullable<SignalOptions['setTimer']> = (callback, delayMs) => {
  const handle = setTimeout(callback, delayMs);
  return () => clearTimeout(handle);
};

/**
 * 一个直播间的弹幕信令连接：维持 WebSocket、完成握手、按节奏发心跳，并把推送解成聊天事件。
 * 断线后按指数退避无限重连；{@link stop} 之后不再有任何回调。
 */
export class SignalClient {
  readonly streamerUid: string;
  readonly #clientTag: string;
  readonly #createSocket: SocketFactory;
  readonly #now: () => number;
  readonly #setTimer: NonNullable<SignalOptions['setTimer']>;
  readonly #connectTimeoutMs: number;
  readonly #heartbeatMs: number;
  readonly #silenceMs: number;
  readonly #retryDelayMs: (attempt: number) => number;

  #listeners = new Set<(event: SignalEvent) => void>();
  #socket: SocketPort | null = null;
  #cancels = new Set<() => void>();
  #running = false;
  #epoch = 0;
  #attempt = 0;
  #lastFrameAt = 0;
  #state: SignalState = 'connecting';
  #detail = '';

  constructor(streamerUid: string, options: SignalOptions = {}) {
    this.streamerUid = streamerUid;
    this.#clientTag = options.clientTag ?? FALLBACK_CLIENT_TAG;
    this.#createSocket = options.createSocket ?? liveSocketFactory;
    this.#now = options.now ?? Date.now;
    this.#setTimer = options.setTimer ?? defaultTimer;
    this.#connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
    this.#heartbeatMs = options.heartbeatMs ?? 60_000;
    this.#silenceMs = options.silenceMs ?? 120_000;
    this.#retryDelayMs =
      options.retryDelayMs ??
      ((attempt) => Math.min(30_000, 1000 * 2 ** Math.min(attempt - 1, 5)) * (0.8 + Math.random() * 0.4));
  }

  get state(): SignalState {
    return this.#state;
  }

  get attempt(): number {
    return this.#attempt;
  }

  subscribe(listener: (event: SignalEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.#attempt = 0;
    this.#connect();
  }

  stop(): void {
    this.#running = false;
    this.#epoch++;
    this.#cancelTimers();
    this.#closeSocket();
  }

  #emit(event: SignalEvent): void {
    for (const listener of this.#listeners) listener(event);
  }

  #publish(state: SignalState, detail = ''): void {
    this.#state = state;
    this.#detail = detail;
    this.#emit({ type: 'state', state, attempt: this.#attempt, detail });
  }

  #after(delayMs: number, callback: () => void): void {
    const cancel = this.#setTimer(() => {
      this.#cancels.delete(cancel);
      callback();
    }, delayMs);
    this.#cancels.add(cancel);
  }

  #cancelTimers(): void {
    for (const cancel of this.#cancels) cancel();
    this.#cancels.clear();
  }

  #closeSocket(): void {
    const socket = this.#socket;
    this.#socket = null;
    socket?.close();
  }

  /** 旧连接迟到的回调不能影响当前连接。 */
  #isCurrent(epoch: number): boolean {
    return this.#running && epoch === this.#epoch;
  }

  #connect(): void {
    const epoch = ++this.#epoch;
    this.#publish('connecting');
    this.#after(this.#connectTimeoutMs, () => {
      if (this.#isCurrent(epoch) && this.#state === 'connecting') this.#drop('连接超时');
    });
    this.#socket = this.#createSocket(buildConnectUrl(this.#clientTag), {
      onOpen: () => {
        if (!this.#isCurrent(epoch)) return;
        this.#handshake();
      },
      onFrame: (frame) => {
        if (this.#isCurrent(epoch)) this.#receive(frame);
      },
      onClose: (code, reason) => {
        if (this.#isCurrent(epoch)) this.#drop(`连接被关闭 (${code}${reason ? ` ${reason}` : ''})`);
      },
      onError: (message) => {
        if (this.#isCurrent(epoch)) this.#drop(message);
      },
    });
  }

  #handshake(): void {
    this.#lastFrameAt = this.#now();
    this.#socket?.send(buildLaunchFrame(this.#clientTag, this.#attempt + 1));
    this.#socket?.send(buildJoinFrame(this.streamerUid));
    this.#publish('online');
    this.#beat();
    this.#watch();
  }

  #beat(): void {
    this.#after(this.#heartbeatMs, () => {
      this.#socket?.send(buildHeartbeatFrame());
      this.#beat();
    });
  }

  #watch(): void {
    this.#after(this.#silenceMs / 2, () => {
      if (this.#now() - this.#lastFrameAt >= this.#silenceMs) {
        this.#drop(`${Math.round(this.#silenceMs / 1000)} 秒未收到任何数据`);
        return;
      }
      this.#watch();
    });
  }

  #receive(frame: Uint8Array): void {
    this.#lastFrameAt = this.#now();
    for (const notice of readNotices(frame)) {
      if (notice.uri !== Notice.Chat) continue;
      const chat = readChat(notice.body);
      if (chat) this.#emit({ type: 'chat', ...chat });
    }
    const joinResult = readJoinResult(frame);
    if (joinResult !== undefined && joinResult !== 0) {
      this.#emit({ type: 'state', state: 'online', attempt: this.#attempt, detail: `订阅分组被拒绝 (code ${joinResult})` });
    }
  }

  #drop(detail: string): void {
    if (!this.#running) return;
    this.#epoch++;
    this.#cancelTimers();
    this.#closeSocket();
    this.#attempt++;
    this.#publish('waiting', detail);
    this.#after(this.#retryDelayMs(this.#attempt), () => this.#connect());
  }

  /** 测试与诊断用：最近一次状态说明。 */
  get detail(): string {
    return this.#detail;
  }
}
