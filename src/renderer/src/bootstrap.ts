import { bridge, message, onChat, onSignal } from './lib/bridge.ts';
import { routeChat } from './lib/chat-router.ts';
import { emptyWorkspace, sanitizeWorkspace } from './lib/workspace.ts';
import { snapshot, useDeck } from './state/deck.ts';

const SUMMARY_REFRESH_MS = 60_000;
const SAVE_DELAY_MS = 400;
const STAGGER_MS = 800;

const report = (error: unknown): void => console.error('[guanlan]', error);

/** 轮流刷新房间信息（人气、开播状态），彼此错开，避免同时打到接口。 */
async function refreshSummaries(): Promise<void> {
  const { rooms, patchSummary } = useDeck.getState();
  for (const [index, room] of rooms.entries()) {
    await new Promise<void>((resolve) => setTimeout(resolve, index * STAGGER_MS));
    if (!useDeck.getState().rooms.some((item) => item.roomId === room.roomId)) continue;
    try {
      patchSummary(room.roomId, await bridge.inspect(room.roomId));
    } catch (error) {
      console.warn(`[guanlan] 房间 ${room.roomId} 信息刷新失败：${message(error)}`);
    }
  }
}

export async function bootstrap(): Promise<void> {
  onChat(routeChat);
  onSignal(({ roomId, state, detail }) => useDeck.getState().patchSignal(roomId, state, detail));

  let lastSaved = '';
  let lastTray = '';
  let saveTimer: number | undefined;
  useDeck.subscribe((state) => {
    if (!state.ready) return;
    const json = JSON.stringify(snapshot(state));
    if (json !== lastSaved) {
      lastSaved = json;
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => bridge.writeWorkspace(json).catch(report), SAVE_DELAY_MS);
    }
    const tray = String(state.closeToTray);
    if (tray !== lastTray) {
      lastTray = tray;
      bridge.closeToTray(state.closeToTray).catch(report);
    }
  });

  try {
    const info = await bridge.info();
    const json = await bridge.readWorkspace();
    let saved = emptyWorkspace();
    if (json) {
      try {
        saved = sanitizeWorkspace(JSON.parse(json));
      } catch {
        saved = emptyWorkspace();
      }
    }
    const deck = useDeck.getState();
    deck.setApp(info);
    deck.setPinned(info.pinned);
    deck.hydrate(saved);
  } catch (error) {
    useDeck.getState().fail(message(error));
    return;
  }

  await refreshSummaries();
  window.setInterval(() => void refreshSummaries(), SUMMARY_REFRESH_MS);
}
