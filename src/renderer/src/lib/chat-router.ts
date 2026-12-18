import type { ChatPacket } from '../../../shared/contract.ts';

type Listener = (packet: ChatPacket) => void;

const listeners = new Map<string, Set<Listener>>();

export function tapChat(roomId: string, listener: Listener): () => void {
  const group = listeners.get(roomId) ?? new Set<Listener>();
  group.add(listener);
  listeners.set(roomId, group);
  return () => {
    group.delete(listener);
    if (group.size === 0) listeners.delete(roomId);
  };
}

export function routeChat(packet: ChatPacket): void {
  for (const listener of listeners.get(packet.roomId) ?? []) listener(packet);
}
