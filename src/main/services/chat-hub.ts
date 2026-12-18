import type { ChatPacket, SignalStatus } from '../../shared/contract.ts';
import type { RoomGateway } from '../huya/rooms.ts';
import { SignalClient, type SignalEvent } from '../huya/signal.ts';

export type ChatHubEvent = { type: 'status'; status: SignalStatus } | { type: 'packet'; packet: ChatPacket };

/**
 * 按主播 uid 维护弹幕信令连接。同一个直播间只建一条连接，
 * 多个格子引用同一房间时共用它；最后一个引用消失才断开。
 */
export class ChatHub {
  readonly #rooms: RoomGateway;
  readonly #emit: (event: ChatHubEvent) => void;
  #entries = new Map<string, { client: SignalClient; roomIds: Set<string> }>();
  #joining = new Map<string, Promise<void>>();

  constructor(rooms: RoomGateway, emit: (event: ChatHubEvent) => void) {
    this.#rooms = rooms;
    this.#emit = emit;
  }

  watch(roomId: string, streamerUid: string): Promise<void> {
    const existing = this.#entries.get(streamerUid);
    if (existing) {
      existing.roomIds.add(roomId);
      return Promise.resolve();
    }
    const joining = this.#joining.get(streamerUid);
    if (joining) {
      return joining.then(() => {
        this.#entries.get(streamerUid)?.roomIds.add(roomId);
      });
    }
    const task = this.#join(roomId, streamerUid).finally(() => this.#joining.delete(streamerUid));
    this.#joining.set(streamerUid, task);
    return task;
  }

  unwatch(roomId: string): void {
    for (const [streamerUid, entry] of this.#entries) {
      if (!entry.roomIds.delete(roomId) || entry.roomIds.size > 0) continue;
      entry.client.stop();
      this.#entries.delete(streamerUid);
    }
  }

  /** 页面重载时调用：旧页面的订阅全部作废，新页面会重新订阅。 */
  reset(): void {
    for (const entry of this.#entries.values()) entry.client.stop();
    this.#entries.clear();
  }

  get connectionCount(): number {
    return this.#entries.size;
  }

  async #join(roomId: string, streamerUid: string): Promise<void> {
    const clientTag = await this.#rooms.clientTag(roomId);
    const roomIds = new Set([roomId]);
    const client = new SignalClient(streamerUid, { clientTag });
    client.subscribe((event) => this.#dispatch(streamerUid, roomIds, event));
    this.#entries.set(streamerUid, { client, roomIds });
    client.start();
  }

  #dispatch(streamerUid: string, roomIds: Set<string>, event: SignalEvent): void {
    for (const roomId of roomIds) {
      if (event.type === 'chat') {
        this.#emit({
          type: 'packet',
          packet: { roomId, streamerUid, text: event.text, color: event.color, sender: event.sender, at: Date.now() },
        });
      } else {
        this.#emit({ type: 'status', status: { roomId, streamerUid, state: event.state, detail: event.detail } });
      }
    }
  }
}
