import { BrowserWindow, screen, shell, type BrowserWindowConstructorOptions } from 'electron';
import type { JsonFile } from './storage.ts';

type Bounds = { x: number; y: number; width: number; height: number };

export type WindowState = Partial<Bounds> & { pinned?: boolean };

export interface DeckWindow {
  readonly window: BrowserWindow;
  readonly isPinned: () => boolean;
  readonly setPinned: (pinned: boolean) => void;
  /** 开启后点关闭按钮只是隐藏窗口，直播与声音继续，从托盘或程序坞找回。 */
  readonly setCloseToTray: (enabled: boolean) => void;
  /** 应用即将真正退出；之后收到关闭事件不再拦截。 */
  readonly markQuitting: () => void;
  /** 窗口因「关闭到托盘」而隐藏时触发，用来给用户留一个找回窗口的入口。 */
  readonly onHiddenToTray: (listener: () => void) => void;
  readonly persist: () => void;
}

const MIN_WIDTH = 960;
const MIN_HEIGHT = 600;
const FALLBACK_WIDTH = 1440;
const FALLBACK_HEIGHT = 900;
const PERSIST_DELAY_MS = 400;

const isFinite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * 标题栏的处理按平台来：macOS 用系统红绿灯按钮并把标题栏让给页面顶栏，Windows 同样让出来、
 * 由系统把最小化/最大化/关闭叠在顶栏右端（Toolbar 为它们留了位置）；其它平台保留系统标题栏。
 * 叠加层的颜色与顶栏的背景、图标色一致，见 index.css 的 ink-900 与 ink-200。
 */
function chromeOptions(): BrowserWindowConstructorOptions {
  if (process.platform === 'darwin') return { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 16 } };
  if (process.platform === 'win32') return { titleBarStyle: 'hidden', titleBarOverlay: { color: '#101017', symbolColor: '#c9c9d6', height: 44 } };
  return {};
}

/** 上次的窗口位置如果已经不在任何显示器上（比如外接屏拔了），就只恢复尺寸。 */
function restoredBounds(state: WindowState): Partial<Bounds> {
  const width = isFinite(state.width) ? Math.max(MIN_WIDTH, state.width) : FALLBACK_WIDTH;
  const height = isFinite(state.height) ? Math.max(MIN_HEIGHT, state.height) : FALLBACK_HEIGHT;
  if (!isFinite(state.x) || !isFinite(state.y)) return { width, height };
  const visible = screen.getAllDisplays().some(({ workArea }) => {
    const overlapsX = state.x! < workArea.x + workArea.width && state.x! + width > workArea.x;
    const overlapsY = state.y! < workArea.y + workArea.height && state.y! + height > workArea.y;
    return overlapsX && overlapsY;
  });
  return visible ? { x: state.x, y: state.y, width, height } : { width, height };
}

export function createDeckWindow(options: {
  preload: string;
  renderer: string | URL;
  state: JsonFile<WindowState>;
}): DeckWindow {
  const saved = options.state.read() ?? {};
  const windowOptions: BrowserWindowConstructorOptions = {
    ...restoredBounds(saved),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    backgroundColor: '#0b0b0f',
    ...chromeOptions(),
    // 挂在别的窗口后面或收进托盘时页面仍按可见处理：Chromium 会暂停后台窗口里的静音视频、给定时器降频，
    // 这两样都不能发生在一直播着的工作台上
    webPreferences: { preload: options.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  };
  const window = new BrowserWindow(windowOptions);
  let pinned = saved.pinned ?? false;
  let closeToTray = false;
  let quitting = false;
  let hiddenListener: (() => void) | null = null;
  let persistTimer: NodeJS.Timeout | null = null;

  window.setAlwaysOnTop(pinned, 'floating');
  window.once('ready-to-show', () => window.show());

  // 页面里只可能出现虎牙外链，一律交给系统浏览器；其余弹窗请求不开新窗口
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event) => event.preventDefault());

  const persist = (): void => {
    persistTimer = null;
    if (window.isDestroyed()) return;
    // 最小化时系统会给出异常坐标，这种时候只保存其它字段
    const bounds = window.isMinimized() ? {} : window.getBounds();
    options.state.write({ ...(options.state.read() ?? {}), ...bounds, pinned });
  };

  const persistSoon = (): void => {
    persistTimer ??= setTimeout(persist, PERSIST_DELAY_MS);
  };

  window.on('resize', persistSoon);
  window.on('move', persistSoon);
  window.on('close', (event) => {
    if (persistTimer) clearTimeout(persistTimer);
    persist();
    if (!closeToTray || quitting) return;
    event.preventDefault();
    window.hide();
    hiddenListener?.();
  });

  if (typeof options.renderer === 'string') void window.loadFile(options.renderer);
  else void window.loadURL(options.renderer.toString());

  return {
    window,
    isPinned: () => pinned,
    setPinned: (next) => {
      pinned = next;
      window.setAlwaysOnTop(pinned, 'floating');
      persist();
    },
    setCloseToTray: (enabled) => {
      closeToTray = enabled;
    },
    markQuitting: () => {
      quitting = true;
    },
    onHiddenToTray: (listener) => {
      hiddenListener = listener;
    },
    persist,
  };
}
