import { useDeck } from '../state/deck.ts';

/** 把焦点交给房间面板的输入框；面板收起时先展开。 */
export function focusRoomInput(): void {
  const deck = useDeck.getState();
  if (!deck.sidebarOpen) deck.toggleSidebar();
  requestAnimationFrame(() => document.getElementById('room-input')?.focus());
}
