import { useRef, useState, type FormEvent } from 'react';
import { Plus, Volume2, X } from 'lucide-react';
import { bridge, message } from '../lib/bridge.ts';
import { cls, formatCount } from '../lib/format.ts';
import { cellsOf, type Favorite } from '../lib/workspace.ts';
import { useDeck } from '../state/deck.ts';
import { IconButton } from './IconButton.tsx';

const SIGNAL_TINT = { online: 'bg-emerald-400', connecting: 'bg-amber-400', waiting: 'bg-rose-400' } as const;

type OpenRoom = (query: string) => Promise<boolean>;

export function RoomDock() {
  const open = useDeck((state) => state.sidebarOpen);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open) return null;

  /** 先查一次资料再进画面：常用里只留了显示用的字段，清晰度档位和弹幕连接要靠完整资料。 */
  const openRoom: OpenRoom = async (query) => {
    if (busy) return false;
    setBusy(true);
    setNotice('');
    try {
      useDeck.getState().addRoom(await bridge.inspect(query));
      return true;
    } catch (problem) {
      setNotice(message(problem));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-ink-700 bg-ink-900">
      <DockHeader />
      <AddRoomForm onOpen={openRoom} busy={busy} notice={notice} />
      <RoomList onOpen={openRoom} busy={busy} />
      <footer className="border-t border-ink-700 px-4 py-3 text-xs leading-5 text-ink-400">
        1–9 切换对应房间声音 · 连按两次放大 · Esc 还原 · M 全部静音 · D 弹幕 · P 置顶 · S 收起面板
      </footer>
    </aside>
  );
}

function DockHeader() {
  const mac = useDeck((state) => state.app?.platform === 'darwin');
  return (
    <div className={cls('drag flex h-11 shrink-0 items-center border-b border-ink-700 px-4', mac && 'pl-[84px]')}>
      <span className="text-base font-semibold tracking-[0.3em]">
        观<span className="text-brand">澜</span>
      </span>
    </div>
  );
}

function AddRoomForm({ onOpen, busy, notice }: { onOpen: OpenRoom; busy: boolean; notice: string }) {
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const query = draft.trim();
    if (!query || busy) return;
    if (await onOpen(query)) {
      setDraft('');
      // 焦点留在输入框里数字键就打成了字，快捷键也就失效了
      input.current?.blur();
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="border-b border-ink-700 p-3">
      <div className="flex gap-2">
        <input
          ref={input}
          id="room-input"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="粘贴虎牙直播间地址或房间号"
          spellCheck={false}
          autoComplete="off"
          className="min-w-0 flex-1 rounded-lg border border-ink-600 bg-ink-800 px-3 py-1.5 text-sm text-ink-50 placeholder:text-ink-400 outline-none focus:border-brand"
        />
        <button
          type="submit"
          disabled={busy || !draft.trim()}
          aria-label="添加房间"
          className="rounded-lg bg-brand px-2.5 text-ink-950 transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          <Plus size={16} strokeWidth={2.5} />
        </button>
      </div>
      {notice && <p className="mt-2 text-xs text-rose-400">{notice}</p>}
    </form>
  );
}

function RoomList({ onOpen, busy }: { onOpen: OpenRoom; busy: boolean }) {
  const rooms = useDeck((state) => state.rooms);
  const favorites = useDeck((state) => state.favorites);
  const cells = useDeck((state) => cellsOf(state.layout));
  const { removeRoom, reorder, forget } = useDeck.getState();
  // 画面里的房间列在上面，常用里只列不在画面里的
  const onStage = new Set(rooms.map((room) => room.roomId));
  const saved = favorites.filter((item) => !onStage.has(item.roomId));

  if (rooms.length === 0 && saved.length === 0) {
    return <p className="px-4 py-8 text-center text-xs leading-5 text-ink-400">还没有房间。在上面粘贴直播间地址，回车即可加入。</p>;
  }

  /** 已经在画面里的房间点一下只做提示；被挤出画面的则换到最后一个可见格。 */
  const reveal = (index: number): void => {
    if (index >= cells) reorder(index, cells - 1);
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      {rooms.length > 0 && (
        <ul>
          {rooms.map((room, index) => {
            const { summary, feed } = room;
            const offstage = index >= cells;
            return (
              <li key={room.roomId} className="group flex items-center rounded-lg transition-colors hover:bg-ink-800">
                <button type="button" onClick={() => reveal(index)} className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2 text-left" title={summary ? `${summary.nick} · ${summary.title}` : room.roomId}>
                  <span className="relative shrink-0">
                    {summary?.avatar ? (
                      <img src={summary.avatar} alt="" className="h-10 w-10 rounded-full object-cover" draggable={false} />
                    ) : (
                      <span className="block h-10 w-10 rounded-full bg-ink-600" />
                    )}
                    <span className={cls('absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-ink-900', summary?.live ? 'bg-emerald-400' : 'bg-ink-600')} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {summary?.nick ?? `房间 ${room.roomId}`}
                      {summary && summary.live && <span className="ml-1.5 text-xs font-normal text-ink-400">{formatCount(summary.popularity)}</span>}
                    </span>
                    <span className={cls('block truncate text-xs', offstage ? 'text-amber-400' : 'text-ink-400')}>
                      {offstage ? '不在画面中，点击换上来' : feed.phase === 'playing' ? summary?.category || summary?.title : feed.note}
                    </span>
                  </span>
                  {room.audible && <Volume2 size={14} className="shrink-0 text-brand" />}
                  <span className={cls('h-2 w-2 shrink-0 rounded-full', SIGNAL_TINT[room.signal])} title={`弹幕连接：${room.signalDetail}`} />
                </button>
                <IconButton label="移除房间" onClick={() => removeRoom(room.roomId)} className="mr-1 opacity-0 group-hover:opacity-100">
                  <X size={14} />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}
      {saved.length > 0 && (
        <>
          <h2 className="px-2 pb-1 pt-3 text-xs font-semibold tracking-wider text-ink-400">常用直播间</h2>
          <ul>
            {saved.map((item) => (
              <FavoriteRow key={item.roomId} item={item} busy={busy} onOpen={onOpen} onForget={() => forget(item.roomId)} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function FavoriteRow({ item, busy, onOpen, onForget }: { item: Favorite; busy: boolean; onOpen: OpenRoom; onForget: () => void }) {
  const name = item.nick || `房间 ${item.roomId}`;
  return (
    <li className="group flex items-center rounded-lg transition-colors hover:bg-ink-800">
      <button
        type="button"
        disabled={busy}
        onClick={() => void onOpen(item.roomId)}
        title={item.title ? `${name} · ${item.title}` : name}
        className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2 text-left disabled:opacity-60"
      >
        {item.avatar ? (
          <img src={item.avatar} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" draggable={false} />
        ) : (
          <span className="block h-8 w-8 shrink-0 rounded-full bg-ink-600" />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{name}</span>
          <span className="block truncate text-xs text-ink-400">{item.category || item.title || '点击加入画面'}</span>
        </span>
      </button>
      <IconButton label="从常用里移除" onClick={onForget} className="mr-1 opacity-0 group-hover:opacity-100">
        <X size={14} />
      </IconButton>
    </li>
  );
}
