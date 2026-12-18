/**
 * 主进程 ↔ 渲染进程的通信契约。
 * Channel 实例在运行时不携带数据，只用来把每个通道的输入/输出类型挂在通道名上。
 */
export class Channel<Input, Output> {
  private declare readonly shape: { input: Input; output: Output };
}

export const channel = <Input, Output>(): Channel<Input, Output> => new Channel<Input, Output>();

export type ChannelInput<C> = C extends Channel<infer I, unknown> ? I : never;
export type ChannelOutput<C> = C extends Channel<unknown, infer O> ? O : never;

export type Quality = { bitrate: number; label: string };

/** 传输方式：FLV 延迟最低，HLS 用来兜底。 */
export type FeedKind = 'flv' | 'hls';

/**
 * 一条线路的签名材料，不含现成的地址：节点认的签名要配合随机的匿名 uid 和当前时间，
 * 每次建连前由主进程按这份数据现签一个地址（见 main/huya/signing.ts）。
 */
export type FeedLine = {
  kind: FeedKind;
  cdn: string;
  priority: number;
  /** 地址里不带文件名的部分，例如 https://hs.flv.huya.com/src */
  root: string;
  suffix: string;
  stream: string;
  /** 接口的 fm 参数解码后下划线前的片段，签名的种子 */
  seed: string;
  wsTime: string;
  fs: string;
};

export type RoomSummary = {
  roomId: string;
  streamerUid: string;
  nick: string;
  avatar: string;
  title: string;
  category: string;
  live: boolean;
  popularity: number;
  qualities: Quality[];
};

export type FeedPlan = {
  roomId: string;
  live: boolean;
  bitrate: number;
  lines: FeedLine[];
  qualities: Quality[];
  resolvedAt: number;
};

export type ChatPacket = {
  roomId: string;
  streamerUid: string;
  text: string;
  color: string;
  sender: string;
  at: number;
};

export type SignalState = 'connecting' | 'online' | 'waiting';

export type SignalStatus = {
  roomId: string;
  streamerUid: string;
  state: SignalState;
  detail: string;
};

export type AppInfo = {
  name: string;
  version: string;
  platform: string;
  electron: string;
  pinned: boolean;
};

/** 主进程代拉的结果；播放列表是文本，分片是二进制。 */
export type Pulled = { status: number; body: string | ArrayBuffer };

export const requests = {
  'app/info': channel<void, AppInfo>(),
  'room/inspect': channel<{ query: string }, RoomSummary>(),
  'feed/resolve': channel<{ roomId: string; bitrate: number }, FeedPlan>(),
  'feed/sign': channel<{ line: FeedLine; bitrate: number }, string>(),
  'feed/probe': channel<{ line: FeedLine; bitrate: number }, { ok: boolean; status: number }>(),
  'chat/watch': channel<{ roomId: string; streamerUid: string }, void>(),
  'chat/unwatch': channel<{ roomId: string }, void>(),
  'workspace/read': channel<void, string | null>(),
  'workspace/write': channel<{ json: string }, void>(),
  'window/pin': channel<{ pinned: boolean }, { pinned: boolean }>(),
  'window/close-to-tray': channel<{ enabled: boolean }, void>(),
  'shell/open': channel<{ url: string }, void>(),
  'net/pull': channel<{ url: string; mode: 'text' | 'bytes' }, Pulled>(),
} as const;

export const events = {
  'chat/packet': channel<void, ChatPacket>(),
  'signal/state': channel<void, SignalStatus>(),
} as const;

export type RequestName = keyof typeof requests;
export type EventName = keyof typeof events;
