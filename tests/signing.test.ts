import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FeedLine } from '../src/shared/contract.ts';
import { signLine } from '../src/main/huya/signing.ts';

const line: FeedLine = {
  kind: 'flv',
  cdn: 'HS',
  priority: 0,
  root: 'https://hs.flv.huya.com/src',
  suffix: 'flv',
  stream: '1866617456-1866617456-8017060927662718976-3733358368-10057-A-0-1',
  seed: 'DWq8BcJ3h6DJt6TY',
  wsTime: '6b2387b6',
  fs: 'bgct',
};

test('签名结果和节点实际接受的地址一致：uid 循环左移八位，seqid 是 uid 加毫秒时间戳', () => {
  // 期望值来自用同一套算法（streamlink 的虎牙插件）在节点上验证过的地址
  assert.equal(
    signLine(line, 2000, 12345678, 1797482028871),
    'https://hs.flv.huya.com/src/1866617456-1866617456-8017060927662718976-3733358368-10057-A-0-1.flv?wsSecret=e86438ee3eccd7a11bd8c93ae920f307&wsTime=6b2387b6&ctype=huya_live&fs=bgct&seqid=1797494374549&u=3160493568&sdk_sid=1797482028871&ratio=2000&t=100&ver=1&sv=2401090219&codec=264',
  );
});

test('每次签名都换 uid 和时间戳；清晰度写进 ratio，HLS 换成 m3u8 后缀', () => {
  const urls = new Set<string>();
  for (let round = 0; round < 20; round += 1) urls.add(signLine(line, 0));
  assert.equal(urls.size, 20);
  const hls = new URL(signLine({ ...line, kind: 'hls', root: 'https://al.hls.huya.com/src', suffix: 'm3u8' }, 500));
  assert.ok(hls.pathname.endsWith('/src/1866617456-1866617456-8017060927662718976-3733358368-10057-A-0-1.m3u8'));
  assert.equal(hls.searchParams.get('ratio'), '500');
  assert.equal(hls.searchParams.get('ctype'), 'huya_live');
});
