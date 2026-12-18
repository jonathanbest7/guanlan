import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RoomSummary } from '../src/shared/contract.ts';
import {
  clampBarrage,
  emptyWorkspace,
  layoutFor,
  rememberFavorite,
  sanitizeWorkspace,
  type Workspace,
} from '../src/renderer/src/lib/workspace.ts';

test('布局预设按房间数取刚好装得下的一个', () => {
  assert.deepEqual(layoutFor(0), { columns: 1, rows: 1 });
  assert.deepEqual(layoutFor(1), { columns: 1, rows: 1 });
  assert.deepEqual(layoutFor(2), { columns: 2, rows: 1 });
  assert.deepEqual(layoutFor(3), { columns: 2, rows: 2 });
  assert.deepEqual(layoutFor(4), { columns: 2, rows: 2 });
  assert.deepEqual(layoutFor(5), { columns: 3, rows: 2 });
  assert.deepEqual(layoutFor(9), { columns: 3, rows: 3 });
  assert.deepEqual(layoutFor(40), { columns: 3, rows: 3 });
});

test('缺失或损坏的工作区回到初始状态', () => {
  assert.deepEqual(sanitizeWorkspace(null), emptyWorkspace());
  assert.deepEqual(sanitizeWorkspace('garbage'), emptyWorkspace());
  assert.deepEqual(sanitizeWorkspace([1, 2]), emptyWorkspace());
});

test('无效与重复的房间被丢弃，最多保留九个', () => {
  const rooms = ['1', 'abc', '2', '1', '3', '4', '5', '6', '7', '8', '9', '10'].map((roomId) => ({ roomId }));
  const saved = sanitizeWorkspace({ rooms, audible: ['2', '999', 7] });
  assert.deepEqual(
    saved.rooms.map((room) => room.roomId),
    ['1', '2', '3', '4', '5', '6', '7', '8', '9'],
  );
  assert.deepEqual(saved.audible, ['2']);
  assert.deepEqual(saved.layout, { columns: 3, rows: 3 });
});

test('未知布局退回按房间数选的预设，数值被钳制到合法范围', () => {
  const saved = sanitizeWorkspace({
    rooms: [{ roomId: '8', bitrate: 4000 }, { roomId: '9', bitrate: -5 }],
    layout: { columns: 7, rows: 7 },
    volume: 4,
    barrage: { enabled: 'yes', opacity: 9, speed: 1, fontSize: 'big', gap: 3 },
    singleSource: false,
    closeToTray: true,
  });
  assert.deepEqual(saved.layout, { columns: 2, rows: 1 });
  assert.deepEqual(
    saved.rooms.map((room) => room.bitrate),
    [4000, 0],
  );
  assert.equal(saved.volume, 1);
  assert.equal(saved.singleSource, false);
  assert.equal(saved.closeToTray, true);
  assert.deepEqual(saved.barrage, { enabled: true, opacity: 1, speed: 60, fontSize: 22, gap: 3 });
});

test('弹幕设置每次修改都钳制', () => {
  assert.deepEqual(clampBarrage({}), { enabled: true, opacity: 0.9, speed: 150, fontSize: 22, gap: 8 });
  assert.deepEqual(clampBarrage({ opacity: 0, speed: 9999, fontSize: 28.5, gap: Number.NaN }), {
    enabled: true,
    opacity: 0.2,
    speed: 260,
    fontSize: 28.5,
    gap: 8,
  });
});

test('落盘的内容只包含用户的选择', () => {
  const base: Workspace = emptyWorkspace();
  assert.deepEqual(base, sanitizeWorkspace(JSON.parse(JSON.stringify(base))));
  assert.deepEqual(Object.keys(base).sort(), ['audible', 'barrage', 'closeToTray', 'favorites', 'layout', 'rooms', 'singleSource', 'version', 'volume']);
});

test('默认可以多个房间同时出声；旧版工作区里存下的"单声源"不算用户的选择', () => {
  assert.equal(emptyWorkspace().singleSource, false);
  assert.equal(sanitizeWorkspace({ rooms: [{ roomId: '660006' }], singleSource: true }).singleSource, false);
  assert.equal(sanitizeWorkspace({ version: 2, rooms: [{ roomId: '660006' }], singleSource: true }).singleSource, true);
});

test('常用直播间逐条校验：非法与重复的丢弃，资料截断，头像只认 https', () => {
  const saved = sanitizeWorkspace({
    favorites: [
      { roomId: '102491', nick: '二细', title: '《贵贵》', category: '魔兽世界', avatar: 'https://huyaimg.msstatic.com/avatar/1.jpg' },
      { roomId: 'abc', nick: '坏的' },
      { roomId: '102491', nick: '重复的' },
      { roomId: '660006', nick: 7, title: 'x'.repeat(500), avatar: 'javascript:alert(1)' },
    ],
  });
  assert.deepEqual(saved.favorites, [
    { roomId: '102491', nick: '二细', title: '《贵贵》', category: '魔兽世界', avatar: 'https://huyaimg.msstatic.com/avatar/1.jpg' },
    { roomId: '660006', nick: '', title: 'x'.repeat(200), category: '', avatar: '' },
  ]);
  // 房间资料缺失时工作区照样能读出来
  assert.deepEqual(sanitizeWorkspace({ favorites: 'nope' }).favorites, []);
});

test('常用直播间：最近添加的排最前，已有的更新资料，超过上限丢掉最久没用的', () => {
  const summary = (roomId: string, nick: string): RoomSummary => ({ roomId, nick, title: '', category: '', avatar: '', streamerUid: '', live: true, popularity: 0, qualities: [] });
  let list = rememberFavorite([], summary('1', '一'));
  list = rememberFavorite(list, summary('2', '二'));
  assert.deepEqual(list.map((item) => item.roomId), ['2', '1']);
  // 再次添加：更新资料并提到最前
  list = rememberFavorite(list, summary('1', '壹'));
  assert.deepEqual(
    list.map((item) => [item.roomId, item.nick]),
    [['1', '壹'], ['2', '二']],
  );
  // 定时刷新只更新资料、不挪位置
  list = rememberFavorite(list, summary('2', '贰'), false);
  assert.deepEqual(
    list.map((item) => [item.roomId, item.nick]),
    [['1', '壹'], ['2', '贰']],
  );
  // 刷新时遇到没记过的房间则补记到最前
  list = rememberFavorite(list, summary('3', '三'), false);
  assert.deepEqual(list.map((item) => item.roomId), ['3', '1', '2']);
  for (let index = 10; index < 80; index += 1) list = rememberFavorite(list, summary(String(index), ''));
  assert.equal(list.length, 60);
  assert.equal(list.at(-1)?.roomId, '20');
});
