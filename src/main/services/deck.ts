import { app, shell } from 'electron';
import type { FeedLine } from '../../shared/contract.ts';
import type { JsonFile } from '../platform/storage.ts';
import { postEvent, serveRequests } from '../platform/ipc.ts';
import type { DeckWindow } from '../platform/window.ts';
import { HuyaRooms, STREAM_USER_AGENT } from '../huya/rooms.ts';
import { signLine } from '../huya/signing.ts';
import { ChatHub, type ChatHubEvent } from './chat-hub.ts';

const WORKSPACE_LIMIT = 2 * 1024 * 1024;
const ROOM_PAGE = /^https:\/\/www\.huya\.com\/[A-Za-z0-9_-]{1,64}$/;
// 只代拉虎牙节点：自有域名，以及线路跳转后落在上面的 http 边缘 IP
const PULLABLE = /^https?:\/\/(?:(?:[\w-]+\.)+huya\.com|\d{1,3}(?:\.\d{1,3}){3})\/\S+$/;
const PULL_TIMEOUT_MS = 15_000;
const PROBE_TIMEOUT_MS = 4_000;

/** 渲染进程传来的标识只能是纯数字，杜绝把任意字符串拼进虎牙接口地址。 */
function digits(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^\d{1,24}$/.test(value)) throw new Error(`${label}格式不正确`);
  return value;
}

function flag(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${label}参数无效`);
  return value;
}

/** 线路材料由渲染进程送回来，只认形状完整、根地址在虎牙域名下的。 */
function checkedLine(value: unknown): FeedLine {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const text = (key: string): string => {
    const field = record[key];
    if (typeof field !== 'string') throw new Error('线路参数无效');
    return field;
  };
  if ((record.kind !== 'flv' && record.kind !== 'hls') || !/^https:\/\/([\w-]+\.)+huya\.com\//.test(text('root'))) {
    throw new Error('线路参数无效');
  }
  return {
    kind: record.kind,
    priority: 0,
    cdn: text('cdn'),
    root: text('root'),
    suffix: text('suffix'),
    stream: text('stream'),
    seed: text('seed'),
    wsTime: text('wsTime'),
    fs: text('fs'),
  };
}

function rate(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new Error('清晰度参数无效');
  return value;
}

/** 字段含义由渲染进程负责；这里只保证落盘的是大小合理的 JSON 对象。 */
function parseWorkspace(json: unknown): Record<string, unknown> {
  let data: unknown = null;
  if (typeof json === 'string' && json.length <= WORKSPACE_LIMIT) {
    try {
      data = JSON.parse(json);
    } catch {
      data = null;
    }
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error('工作区数据无效');
  return data as Record<string, unknown>;
}

export function startDeck(options: { deck: DeckWindow; workspace: JsonFile<Record<string, unknown>> }): ChatHub {
  const rooms = new HuyaRooms();
  const contents = options.deck.window.webContents;
  const hub = new ChatHub(rooms, (event: ChatHubEvent) => {
    if (event.type === 'packet') postEvent(contents, 'chat/packet', event.packet);
    else postEvent(contents, 'signal/state', event.status);
  });

  serveRequests(contents, {
    'app/info': () => ({
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform,
      electron: process.versions.electron ?? '',
      pinned: options.deck.isPinned(),
    }),
    'room/inspect': ({ query }) => rooms.inspect(query),
    'feed/resolve': ({ roomId, bitrate }) => rooms.feed(digits(roomId, '房间号'), rate(bitrate)),
    'feed/sign': ({ line, bitrate }) => signLine(checkedLine(line), rate(bitrate)),
    'feed/probe': async ({ line, bitrate }) => {
      const url = signLine(checkedLine(line), rate(bitrate));
      // 线路上没有这个清晰度时，有的节点不马上回 404，而是拖十秒才回；正常的几百毫秒就有结果，
      // 所以超时的一律当作没有，免得格子黑着屏干等。HEAD 只问有没有，不把流打开再掐断
      try {
        const response = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': STREAM_USER_AGENT }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
        await response.body?.cancel().catch(() => {});
        return { ok: response.ok, status: response.status };
      } catch {
        return { ok: false, status: 0 };
      }
    },
    'chat/watch': ({ roomId, streamerUid }) => hub.watch(digits(roomId, '房间号'), digits(streamerUid, '主播标识')),
    'chat/unwatch': ({ roomId }) => {
      hub.unwatch(digits(roomId, '房间号'));
    },
    'workspace/read': () => {
      const data = options.workspace.read();
      return data ? JSON.stringify(data) : null;
    },
    'workspace/write': ({ json }) => {
      options.workspace.write(parseWorkspace(json));
    },
    'window/pin': ({ pinned }) => {
      options.deck.setPinned(flag(pinned, '置顶'));
      return { pinned: options.deck.isPinned() };
    },
    'window/close-to-tray': ({ enabled }) => {
      options.deck.setCloseToTray(flag(enabled, '关闭到托盘'));
    },
    'net/pull': async ({ url, mode }) => {
      if (typeof url !== 'string' || !PULLABLE.test(url)) throw new Error('不允许拉取该地址');
      if (mode !== 'text' && mode !== 'bytes') throw new Error('拉取方式无效');
      // 用 Node 自己的 fetch：每次新建连接。Chromium 会把同一证书下的节点复用成一条连接，
      // 而节点在一条连接上回过 403 之后，这条连接上的 HLS 请求会一直被拒。
      const response = await fetch(url, { headers: { 'User-Agent': STREAM_USER_AGENT }, signal: AbortSignal.timeout(PULL_TIMEOUT_MS) });
      // 失败响应不带正文，交给调用方按状态码处理
      if (!response.ok) {
        await response.body?.cancel();
        return { status: response.status, body: '' };
      }
      return { status: response.status, body: mode === 'bytes' ? await response.arrayBuffer() : await response.text() };
    },
    'shell/open': ({ url }) => {
      if (typeof url !== 'string' || !ROOM_PAGE.test(url)) throw new Error('只允许打开虎牙直播间页面');
      void shell.openExternal(url);
    },
  });
  return hub;
}
