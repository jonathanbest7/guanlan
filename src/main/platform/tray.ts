import { Menu, Tray, nativeImage, type NativeImage } from 'electron';

/** 托盘图标：macOS 用模板图跟随深浅色菜单栏，其它平台用全彩图。 */
export function createTray(iconPath: string, actions: { show: () => void; quit: () => void }): Tray {
  const image = nativeImage.createFromPath(iconPath);
  if (process.platform === 'darwin') image.setTemplateImage(true);
  const tray = new Tray(resize(image));
  tray.setToolTip('观澜');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示窗口', click: actions.show },
      { type: 'separator' },
      { label: '退出', click: actions.quit },
    ]),
  );
  // macOS 上点了图标会弹出上面的菜单，再挂 click 就等于找回窗口的同时又弹一个菜单
  if (process.platform !== 'darwin') tray.on('click', actions.show);
  return tray;
}

function resize(image: NativeImage): NativeImage {
  const height = process.platform === 'darwin' ? 22 : 16;
  const ratio = image.getSize().height / height;
  return Number.isFinite(ratio) && ratio > 0 ? image.resize({ width: Math.round(image.getSize().width / ratio), height }) : image;
}
