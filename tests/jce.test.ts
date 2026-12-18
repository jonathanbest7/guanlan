import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JceReader, JceError } from '../src/main/huya/jce/reader.ts';
import { JceType, JceWriter } from '../src/main/huya/jce/writer.ts';
import { packWup, unpackWup } from '../src/main/huya/jce/wup.ts';
import { buildConnectUrl, buildJoinFrame, buildLaunchFrame, parseFrame, readJoinResult, readNotices } from '../src/main/huya/signal.ts';

const fromHex = (hex: string): Uint8Array => {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index++) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
};

test('各类字段按 tag 读写往返一致', () => {
  const payload = new JceWriter()
    .int(0, 0)
    .int(1, -5)
    .int(2, 700)
    .int(3, 70000)
    .long(4, 1199538803826n)
    .string(5, '')
    .string(6, '弹幕 hello')
    .bytes(7, new Uint8Array([1, 2, 255]))
    .stringList(8, ['live:1', 'chat:1'])
    .list(9, 2)
    .int(0, 1)
    .int(0, 2)
    .struct(10, (inner) => inner.int(0, 42).string(1, '嵌套'))
    .map(11, 1)
    .string(0, '键')
    .bytes(1, new Uint8Array([9]))
    .finish();
  const reader = new JceReader(payload);
  assert.equal(reader.int(0), 0);
  assert.equal(reader.int(1), -5);
  assert.equal(reader.int(2), 700);
  assert.equal(reader.int(3), 70000);
  assert.equal(reader.long(4), 1199538803826);
  assert.equal(reader.string(5), '');
  assert.equal(reader.string(6), '弹幕 hello');
  assert.deepEqual([...(reader.bytes(7) ?? [])], [1, 2, 255]);
  assert.equal(reader.beginList(8), 2);
  assert.equal(reader.string(0), 'live:1');
  assert.equal(reader.string(0), 'chat:1');
  assert.equal(reader.beginList(9), 2);
  assert.equal(reader.int(0), 1);
  assert.equal(reader.int(0), 2);
  let nested: number | undefined;
  let label = '';
  reader.struct(10, (inner) => {
    nested = inner.int(0);
    label = inner.string(1);
  });
  assert.equal(nested, 42);
  assert.equal(label, '嵌套');
  assert.equal(reader.peek(11), JceType.Map);
  assert.deepEqual(reader.value(), [['键', new Uint8Array([9])]]);
  assert.ok(reader.exhausted);
});

test('读端能跳过自己不认识的字段类型', () => {
  const payload = new JceWriter()
    .struct(0, (inner) => inner.int(0, 7))
    .int(1, 300)
    .string(2, 'skipped')
    .stringList(3, ['a', 'b'])
    .struct(4, (inner) => inner.struct(0, (deep) => deep.stringList(0, ['x'])))
    .int(5, 90000)
    .finish();
  assert.equal(new JceReader(payload).int(5), 90000);
});

test('连接参数与官方客户端逐字节一致', () => {
  // 官方网页实际发出的 baseinfo（2026-12 抓包）：lUid=0，空 guid，日期版本串，来源标识，其余为空
  const official = 'DBYAJhp3ZWJoNSYyNjEyMTUxODIzJndlYnNvY2tldDYMSFVZQSZaSCYyMDUyRgBWAGx2AIYAlgCoDA==';
  const url = new URL(buildConnectUrl('webh5&2612151823&websocket'));
  assert.equal(url.origin, 'wss://wsapi.huya.com');
  assert.equal(url.searchParams.get('baseinfo'), official);
});

test('握手帧：启动请求是 launch/wsLaunch，订阅帧同时带 live 与 chat 分组', () => {
  const launch = parseFrame(buildLaunchFrame('webh5&2612151823&websocket', 7));
  assert.ok(launch);
  assert.equal(launch.command, 3);
  const reply = unpackWup(launch.body);
  assert.equal(reply.servant, 'launch');
  assert.equal(reply.func, 'wsLaunch');
  assert.equal(reply.requestId, 7);
  assert.ok(reply.fields.get('tReq'));

  const join = parseFrame(buildJoinFrame('1199668582454'));
  assert.ok(join);
  assert.equal(join.command, 16);
  const reader = new JceReader(join.body);
  assert.equal(reader.beginList(0), 2);
  assert.deepEqual([reader.string(0), reader.string(0)], ['live:1199668582454', 'chat:1199668582454']);
});

test('真实抓包帧：订阅结果、批量推送、保活空帧', () => {
  // 官方客户端订阅 "live:0" 被拒绝的应答，状态码用 INT16 编码
  const rejected = fromHex('00111d000005010388190c2c36004c5c6600');
  assert.equal(parseFrame(rejected)?.command, 17);
  assert.equal(readJoinResult(rejected), 904);

  // V2 批量推送：一条 URI 6111（进场通知）
  const batch = fromHex(
    '00161d000100e206126c6976653a313139393636383538323435341900010a0117df1d000100b8030000011751daf8fd1615e79086e683b3e59b9be697ace38081e6b581e5b9b42c3500000000000000004600530000011751d1d8366a0900020a012bc01c2d00000e030000011751daf8fd10022c30013c4c0b0a012c251c2d000c3c4c0b190c2a00ff10042c3200ce900040ff5200ffe1870b3a00ff10042c30014c5a0c1c20ff306440ff5064660070ff80ff0b690c7c80ff0b490c5001690c7a0c1c26003c46005c6a0c1c0b760086009c0b890c0b76008a0c1d000c0b231d3c43985d5e64000b2c36004c5c6600',
  );
  const notices = readNotices(batch);
  assert.equal(notices.length, 1);
  assert.equal(notices[0]?.uri, 6111);
  assert.equal(notices[0]?.group, 'live:1199668582454');

  assert.equal(parseFrame(new Uint8Array(0)), null);
  assert.deepEqual(readNotices(new Uint8Array(0)), []);
});

test('WUP 包带 4 字节长度前缀，载荷按名字取回', () => {
  const request = new JceWriter().long(0, 0).string(1, '').finish();
  const frame = packWup('launch', 'wsLaunch', { tReq: request }, 3);
  const declared = (frame[0]! << 24) | (frame[1]! << 16) | (frame[2]! << 8) | frame[3]!;
  assert.equal(declared, frame.byteLength);
  const unpacked = unpackWup(frame);
  assert.equal(unpacked.requestId, 3);
  assert.deepEqual([...(unpacked.fields.get('tReq') ?? [])], [...request]);
});

test('损坏的数据抛出明确错误而不是静默返回', () => {
  assert.throws(() => new JceReader(new Uint8Array([0x0c])).int(5), JceError);
  assert.throws(() => new JceReader(new Uint8Array([0x26, 0x10, 0x41])).string(2), JceError);
  assert.throws(() => new JceWriter().int(0, 1.5), RangeError);
});
