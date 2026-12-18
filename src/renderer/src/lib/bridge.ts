import type { ChatPacket, FeedLine, SignalStatus } from '../../../shared/contract.ts';
import type { ChannelOutput, requests, RequestName } from '../../../shared/contract.ts';

type DeckBridge = {
  invoke: (name: string, payload?: unknown) => Promise<unknown>;
  subscribe: (name: string, listener: (payload: unknown) => void) => () => void;
};

declare global {
  interface Window {
    guanlan: DeckBridge;
  }
}

async function invoke<Name extends RequestName>(
  name: Name,
  payload?: unknown,
): Promise<ChannelOutput<(typeof requests)[Name]>> {
  // preload 只校验通道名，返回值的类型由主进程的实现保证
  return (await window.guanlan.invoke(name, payload)) as ChannelOutput<(typeof requests)[Name]>;
}

export const bridge = {
  info: () => invoke('app/info'),
  inspect: (query: string) => invoke('room/inspect', { query }),
  resolveFeed: (roomId: string, bitrate: number) => invoke('feed/resolve', { roomId, bitrate }),
  sign: (line: FeedLine, bitrate: number) => invoke('feed/sign', { line, bitrate }),
  probe: (line: FeedLine, bitrate: number) => invoke('feed/probe', { line, bitrate }),
  watch: (roomId: string, streamerUid: string) => invoke('chat/watch', { roomId, streamerUid }),
  unwatch: (roomId: string) => invoke('chat/unwatch', { roomId }),
  readWorkspace: () => invoke('workspace/read'),
  writeWorkspace: (json: string) => invoke('workspace/write', { json }),
  pin: (pinned: boolean) => invoke('window/pin', { pinned }),
  closeToTray: (enabled: boolean) => invoke('window/close-to-tray', { enabled }),
  openRoom: (roomId: string) => invoke('shell/open', { url: `https://www.huya.com/${roomId}` }),
  pull: (url: string, mode: 'text' | 'bytes') => invoke('net/pull', { url, mode }),
};

export function onChat(listener: (packet: ChatPacket) => void): () => void {
  return window.guanlan.subscribe('chat/packet', (payload) => listener(payload as ChatPacket));
}

export function onSignal(listener: (status: SignalStatus) => void): () => void {
  return window.guanlan.subscribe('signal/state', (payload) => listener(payload as SignalStatus));
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
