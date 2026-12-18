import { Plus } from 'lucide-react';
import { focusRoomInput } from '../lib/focus.ts';
import { cellsOf } from '../lib/workspace.ts';
import { useDeck } from '../state/deck.ts';
import { StagePane } from './StagePane.tsx';

export function StageGrid() {
  const rooms = useDeck((state) => state.rooms);
  const layout = useDeck((state) => state.layout);
  const focus = useDeck((state) => state.focus);
  const cells = cellsOf(layout);
  const visible = rooms.slice(0, cells);
  // 放大的房间脱离宫格、铺满整个画面，其余房间顺位补上它空出的格子（都被盖在下面）；
  // 它本来不在画面里时也得挂进来，所以放在列表末尾
  const zoomed = focus ? rooms.find((room) => room.roomId === focus) : undefined;
  const shown = zoomed && !visible.includes(zoomed) ? [...visible, zoomed] : visible;

  if (rooms.length === 0) return <EmptyStage />;

  return (
    <main
      className="relative grid min-h-0 flex-1 gap-0.5 bg-ink-950 p-0.5"
      style={{
        gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${layout.rows}, minmax(0, 1fr))`,
      }}
    >
      {shown.map((room) => (
        <StagePane key={room.roomId} room={room} maximized={room === zoomed} />
      ))}
      {!zoomed &&
        Array.from({ length: cells - visible.length }, (_, index) => (
          <button
            key={`empty-${index}`}
            type="button"
            onClick={focusRoomInput}
            aria-label="添加房间"
            className="flex items-center justify-center border border-dashed border-ink-700 text-ink-400 transition-colors hover:border-brand/60 hover:text-brand"
          >
            <Plus size={22} />
          </button>
        ))}
      {!zoomed && rooms.length > cells && (
        <span className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-ink-900/90 px-3 py-1 text-xs text-amber-400">
          还有 {rooms.length - cells} 个房间不在画面中，换个更大的布局
        </span>
      )}
    </main>
  );
}

function EmptyStage() {
  const hasSidebar = useDeck((state) => state.sidebarOpen);
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 bg-ink-950 p-8 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-brand text-ink-950">
        <Plus size={30} strokeWidth={2.5} />
      </span>
      <h1 className="text-lg font-semibold">添加虎牙直播间</h1>
      <p className="max-w-sm text-sm leading-6 text-ink-400">
        粘贴直播间地址或房间号，可以同时挂多个房间；每个房间的画面、弹幕、声音都各自独立。
      </p>
      <button
        type="button"
        onClick={focusRoomInput}
        className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-ink-950 transition-opacity hover:opacity-90"
      >
        {hasSidebar ? '去粘贴地址' : '展开房间面板'}
      </button>
    </main>
  );
}
