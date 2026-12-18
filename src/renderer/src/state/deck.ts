import { create } from 'zustand';
import type { AppInfo, RoomSummary, SignalState } from '../../../shared/contract.ts';
import type { FeedStatus } from '../lib/feed.ts';
import { cellsOf, clampBarrage, layoutFor, rememberFavorite, type BarrageSettings, type Favorite, type StageLayout, type Workspace } from '../lib/workspace.ts';

export type RoomEntry = {
  roomId: string;
  bitrate: number;
  summary: RoomSummary | null;
  feed: FeedStatus;
  signal: SignalState;
  signalDetail: string;
  audible: boolean;
};

export type DeckState = {
  ready: boolean;
  failure: string;
  app: AppInfo | null;
  rooms: RoomEntry[];
  /** 添加过的房间，留在侧栏里下次直接点。 */
  favorites: Favorite[];
  layout: StageLayout;
  /** 正在放大的房间；null 表示正常的多宫格。 */
  focus: string | null;
  volume: number;
  singleSource: boolean;
  closeToTray: boolean;
  barrage: BarrageSettings;
  sidebarOpen: boolean;
  settingsOpen: boolean;
  pinned: boolean;
  hydrate: (workspace: Workspace) => void;
  fail: (message: string) => void;
  setApp: (app: AppInfo) => void;
  addRoom: (summary: RoomSummary) => void;
  removeRoom: (roomId: string) => void;
  forget: (roomId: string) => void;
  reorder: (from: number, to: number) => void;
  setBitrate: (roomId: string, bitrate: number) => void;
  setAudible: (roomId: string, audible: boolean) => void;
  audibleAll: () => void;
  muteAll: () => void;
  setSingleSource: (singleSource: boolean) => void;
  setVolume: (volume: number) => void;
  setLayout: (layout: StageLayout) => void;
  toggleFocus: (roomId: string) => void;
  clearFocus: () => void;
  setBarrage: (patch: Partial<BarrageSettings>) => void;
  setCloseToTray: (closeToTray: boolean) => void;
  setPinned: (pinned: boolean) => void;
  toggleSidebar: () => void;
  toggleSettings: () => void;
  patchSummary: (roomId: string, summary: RoomSummary) => void;
  patchFeed: (roomId: string, feed: FeedStatus) => void;
  patchSignal: (roomId: string, state: SignalState, detail: string) => void;
};

const IDLE_FEED: FeedStatus = { phase: 'connecting', note: '准备中', cdn: '' };

const entry = (roomId: string, summary: RoomSummary | null, bitrate = 0, audible = false): RoomEntry => ({
  roomId,
  bitrate,
  summary,
  feed: IDLE_FEED,
  signal: 'connecting',
  signalDetail: '等待连接',
  audible,
});

const patchRoom = (rooms: RoomEntry[], roomId: string, patch: Partial<RoomEntry>): RoomEntry[] =>
  rooms.map((room) => (room.roomId === roomId ? { ...room, ...patch } : room));

/** 落盘的内容：只存用户的选择，运行时状态（播放/弹幕连接）每次启动重新建立。 */
export function snapshot(state: DeckState): Workspace {
  return {
    version: 2,
    rooms: state.rooms.map(({ roomId, bitrate }) => ({ roomId, bitrate })),
    layout: state.layout,
    audible: state.rooms.filter((room) => room.audible).map((room) => room.roomId),
    volume: state.volume,
    singleSource: state.singleSource,
    closeToTray: state.closeToTray,
    barrage: state.barrage,
    favorites: state.favorites,
  };
}

export const useDeck = create<DeckState>((set) => ({
  ready: false,
  failure: '',
  app: null,
  rooms: [],
  favorites: [],
  layout: layoutFor(1),
  focus: null,
  volume: 0.8,
  singleSource: false,
  closeToTray: false,
  barrage: clampBarrage({}),
  sidebarOpen: true,
  settingsOpen: false,
  pinned: false,

  hydrate: (workspace) =>
    set({
      ready: true,
      rooms: workspace.rooms.map((seat) => entry(seat.roomId, null, seat.bitrate, workspace.audible.includes(seat.roomId))),
      favorites: workspace.favorites,
      layout: workspace.layout,
      volume: workspace.volume,
      singleSource: workspace.singleSource,
      closeToTray: workspace.closeToTray,
      barrage: workspace.barrage,
    }),
  fail: (message) => set({ failure: message }),
  setApp: (app) => set({ app }),

  addRoom: (summary) =>
    set((state) => {
      if (state.rooms.some((room) => room.roomId === summary.roomId)) return state;
      const rooms = [...state.rooms, entry(summary.roomId, summary)];
      // 现有布局装不下就换一个刚好装得下的
      return {
        rooms,
        favorites: rememberFavorite(state.favorites, summary),
        layout: cellsOf(state.layout) < rooms.length ? layoutFor(rooms.length) : state.layout,
      };
    }),
  removeRoom: (roomId) =>
    set((state) => ({
      rooms: state.rooms.filter((room) => room.roomId !== roomId),
      focus: state.focus === roomId ? null : state.focus,
    })),
  forget: (roomId) => set((state) => ({ favorites: state.favorites.filter((item) => item.roomId !== roomId) })),
  reorder: (from, to) =>
    set((state) => {
      const source = state.rooms[from];
      const target = state.rooms[to];
      if (from === to || !source || !target) return state;
      const rooms = [...state.rooms];
      rooms[from] = target;
      rooms[to] = source;
      return { rooms };
    }),
  setBitrate: (roomId, bitrate) => set((state) => ({ rooms: patchRoom(state.rooms, roomId, { bitrate }) })),

  setAudible: (roomId, audible) =>
    set((state) => ({
      rooms: audible && state.singleSource
        ? state.rooms.map((room) => ({ ...room, audible: room.roomId === roomId }))
        : patchRoom(state.rooms, roomId, { audible }),
    })),
  // 明确要求全部出声，就不再受单声源约束
  audibleAll: () =>
    set((state) => ({
      singleSource: false,
      rooms: state.rooms.map((room) => (room.audible ? room : { ...room, audible: true })),
    })),
  muteAll: () => set((state) => ({ rooms: state.rooms.map((room) => (room.audible ? { ...room, audible: false } : room)) })),
  setSingleSource: (singleSource) =>
    set((state) => {
      if (!singleSource) return { singleSource };
      // 打开单声源时只保留第一个有声房间
      let kept = false;
      const rooms = state.rooms.map((room) => {
        if (!room.audible || kept) return { ...room, audible: false };
        kept = true;
        return room;
      });
      return { singleSource, rooms };
    }),
  setVolume: (volume) => set({ volume }),
  setLayout: (layout) => set({ layout }),
  toggleFocus: (roomId) => set((state) => ({ focus: state.focus === roomId ? null : roomId })),
  clearFocus: () => set({ focus: null }),
  setBarrage: (patch) => set((state) => ({ barrage: clampBarrage({ ...state.barrage, ...patch }) })),
  setCloseToTray: (closeToTray) => set({ closeToTray }),
  setPinned: (pinned) => set({ pinned }),
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  toggleSettings: () => set((state) => ({ settingsOpen: !state.settingsOpen })),

  patchSummary: (roomId, summary) =>
    set((state) => ({ rooms: patchRoom(state.rooms, roomId, { summary }), favorites: rememberFavorite(state.favorites, summary, false) })),
  patchFeed: (roomId, feed) => set((state) => ({ rooms: patchRoom(state.rooms, roomId, { feed }) })),
  patchSignal: (roomId, signal, signalDetail) => set((state) => ({ rooms: patchRoom(state.rooms, roomId, { signal, signalDetail }) })),
}));
