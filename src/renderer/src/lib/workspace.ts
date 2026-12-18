import type { RoomSummary } from '../../../shared/contract.ts';

export type BarrageSettings = { enabled: boolean; opacity: number; speed: number; fontSize: number; gap: number };
export type RoomSeat = { roomId: string; bitrate: number };
export type StageLayout = { columns: number; rows: number };
/** 常用直播间里留下的一份资料，够在侧栏里显示；加回画面时会重新查一次完整的。 */
export type Favorite = { roomId: string; nick: string; title: string; category: string; avatar: string };

export type Workspace = {
  version: 2;
  rooms: RoomSeat[];
  layout: StageLayout;
  audible: string[];
  volume: number;
  singleSource: boolean;
  closeToTray: boolean;
  barrage: BarrageSettings;
  favorites: Favorite[];
};

export const LAYOUTS: readonly StageLayout[] = [
  { columns: 1, rows: 1 },
  { columns: 2, rows: 1 },
  { columns: 2, rows: 2 },
  { columns: 3, rows: 2 },
  { columns: 3, rows: 3 },
];

const WIDEST: StageLayout = { columns: 3, rows: 3 };
const MAX_ROOMS = 9;
const MAX_FAVORITES = 60;

export const BARRAGE_LIMITS = {
  opacity: [0.2, 1],
  speed: [60, 260],
  fontSize: [14, 36],
  gap: [0, 24],
} as const;

const DEFAULT_BARRAGE: BarrageSettings = { enabled: true, opacity: 0.9, speed: 150, fontSize: 22, gap: 8 };

export function cellsOf(layout: StageLayout): number {
  return layout.columns * layout.rows;
}

/** 能装下 count 个房间的最小预设。 */
export function layoutFor(count: number): StageLayout {
  return LAYOUTS.find((layout) => cellsOf(layout) >= count) ?? WIDEST;
}

export function emptyWorkspace(): Workspace {
  return {
    version: 2,
    rooms: [],
    layout: layoutFor(1),
    audible: [],
    volume: 0.8,
    singleSource: false,
    closeToTray: false,
    barrage: { ...DEFAULT_BARRAGE },
    favorites: [],
  };
}

/**
 * 把一个房间记进常用列表。move 为假时只更新已有条目的资料、不挪位置，
 * 用在定时刷新上，免得每次刷新都把画面里的房间轮着提到最前。
 */
export function rememberFavorite(list: Favorite[], summary: RoomSummary, move = true): Favorite[] {
  const favorite: Favorite = {
    roomId: summary.roomId,
    nick: summary.nick,
    title: summary.title,
    category: summary.category,
    avatar: summary.avatar,
  };
  if (!move && list.some((item) => item.roomId === favorite.roomId)) {
    return list.map((item) => (item.roomId === favorite.roomId ? favorite : item));
  }
  return [favorite, ...list.filter((item) => item.roomId !== favorite.roomId)].slice(0, MAX_FAVORITES);
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function numberIn(value: unknown, [min, max]: readonly [number, number], fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, 200) : '';
}

export function clampBarrage(value: Partial<BarrageSettings>): BarrageSettings {
  return {
    enabled: flag(value.enabled, DEFAULT_BARRAGE.enabled),
    opacity: numberIn(value.opacity, BARRAGE_LIMITS.opacity, DEFAULT_BARRAGE.opacity),
    speed: numberIn(value.speed, BARRAGE_LIMITS.speed, DEFAULT_BARRAGE.speed),
    fontSize: numberIn(value.fontSize, BARRAGE_LIMITS.fontSize, DEFAULT_BARRAGE.fontSize),
    gap: numberIn(value.gap, BARRAGE_LIMITS.gap, DEFAULT_BARRAGE.gap),
  };
}

/** 磁盘上的内容可能来自旧版本或被手动改过，逐字段校验后再交给界面。 */
export function sanitizeWorkspace(raw: unknown): Workspace {
  const base = emptyWorkspace();
  const source = record(raw);
  if (!source) return base;

  const rooms: RoomSeat[] = [];
  for (const item of Array.isArray(source.rooms) ? source.rooms : []) {
    const seat = record(item);
    if (!seat || typeof seat.roomId !== 'string' || !/^\d{1,24}$/.test(seat.roomId)) continue;
    if (rooms.some((room) => room.roomId === seat.roomId)) continue;
    rooms.push({ roomId: seat.roomId, bitrate: numberIn(seat.bitrate, [0, 100_000], 0) });
    if (rooms.length === MAX_ROOMS) break;
  }

  const favorites: Favorite[] = [];
  for (const item of Array.isArray(source.favorites) ? source.favorites : []) {
    const saved = record(item);
    if (!saved || typeof saved.roomId !== 'string' || !/^\d{1,24}$/.test(saved.roomId)) continue;
    if (favorites.some((room) => room.roomId === saved.roomId)) continue;
    const avatar = text(saved.avatar);
    favorites.push({
      roomId: saved.roomId,
      nick: text(saved.nick),
      title: text(saved.title),
      category: text(saved.category),
      avatar: avatar.startsWith('https://') ? avatar : '',
    });
    if (favorites.length === MAX_FAVORITES) break;
  }

  const saved = record(source.layout);
  const layout =
    LAYOUTS.find(({ columns, rows }) => saved?.columns === columns && saved.rows === rows) ?? layoutFor(rooms.length || 1);
  const known = new Set(rooms.map((room) => room.roomId));

  return {
    version: 2,
    rooms,
    layout,
    audible: Array.isArray(source.audible)
      ? source.audible.filter((id): id is string => typeof id === 'string' && known.has(id))
      : [],
    volume: numberIn(source.volume, [0, 1], base.volume),
    // 第一版把"单声源"默认存成了开，那不是用户的选择；只有第二版起的文件里才认这个值
    singleSource: source.version === 2 ? flag(source.singleSource, base.singleSource) : base.singleSource,
    closeToTray: flag(source.closeToTray, base.closeToTray),
    barrage: clampBarrage(record(source.barrage) ?? {}),
    favorites,
  };
}
