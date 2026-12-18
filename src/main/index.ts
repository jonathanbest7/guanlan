import { app, Menu, type Tray } from 'electron';
import { join } from 'node:path';
import { removeRequests } from './platform/ipc.ts';
import { prepareSession } from './platform/session.ts';
import { JsonFile } from './platform/storage.ts';
import { createTray } from './platform/tray.ts';
import { createDeckWindow, type DeckWindow, type WindowState } from './platform/window.ts';
import { startDeck } from './services/deck.ts';

// 切换线路、重连后恢复有声播放都不该被自动播放策略拦下
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// 可选的 --user-data-dir=<目录>：把工作区和窗口状态放到别处，多开或隔离调试数据时用
const userDataDir = app.commandLine.getSwitchValue('user-data-dir');
if (userDataDir) app.setPath('userData', userDataDir);

let workspace: JsonFile<Record<string, unknown>>;
let deck: DeckWindow | null = null;
let tray: Tray | null = null;

// Windows 靠它把窗口和开始菜单的快捷方式对上号，任务栏里才不会各占一格；要和 electron-builder.yml 的 appId 一致
if (process.platform === 'win32') app.setAppUserModelId('com.guanlan.app');

const resource = (name: string): string =>
  app.isPackaged ? join(process.resourcesPath, name) : join(import.meta.dirname, '../../resources', name);

function openDeck(): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  deck = createDeckWindow({
    preload: join(import.meta.dirname, '../preload/index.cjs'),
    renderer: devUrl ? new URL(devUrl) : join(import.meta.dirname, '../renderer/index.html'),
    state: new JsonFile<WindowState>(app.getPath('userData'), 'window-state.json'),
  });
  const hub = startDeck({ deck, workspace });
  // 刷新页面后渲染进程会重新订阅，旧连接直接清掉，避免弹幕重复
  deck.window.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) hub.reset();
  });
  deck.window.on('closed', () => {
    hub.reset();
    removeRequests();
    deck = null;
  });
  deck.onHiddenToTray(() => {
    tray ??= createTray(resource(process.platform === 'darwin' ? 'trayTemplate.png' : 'icon.png'), {
      show: showDeck,
      quit: () => app.quit(),
    });
  });
  deck.window.on('show', () => {
    tray?.destroy();
    tray = null;
  });
}

function showDeck(): void {
  if (!deck) return openDeck();
  if (deck.window.isMinimized()) deck.window.restore();
  deck.window.show();
  deck.window.focus();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showDeck);
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    prepareSession();
    workspace = new JsonFile<Record<string, unknown>>(app.getPath('userData'), 'workspace.json');
    app.on('activate', showDeck);
    app.on('before-quit', () => deck?.markQuitting());
    app.on('window-all-closed', () => {
      if (process.platform !== 'darwin') app.quit();
    });
    openDeck();
  });
}
