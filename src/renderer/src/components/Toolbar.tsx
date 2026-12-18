import { MessagesSquare, PanelLeft, Pin, PinOff, Settings, Volume1, Volume2, VolumeX } from 'lucide-react';
import { bridge, message } from '../lib/bridge.ts';
import { cls } from '../lib/format.ts';
import { LAYOUTS, type StageLayout } from '../lib/workspace.ts';
import { useDeck } from '../state/deck.ts';
import { IconButton } from './IconButton.tsx';
import { LayoutGlyph } from './LayoutGlyph.tsx';
import { SettingsPanel } from './SettingsPanel.tsx';

export function Toolbar() {
  const platform = useDeck((state) => state.app?.platform);
  const rooms = useDeck((state) => state.rooms);
  const layout = useDeck((state) => state.layout);
  const volume = useDeck((state) => state.volume);
  const barrage = useDeck((state) => state.barrage);
  const pinned = useDeck((state) => state.pinned);
  const sidebarOpen = useDeck((state) => state.sidebarOpen);
  const settingsOpen = useDeck((state) => state.settingsOpen);
  const { setLayout, setVolume, audibleAll, muteAll, setBarrage, toggleSidebar, toggleSettings, setPinned } = useDeck.getState();
  const anyAudible = rooms.some((room) => room.audible);
  const allAudible = rooms.length > 0 && rooms.every((room) => room.audible);

  const togglePin = (): void => {
    bridge
      .pin(!pinned)
      .then(({ pinned: next }) => setPinned(next))
      .catch((error) => console.error('[guanlan]', message(error)));
  };

  return (
    <header
      className={cls(
        'drag relative flex h-11 shrink-0 items-center gap-1 border-b border-ink-700 bg-ink-900 px-2',
        platform === 'darwin' && !sidebarOpen && 'pl-[84px]',
        // Windows 的最小化/最大化/关闭叠在顶栏右端，给这三个系统按钮留出位置
        platform === 'win32' && 'pr-[140px]',
      )}
    >
      <div className="no-drag flex items-center gap-0.5 rounded-lg bg-ink-800 p-0.5">
        {LAYOUTS.map((preset) => (
          <button
            key={`${preset.columns}x${preset.rows}`}
            type="button"
            title={`${preset.columns} × ${preset.rows}`}
            aria-label={`布局 ${preset.columns} × ${preset.rows}`}
            onClick={() => setLayout(preset)}
            className={cls(
              'rounded-md px-1.5 py-1.5 transition-colors',
              same(preset, layout) ? 'bg-ink-600 text-white' : 'text-ink-400 hover:text-white',
            )}
          >
            <LayoutGlyph layout={preset} />
          </button>
        ))}
      </div>
      <span className="px-1 text-xs text-ink-400">{rooms.length} 个房间</span>

      <div className="flex-1" />

      <div className="no-drag flex items-center gap-1 pr-1">
        {volume === 0 ? <VolumeX size={15} className="text-ink-400" /> : volume < 0.5 ? <Volume1 size={15} className="text-ink-400" /> : <Volume2 size={15} className="text-ink-400" />}
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          aria-label="总音量"
          title="总音量"
          onChange={(event) => setVolume(Number(event.target.value))}
          className="w-20 accent-brand"
        />
      </div>
      <IconButton label="全部开声" disabled={allAudible} onClick={audibleAll}>
        <Volume2 size={16} />
      </IconButton>
      <IconButton label="全部静音 (M)" disabled={!anyAudible} onClick={muteAll}>
        <VolumeX size={16} />
      </IconButton>
      <IconButton label="弹幕开关 (D)" active={barrage.enabled} onClick={() => setBarrage({ enabled: !barrage.enabled })}>
        <MessagesSquare size={16} />
      </IconButton>
      <IconButton label={pinned ? '取消置顶 (P)' : '窗口置顶 (P)'} active={pinned} onClick={togglePin}>
        {pinned ? <PinOff size={16} /> : <Pin size={16} />}
      </IconButton>
      <IconButton label="设置" active={settingsOpen} onClick={toggleSettings}>
        <Settings size={16} />
      </IconButton>
      <IconButton label={sidebarOpen ? '收起房间面板 (S)' : '展开房间面板 (S)'} onClick={toggleSidebar}>
        <PanelLeft size={16} />
      </IconButton>
      {settingsOpen && <SettingsPanel />}
    </header>
  );
}

const same = (a: StageLayout, b: StageLayout): boolean => a.columns === b.columns && a.rows === b.rows;
