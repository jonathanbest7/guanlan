import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JceWriter } from '../src/main/huya/jce/writer.ts';
import { parseFrame, SignalClient, type SignalEvent, type SocketFactory, type SocketPort, type SocketSink } from '../src/main/huya/signal.ts';

/** 手动时钟：定时器只在 advance 时触发，用来确定性地驱动重连与心跳。 */
class ManualClock {
  now = 0;
  #sequence = 0;
  #pending = new Map<number, { at: number; callback: () => void }>();

  setTimer = (callback: () => void, delayMs: number): (() => void) => {
    const id = ++this.#sequence;
    this.#pending.set(id, { at: this.now + delayMs, callback });
    return () => {
      this.#pending.delete(id);
    };
  };

  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      const due = [...this.#pending.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.#pending.delete(due[0]);
      this.now = due[1].at;
      due[1].callback();
    }
    this.now = target;
  }
}

class FakeSocket implements SocketPort {
  static created: FakeSocket[] = [];
  readonly sent: Uint8Array[] = [];
  readonly url: string;
  readonly sink: SocketSink;
  closed = false;

  constructor(url: string, sink: SocketSink) {
    this.url = url;
    this.sink = sink;
    FakeSocket.created.push(this);
  }

  send(frame: Uint8Array): void {
    this.sent.push(frame);
  }

  close(): void {
    this.closed = true;
  }
}

const createSocket: SocketFactory = (url, sink) => new FakeSocket(url, sink);

function chatFrame(...texts: string[]): Uint8Array {
  const items = new JceWriter();
  items.list(1, texts.length);
  for (const text of texts) {
    const notice = new JceWriter()
      .struct(0, (user) => user.long(0, 42).string(2, `用户${text}`))
      .long(1, 1)
      .long(2, 2)
      .string(3, text)
      .struct(6, (bullet) => bullet.int(0, 0xff0000))
      .finish();
    items.struct(0, (item) => item.long(0, 1400).bytes(1, notice));
  }
  const body = new JceWriter().string(0, 'chat:100').rawBytes(items.finish()).finish();
  return new JceWriter().int(0, 22).bytes(1, body).finish();
}

function setup() {
  FakeSocket.created = [];
  const clock = new ManualClock();
  const events: SignalEvent[] = [];
  const client = new SignalClient('100', {
    createSocket,
    now: () => clock.now,
    setTimer: clock.setTimer,
    retryDelayMs: (attempt) => 1000 * attempt,
  });
  client.subscribe((event) => events.push(event));
  return { clock, events, client };
}

const states = (events: SignalEvent[]) => events.flatMap((event) => (event.type === 'state' ? [event.state] : []));

test('握手：上线后依次发送启动请求与分组订阅', () => {
  const { events, client } = setup();
  client.start();
  const socket = FakeSocket.created[0]!;
  assert.match(socket.url, /^wss:\/\/wsapi\.huya\.com\/?\?baseinfo=/);
  assert.equal(client.state, 'connecting');
  assert.equal(socket.sent.length, 0, '连接建立前不应发送任何帧');

  socket.sink.onOpen();
  assert.deepEqual(states(events), ['connecting', 'online']);
  assert.deepEqual(socket.sent.map((frame) => parseFrame(frame)?.command), [3, 16]);
});

test('聊天推送解成文本、颜色与发送者，非聊天通知被忽略', () => {
  const { client } = setup();
  client.start();
  const socket = FakeSocket.created[0]!;
  const seen: SignalEvent[] = [];
  socket.sink.onOpen();
  client.subscribe((event) => seen.push(event));
  socket.sink.onFrame(chatFrame('第一条', '第二条'));
  socket.sink.onFrame(new Uint8Array(0));
  assert.deepEqual(seen, [
    { type: 'chat', text: '第一条', color: '#ff0000', sender: '用户第一条' },
    { type: 'chat', text: '第二条', color: '#ff0000', sender: '用户第二条' },
  ]);
});

test('每 60 秒发一次心跳', () => {
  const { clock, client } = setup();
  client.start();
  const socket = FakeSocket.created[0]!;
  socket.sink.onOpen();
  clock.advance(60_000);
  assert.equal(parseFrame(socket.sent[2]!)?.command, 20);
  clock.advance(60_000);
  assert.equal(parseFrame(socket.sent[3]!)?.command, 20);
});

test('连接超时后进入等待并按退避重连', () => {
  const { clock, events, client } = setup();
  client.start();
  clock.advance(10_000);
  assert.equal(client.state, 'waiting');
  assert.match(client.detail, /连接超时/);
  assert.ok(FakeSocket.created[0]!.closed);
  clock.advance(999);
  assert.equal(FakeSocket.created.length, 1);
  clock.advance(1);
  assert.equal(FakeSocket.created.length, 2);
  assert.equal(client.attempt, 1);
  assert.deepEqual(states(events), ['connecting', 'waiting', 'connecting']);
});

test('长时间收不到任何数据会主动断开重连', () => {
  const { clock, client } = setup();
  client.start();
  const socket = FakeSocket.created[0]!;
  socket.sink.onOpen();
  clock.advance(119_999);
  assert.equal(client.state, 'online');
  clock.advance(1);
  assert.equal(client.state, 'waiting');
  assert.match(client.detail, /未收到任何数据/);
  assert.ok(socket.closed);
});

test('意外断线后旧连接的迟到回调被丢弃', () => {
  const { clock, client } = setup();
  client.start();
  const stale = FakeSocket.created[0]!;
  stale.sink.onOpen();
  stale.sink.onClose(1006, '');
  assert.equal(client.state, 'waiting');
  clock.advance(1000);
  const fresh = FakeSocket.created[1]!;
  fresh.sink.onOpen();
  const sentBefore = fresh.sent.length;
  stale.sink.onOpen();
  stale.sink.onFrame(chatFrame('不该出现'));
  assert.equal(fresh.sent.length, sentBefore);
  assert.equal(stale.sent.length, 2, '旧连接不应再握手一次');
});

test('stop 之后不再重连，也不再发出任何事件', () => {
  const { clock, events, client } = setup();
  client.start();
  FakeSocket.created[0]!.sink.onOpen();
  client.stop();
  const count = events.length;
  clock.advance(24 * 3600 * 1000);
  FakeSocket.created[0]!.sink.onClose(1006, '');
  FakeSocket.created[0]!.sink.onFrame(chatFrame('停用后'));
  assert.equal(FakeSocket.created.length, 1);
  assert.equal(events.length, count);
  assert.ok(FakeSocket.created[0]!.closed);
});

test('订阅被拒绝时连接保持在线但带出原因', () => {
  const { events, client } = setup();
  client.start();
  const socket = FakeSocket.created[0]!;
  socket.sink.onOpen();
  const rejected = new JceWriter().int(0, 17).bytes(1, new JceWriter().int(0, 904).finish()).finish();
  socket.sink.onFrame(rejected);
  const last = events.at(-1);
  assert.equal(last?.type, 'state');
  assert.equal(client.state, 'online');
  assert.match((last as { detail: string }).detail, /code 904/);
});

test('重复 start 不会建立第二条连接', () => {
  const { client } = setup();
  client.start();
  client.start();
  assert.equal(FakeSocket.created.length, 1);
});
