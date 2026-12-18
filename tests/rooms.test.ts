import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HuyaRooms, parseRoomQuery, readFeedLines, readQualities, toRoomSummary } from '../src/main/huya/rooms.ts';

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const live = fixture('room-live.json');
const offline = fixture('room-offline.json');

const PROFILE_API = 'https://mp.huya.com/cache.php?m=Live&do=profileRoom&roomid=';

type Route = { body: string; status?: number };

/** 按地址前缀返回预设响应的 fetch 替身。 */
function fakeFetch(routes: Record<string, Route>): { fetch: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input)).toString();
    calls.push(url);
    const route = Object.entries(routes).find(([prefix]) => url.startsWith(prefix))?.[1];
    if (!route) return new Response('missing', { status: 404 });
    return new Response(route.body, { status: route.status ?? 200 });
  };
  return { fetch: fetcher, calls };
}

test('直播间地址的各种写法都能识别', () => {
  const cases: [string, string | null][] = [
    ['https://www.huya.com/125764', '125764'],
    ['https://www.huya.com/125764?utm_source=x', '125764'],
    ['http://m.huya.com/125764/', '125764'],
    ['www.huya.com/kaer', 'kaer'],
    ['huya.com/kaer', 'kaer'],
    ['  125764  ', '125764'],
    ['kaer_01', 'kaer_01'],
    ['', null],
    ['https://example.com/125764', null],
    ['https://huya.com.evil.io/1', null],
    ['https://www.huya.com/', null],
  ];
  for (const [input, expected] of cases) assert.equal(parseRoomQuery(input), expected, input);
});

test('直播中的房间：资料、状态与 H.264 档位', () => {
  const summary = toRoomSummary(live, '0');
  assert.equal(summary.roomId, '125764');
  assert.equal(summary.streamerUid, '1866617456');
  assert.equal(summary.nick, '李多多sweetie');
  assert.equal(summary.live, true);
  assert.equal(summary.category, '英雄联盟');
  assert.deepEqual(summary.qualities, [
    { bitrate: 0, label: '蓝光4M' },
    { bitrate: 2000, label: '超清' },
    { bitrate: 500, label: '流畅' },
  ]);
});

test('未开播的房间：接口不带 stream 字段，状态为离线且档位回退为原画', () => {
  const summary = toRoomSummary(offline, '124936');
  assert.equal(summary.live, false);
  assert.equal(summary.nick, '7神ovo');
  assert.deepEqual(summary.qualities, [{ bitrate: 0, label: '原画' }]);
  assert.deepEqual(readFeedLines(offline), []);
});

test('先列 FLV 再列 HLS：FLV 按网页端优先级，HLS 按 AL、HS 的顺序；线路带的是签名材料，不是现成地址', () => {
  const lines = readFeedLines(live);
  assert.deepEqual(
    lines.map((line) => `${line.kind}:${line.cdn}`),
    ['flv:HS', 'flv:TX', 'flv:AL', 'hls:AL', 'hls:HS', 'hls:TX'],
  );
  const at = (index: number) => {
    const found = lines[index];
    assert.ok(found, `应当有第 ${index + 1} 条线路`);
    return found;
  };
  const address = (item: { root: string; stream: string; suffix: string }): string => `${item.root}/${item.stream}.${item.suffix}`;
  assert.equal(address(at(0)), 'https://hs.flv.huya.com/huyalive/1866617456-1866617456-8017060927662718976-3733358368-10057-A-0-1.flv');
  assert.equal(at(0).priority, 100);
  assert.equal(address(at(3)), 'https://al.hls.huya.com/src/1866617456-1866617456-8017060927662718976-3733358368-10057-A-0-1.m3u8');
  for (const line of lines) {
    // 根地址升级到 https；签名用的种子、wsTime、fs 从接口的移动端签名里取出来
    assert.match(line.root, /^https:\/\/[\w.]+\.huya\.com\//);
    assert.equal(line.seed, 'DWq8BcJ3h6DJt6TY');
    assert.equal(line.wsTime, '6b2387b6');
    assert.equal(line.fs, 'bgct');
  }
});

test('老结构只有拼好的完整地址时，同样拆出签名材料', () => {
  const stream = (live as { data: { stream: { flv: unknown; hls: unknown } } }).data.stream;
  const legacy = { data: { stream: { flv: stream.flv, hls: stream.hls } } };
  const lines = readFeedLines(legacy);
  assert.deepEqual(
    lines.map((line) => `${line.kind}:${line.cdn}`),
    ['flv:HS', 'flv:TX', 'hls:HS', 'hls:TX'],
  );
  const [first, second] = lines;
  assert.ok(first && second);
  assert.equal(first.root, 'https://hs.flv.huya.com/huyalive');
  assert.equal(second.stream, '1866617456-1866617456-8017060927662718976-3733358368-10057-A-0-1');
});

test('档位解析：忽略 HEVC 档位、去重、非法输入回退原画', () => {
  assert.deepEqual(
    readQualities(
      '[{"sDisplayName":"蓝光8M","iBitRate":0,"iCodecType":0},{"sDisplayName":"原画H265","iBitRate":0,"iCodecType":1},{"sDisplayName":"超清","iBitRate":2000,"iCodecType":0}]',
    ),
    [
      { bitrate: 0, label: '蓝光8M' },
      { bitrate: 2000, label: '超清' },
    ],
  );
  assert.deepEqual(readQualities('not json'), [{ bitrate: 0, label: '原画' }]);
  assert.deepEqual(readQualities(undefined), [{ bitrate: 0, label: '原画' }]);
  assert.deepEqual(readQualities([{ iBitRate: 4000 }]), [{ bitrate: 4000, label: '4M' }]);
});

test('inspect：数字房间号直接查询并归一为 profileRoom', async () => {
  const http = fakeFetch({ [`${PROFILE_API}125764`]: { body: JSON.stringify(live) } });
  const summary = await new HuyaRooms(http.fetch).inspect('https://www.huya.com/125764');
  assert.equal(summary.roomId, '125764');
  assert.equal(http.calls.length, 1);
});

test('feed：离线房间不产生线路', async () => {
  const http = fakeFetch({ [`${PROFILE_API}124936`]: { body: JSON.stringify(offline) } });
  const plan = await new HuyaRooms(http.fetch).feed('124936', 2000);
  assert.equal(plan.live, false);
  assert.deepEqual(plan.lines, []);
  assert.equal(plan.bitrate, 2000);
});

test('昵称地址：接口认不出时从房间页面取 profileRoom 再查一次', async () => {
  const http = fakeFetch({
    [`${PROFILE_API}lidou`]: { body: 'no', status: 404 },
    'https://www.huya.com/lidou': { body: '<script>var a = {"profileRoom":"125764","x":1}</script>' },
    [`${PROFILE_API}125764`]: { body: JSON.stringify(live) },
  });
  const summary = await new HuyaRooms(http.fetch).inspect('lidou');
  assert.equal(summary.roomId, '125764');
  assert.deepEqual(http.calls, [`${PROFILE_API}lidou`, 'https://www.huya.com/lidou', `${PROFILE_API}125764`]);
});

test('clientTag：从房间页引用的播放器脚本路径推导官方版本串', async () => {
  const html = readFileSync(new URL('./fixtures/room-page-head.html', import.meta.url), 'utf8');
  const http = fakeFetch({ 'https://www.huya.com/125764': { body: html } });
  const rooms = new HuyaRooms(http.fetch);
  assert.equal(await rooms.clientTag('125764'), 'webh5&2612151823&websocket');
  assert.equal(await rooms.clientTag('125764'), 'webh5&2612151823&websocket');
  assert.equal(http.calls.length, 1, '一小时内复用缓存');
});

test('clientTag：页面读不到时回退内置版本串', async () => {
  const http = fakeFetch({ 'https://www.huya.com/125764': { body: '<html></html>' } });
  assert.match(await new HuyaRooms(http.fetch).clientTag('125764'), /^webh5&\d+&websocket$/);
});
