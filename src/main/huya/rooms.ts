import type { FeedKind, FeedLine, FeedPlan, Quality, RoomSummary } from '../../shared/contract.ts';import { FALLBACK_CLIENT_TAG } from './signal.ts';

const ROOM_API = 'https://mp.huya.com/cache.php';
const PAGE_ORIGIN = 'https://www.huya.com';
/** 访问虎牙接口和节点时使用的浏览器 UA。 */
export const STREAM_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 10_000;
const CLIENT_TAG_TTL_MS = 60 * 60 * 1000;

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json | null {
  return typeof value === 'object' && value !== null ? (value as Json) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** 从用户粘贴的内容里取出直播间标识：支持完整地址、裸域名和房间号/昵称。 */
export function parseRoomQuery(raw: string): string | null {
  const input = raw.trim();
  if (!input) return null;
  let candidate = input;
  const isUrl = /^https?:\/\//i.test(input) || /^([\w-]+\.)+[\w-]+(\/|$)/i.test(input);
  if (isUrl) {
    let url: URL;
    try {
      url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    } catch {
      return null;
    }
    if (url.hostname !== 'huya.com' && !url.hostname.endsWith('.huya.com')) return null;
    candidate = decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) ?? '');
  }
  return /^[A-Za-z0-9_-]{1,64}$/.test(candidate) ? candidate : null;
}

function uniqueQualities(qualities: Quality[]): Quality[] {
  const seen = new Set<number>();
  return qualities.filter((quality) => {
    if (seen.has(quality.bitrate)) return false;
    seen.add(quality.bitrate);
    return true;
  });
}

/** 档位列表来自接口里的 JSON 字符串；只保留 H.264 档位，MSE 播 HEVC 不可靠。 */
export function readQualities(raw: unknown): Quality[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      list = [];
    }
  }
  const qualities = asArray(list).flatMap((item): Quality[] => {
    const record = asRecord(item);
    if (!record || count(record.iCodecType) !== 0) return [];
    const bitrate = count(record.iBitRate);
    return [{ bitrate, label: text(record.sDisplayName) || (bitrate === 0 ? '原画' : `${Math.round(bitrate / 1000)}M`) }];
  });
  return uniqueQualities(qualities.length ? qualities : [{ bitrate: 0, label: '原画' }]);
}

export function toRoomSummary(payload: unknown, fallbackRoomId: string): RoomSummary {
  const data = asRecord(asRecord(payload)?.data) ?? {};
  const live = asRecord(data.liveData) ?? {};
  const roomId = text(live.profileRoom) || fallbackRoomId;
  const onAir = text(data.liveStatus).toUpperCase() === 'ON' || text(data.realLiveStatus).toUpperCase() === 'ON';
  return {
    roomId,
    streamerUid: text(live.uid),
    nick: text(live.nick) || `房间 ${roomId}`,
    avatar: text(live.avatar180).replace(/^http:/, 'https:'),
    title: text(live.introduction),
    category: text(live.gameFullName),
    live: onAir,
    popularity: count(live.userCount),
    qualities: readQualities(live.bitRateInfo),
  };
}

/** 从接口给的完整地址里取出签名要用的材料；根地址顺手升到 https。 */
function materials(url: string): Pick<FeedLine, 'root' | 'suffix' | 'stream' | 'seed' | 'wsTime' | 'fs'> | null {
  const cut = url.indexOf('?');
  if (cut < 0) return null;
  const query = new URLSearchParams(url.slice(cut + 1));
  let seed = '';
  try {
    seed = Buffer.from(decodeURIComponent(query.get('fm') ?? ''), 'base64').toString('utf8').split('_')[0] ?? '';
  } catch {
    // fm 被截断或编码损坏时 decodeURIComponent 会抛错，这条线路当作没有签名
  }
  const wsTime = query.get('wsTime') ?? '';
  const path = url.slice(0, cut).replace(/^http:\/\//i, 'https://');
  const slash = path.lastIndexOf('/');
  const dot = path.lastIndexOf('.');
  if (!seed || !wsTime || slash < 0 || dot <= slash) return null;
  return { root: path.slice(0, slash), suffix: path.slice(dot + 1), stream: path.slice(slash + 1, dot), seed, wsTime, fs: query.get('fs') ?? '' };
}

function lineOf(url: string, kind: FeedKind, cdn: string, priority: number): FeedLine | null {
  const parts = materials(url);
  return parts ? { kind, cdn, priority, ...parts } : null;
}

/** HLS 线路的尝试顺序：实测 AL 给三片，HS 只给一片，TX 没有。 */
const HLS_ORDER = ['AL', 'HS'];

/**
 * 先列 FLV 线路（延迟最低），再列 HLS 线路兜底。
 * 新接口把线路和签名参数拆开给，老结构只有拼好的完整地址，两种都认。
 */
export function readFeedLines(payload: unknown): FeedLine[] {
  const stream = asRecord(asRecord(asRecord(payload)?.data)?.stream);
  const keep = (lines: (FeedLine | null)[]): FeedLine[] => lines.filter((line): line is FeedLine => line !== null);
  const bases = asArray(stream?.baseSteamInfoList).map(asRecord);
  const fromBase = (kind: FeedKind): (FeedLine | null)[] =>
    bases.map((base) => {
      const pick = (name: string): string => text(base?.[name]);
      const url = pick(kind === 'flv' ? 'sFlvUrl' : 'sHlsUrl');
      if (!base || !url) return null;
      const suffix = pick(kind === 'flv' ? 'sFlvUrlSuffix' : 'sHlsUrlSuffix');
      const anticode = pick(kind === 'flv' ? 'sFlvAntiCode' : 'sHlsAntiCode');
      const file = suffix ? `${pick('sStreamName')}.${suffix}` : pick('sStreamName');
      return lineOf(`${url}/${file}?${anticode}`, kind, pick('sCdnType'), count(base.iWebPriorityRate));
    });
  const fromList = (kind: FeedKind): (FeedLine | null)[] =>
    asArray(asRecord(stream?.[kind])?.multiLine).map((item) => {
      const record = asRecord(item);
      return lineOf(text(record?.url), kind, text(record?.cdnType), count(record?.webPriorityRate));
    });
  const hlsRank = (line: FeedLine): number => {
    const at = HLS_ORDER.indexOf(line.cdn);
    return at < 0 ? HLS_ORDER.length : at;
  };
  const flv = bases.length ? fromBase('flv') : fromList('flv');
  const hls = bases.length ? fromBase('hls') : fromList('hls');
  return [
    ...keep(flv).sort((a, b) => b.priority - a.priority),
    ...keep(hls).sort((a, b) => hlsRank(a) - hlsRank(b) || b.priority - a.priority),
  ];
}

export interface RoomGateway {
  inspect(query: string): Promise<RoomSummary>;
  feed(roomId: string, bitrate: number): Promise<FeedPlan>;
  clientTag(roomId: string): Promise<string>;
}

export class HuyaRooms implements RoomGateway {
  readonly #fetch: typeof globalThis.fetch;
  #clientTag: { value: string; expiresAt: number } | null = null;

  constructor(fetcher: typeof globalThis.fetch = globalThis.fetch) {
    this.#fetch = fetcher;
  }

  async inspect(query: string): Promise<RoomSummary> {
    const slug = parseRoomQuery(query);
    if (!slug) throw new Error('无法识别的直播间地址');
    const roomId = /^\d+$/.test(slug) ? slug : await this.#resolveAlias(slug);
    const payload = await this.#profile(roomId);
    if (!asRecord(asRecord(payload)?.data)) throw new Error('直播间不存在');
    return toRoomSummary(payload, roomId);
  }

  async feed(roomId: string, bitrate: number): Promise<FeedPlan> {
    const payload = await this.#profile(roomId);
    const summary = toRoomSummary(payload, roomId);
    return {
      roomId: summary.roomId,
      live: summary.live,
      bitrate,
      lines: summary.live ? readFeedLines(payload) : [],
      qualities: summary.qualities,
      resolvedAt: Date.now(),
    };
  }

  /** 信令握手要带官方播放器的版本串；从房间页引用的播放器脚本路径里读，读不到就用内置值。 */
  async clientTag(roomId: string): Promise<string> {
    if (this.#clientTag && this.#clientTag.expiresAt > Date.now()) return this.#clientTag.value;
    const build = await this.#page(roomId).then((html) => html.match(/h5player\/room\/(\d+)\/vplayer\.js/)?.[1]);
    const tag = build ? `webh5&${build}&websocket` : FALLBACK_CLIENT_TAG;
    this.#clientTag = { value: tag, expiresAt: Date.now() + CLIENT_TAG_TTL_MS };
    return tag;
  }

  async #profile(roomId: string): Promise<unknown> {
    const response = await this.#fetch(`${ROOM_API}?m=Live&do=profileRoom&roomid=${encodeURIComponent(roomId)}`, {
      headers: { 'User-Agent': STREAM_USER_AGENT, Accept: 'application/json, text/plain, */*' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`虎牙房间接口返回 ${response.status}`);
    return (await response.json()) as Promise<unknown>;
  }

  async #page(roomId: string): Promise<string> {
    const response = await this.#fetch(`${PAGE_ORIGIN}/${encodeURIComponent(roomId)}`, {
      headers: { 'User-Agent': STREAM_USER_AGENT, Accept: 'text/html' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`虎牙房间页面返回 ${response.status}`);
    return await response.text();
  }

  /** 昵称形式的地址要先换成数字房间号：先试接口本身，不行就从房间页面里取 profileRoom。 */
  async #resolveAlias(alias: string): Promise<string> {
    const direct = await this.#profile(alias)
      .then((payload) => text(asRecord(asRecord(asRecord(payload)?.data)?.liveData)?.profileRoom))
      .catch(() => '');
    if (direct) return direct;
    const fromPage = await this.#page(alias)
      .then((html) => html.match(/"profileRoom"\s*:\s*"?(\d+)/)?.[1])
      .catch(() => undefined);
    if (!fromPage) throw new Error('无法解析该直播间地址，请使用数字房间号');
    return fromPage;
  }
}
