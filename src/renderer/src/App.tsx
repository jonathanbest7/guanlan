import { useEffect } from 'react';
import { bridge, message } from './lib/bridge.ts';
import { DoubleTap } from './lib/double-tap.ts';
import { useDeck, type DeckState, type RoomEntry } from './state/deck.ts';
import { RoomDock } from './components/RoomDock.tsx';
import { StageGrid } from './components/StageGrid.tsx';
import { Toolbar } from './components/Toolbar.tsx';

/** 两次按键隔多久以内算连按。 */
const DOUBLE_TAP_MS = 300;

export function App() {
  const ready = useDeck((state) => state.ready);
  const failure = useDeck((state) => state.failure);
  useHotkeys();

  if (failure) return <Notice title="启动失败" detail={failure} />;
  if (!ready) return <Notice title="观澜" detail="正在读取工作区…" />;
  return (
    <div className="flex h-full">
      <RoomDock />
      <div className="flex min-w-0 flex-1 flex-col">
        <Toolbar />
        <StageGrid />
      </div>
    </div>
  );
}

function Notice({ title, detail }: { title: string; detail: string }) {
  return (
    <main className="flex h-full flex-col items-center justify-center gap-2 bg-ink-950 p-8 text-center">
      <h1 className="text-lg font-semibold">
        观<span className="text-brand">澜</span>
      </h1>
      <p className="max-w-md text-sm leading-6 text-ink-400">{title}</p>
      <p className="max-w-md break-all text-xs leading-5 text-rose-400">{detail}</p>
    </main>
  );
}

function useHotkeys(): void {
  useEffect(() => {
    const deck = (): DeckState => useDeck.getState();
    const roomAt = (key: string): RoomEntry | undefined => deck().rooms[Number(key) - 1];
    const taps = new DoubleTap(DOUBLE_TAP_MS, {
      setTimer: (task, delayMs) => window.setTimeout(task, delayMs),
      clearTimer: (handle) => window.clearTimeout(handle as number),
    });
    const onKey = (event: KeyboardEvent): void => {
      if (event.repeat) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (/^[1-9]$/.test(event.key)) {
        const key = event.key;
        taps.tap(
          key,
          () => {
            const room = roomAt(key);
            if (room) deck().setAudible(room.roomId, !room.audible);
          },
          () => {
            const room = roomAt(key);
            if (room) deck().toggleFocus(room.roomId);
          },
        );
        return;
      }
      switch (event.key.toLowerCase()) {
        case 'escape':
          taps.cancel();
          deck().clearFocus();
          break;
        case 'm':
          deck().muteAll();
          break;
        case 'd':
          deck().setBarrage({ enabled: !deck().barrage.enabled });
          break;
        case 'p':
          bridge
            .pin(!deck().pinned)
            .then(({ pinned }) => deck().setPinned(pinned))
            .catch((error) => console.error('[guanlan]', message(error)));
          break;
        case 's':
          deck().toggleSidebar();
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      taps.cancel();
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}
