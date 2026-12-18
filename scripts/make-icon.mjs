// 生成 resources/icon.png（应用图标）与 resources/trayTemplate.png（托盘模板图）。
// 纯 Node 光栅化，不依赖图形工具：npm run icons
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources');

// ---------- PNG 编码 ----------
function encodePng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);

  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // 位深
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- 形状（坐标都归一化到 0..1，y 向下） ----------
const roundedRect = (x0, y0, x1, y1, radius) => (x, y) => {
  const dx = Math.max(x0 + radius - x, x - (x1 - radius), 0);
  const dy = Math.max(y0 + radius - y, y - (y1 - radius), 0);
  return dx * dx + dy * dy <= radius * radius;
};
const roundedSquare = (radius) => roundedRect(0, 0, 1, 1, radius);
const union = (...shapes) => (x, y) => shapes.some((shape) => shape(x, y));

const hex = (value) => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16));

// ---------- 图形：一个窗口里的四个房间，右下角那个是空心的，即正在放大的房间 ----------
const TILE = 0.29;
const GAP = 0.06;
const EDGE = (1 - (TILE * 2 + GAP)) / 2;
const tile = (column, row, inset = 0) => {
  const x = EDGE + column * (TILE + GAP);
  const y = EDGE + row * (TILE + GAP);
  return roundedRect(x + inset, y + inset, x + TILE - inset, y + TILE - inset, 0.06 - inset);
};
const ZOOMED = tile(1, 1);
const ROOMS = union(tile(0, 0), tile(1, 0), tile(0, 1));
const GLYPH = (x, y) => ROOMS(x, y) || (ZOOMED(x, y) && !tile(1, 1, 0.08)(x, y));

const APP_ICON = {
  size: 1024,
  samples: 3,
  // macOS 图标的圆角方块，角外的像素透明
  background: (x, y) => {
    if (!roundedSquare(0.235)(x, y)) return null;
    const top = hex('#ffa94d');
    const bottom = hex('#f2600a');
    return top.map((channel, index) => channel + (bottom[index] - channel) * y);
  },
  layers: [{ shape: GLYPH, color: hex('#1b1216') }],
};

const TRAY_ICON = {
  size: 44,
  samples: 8,
  background: () => null,
  layers: [{ shape: GLYPH, color: [0, 0, 0] }],
};

// ---------- 光栅化 ----------
/** 每个像素取 samples×samples 个子采样，按预乘 alpha 平均，边缘不留黑边。 */
function rasterize({ size, samples, background, layers }) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const x = (px + (sx + 0.5) / samples) / size;
          const y = (py + (sy + 0.5) / samples) / size;
          const layer = layers.find((item) => item.shape(x, y));
          if (layer && layer.color === null) continue;
          const color = layer ? layer.color : background(x, y);
          if (!color) continue;
          red += color[0];
          green += color[1];
          blue += color[2];
          alpha += 1;
        }
      }
      const at = (py * size + px) * 4;
      if (alpha > 0) {
        rgba[at] = Math.round(red / alpha);
        rgba[at + 1] = Math.round(green / alpha);
        rgba[at + 2] = Math.round(blue / alpha);
      }
      rgba[at + 3] = Math.round((alpha / (samples * samples)) * 255);
    }
  }
  return rgba;
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'icon.png'), encodePng(APP_ICON.size, APP_ICON.size, rasterize(APP_ICON)));
writeFileSync(join(outDir, 'trayTemplate.png'), encodePng(TRAY_ICON.size, TRAY_ICON.size, rasterize(TRAY_ICON)));
console.log('icons written to', outDir);
