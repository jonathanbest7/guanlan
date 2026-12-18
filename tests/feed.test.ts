import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FeedKind, FeedLine, FeedPlan } from '../src/shared/contract.ts';
import { FeedRunner, type FeedHooks, type FeedPort, type FeedStatus, type FeedVideo } from '../src/renderer/src/lib/feed.ts';

/** 手动时钟：定时器只在 advance 时触发，用来确定性地驱动重试与巡检。 */
class ManualClock {
  now = 0;
  #sequence = 0;
  #pending = new Map<number, { at: number; callback: () => void }>();

  setTimer = (callback: () => void, delayMs: number): unknown => {
    const id = ++this.#sequence;
    this.#pending.set(id, { at: this.now + delayMs, callback });
    return id;
  };

  clearTimer = (handle: unknown): void => {
    this.#pending.delete(handle as number);
  };

  get pending(): number {
    return this.#pending.size;
  }

  async advance(ms: number): Promise<void> {
    const target = this.now + ms;
    for (;;) {
      const due = [...this.#pending.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.#pending.delete(due[0]);
      this.now = due[1].at;
      due[1].callback();
      await settle();
    }
    this.now = target;
    await settle();
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** 画面在走时播放进度跟着时钟走；停下后进度冻结在原地。 */
class FakeVideo implements FeedVideo {
  #clock: ManualClock;
  #frozen = 0;
  #streaming = false;
  stale = 0;

  constructor(clock: ManualClock) {
    this.#clock = clock;
  }

  get currentTime(): number {
    if (this.stale > 0) return this.stale;
    return this.#streaming ? this.#clock.now / 1000 : this.#frozen;
  }

  set streaming(value: boolean) {
    if (!value) this.#frozen = this.#clock.now / 1000;
    this.#streaming = value;
  }

  play(): Promise<void> {
    return Promise.resolve();
  }
}

type Attached = { line: FeedLine; hooks: FeedHooks; disposed: boolean };

const line = (kind: FeedKind, host: string, index: number): FeedLine => ({
  kind,
  cdn: `${kind.toUpperCase()}${index}`,
  priority: -index,
  root: `https://${host}/src`,
  suffix: kind,
  stream: String(index),
  seed: 'seed',
  wsTime: '6b2387b6',
  fs: 'bgct',
});
const address = (item: FeedLine | undefined): string => (item ? `${item.root}/${item.stream}.${item.suffix}` : '');
const FLV = [line('flv', 'a', 0), line('flv', 'b', 1)];

const plan = (live = true, lines: FeedLine[] = FLV): FeedPlan => ({
  roomId: '100',
  live,
  bitrate: 0,
  lines,
  qualities: [],
  resolvedAt: 0,
});

function setup(resolve: () => Promise<FeedPlan>) {
  const clock = new ManualClock();
  const video = new FakeVideo(clock);
  const attached: Attached[] = [];
  const statuses: FeedStatus[] = [];
  const bitrates: number[] = [];
  // 探测时发现没有当前清晰度的线路
  const missing = new Set<string>();
  const probed: string[] = [];
  const port: FeedPort = {
    resolve: async (_roomId, bitrate) => {
      bitrates.push(bitrate);
      return resolve();
    },
    attach: (_video, chosen, hooks, _bitrate) => {
      const item: Attached = { line: chosen, hooks, disposed: false };
      attached.push(item);
      return {
        dispose: () => {
          item.disposed = true;
        },
      };
    },
    hold: async () => {},
    available: async (chosen) => {
      probed.push(address(chosen));
      return !missing.has(address(chosen));
    },
    now: () => clock.now,
    // 固定 0.5 让退避时长恰好等于基准值
    random: () => 0.5,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  };
  const runner = new FeedRunner('100', video, port, (status) => statuses.push(status));
  const last = (): FeedStatus => {
    const status = statuses[statuses.length - 1];
    assert.ok(status, '应当至少上报过一次状态');
    return status;
  };
  const connection = (index: number): Attached => {
    const item = attached[index];
    assert.ok(item, `第 ${index + 1} 次建连应当已经发生`);
    return item;
  };
  const retrySeconds = (): number => {
    const seconds = last().note.match(/(\d+) 秒后重试/)?.[1];
    assert.ok(seconds, `状态里应当带着重试秒数：${last().note}`);
    return Number(seconds);
  };
  return { runner, clock, video, attached, statuses, bitrates, missing, probed, last, connection, retrySeconds };
}

test('在线房间先连第一条线路，画面开始走后进入播放状态', async () => {
  const { runner, clock, video, attached, last } = setup(async () => plan());
  runner.start();
  await settle();
  assert.equal(attached.length, 1);
  assert.equal(address(attached[0]?.line), 'https://a/src/0.flv');
  assert.equal(last().phase, 'connecting');
  assert.equal(last().cdn, 'FLV0·FLV');

  video.streaming = true;
  await clock.advance(2000);
  assert.equal(last().phase, 'playing');
  assert.equal(runner.status.note, '');

  runner.dispose();
  assert.ok(attached.every((item) => item.disposed));
  assert.equal(clock.pending, 0);
});

test('新流把时间轴重置到更小的值也算作画面在走', async () => {
  const { runner, clock, video, last } = setup(async () => plan());
  video.stale = 3600;
  runner.start();
  await settle();
  await clock.advance(6000);
  assert.equal(last().phase, 'connecting');

  video.stale = 0;
  video.streaming = true;
  await clock.advance(2000);
  assert.equal(last().phase, 'playing');
  runner.dispose();
});

test('主播未开播时每分钟重新解析一次，不建立连接', async () => {
  let checks = 0;
  const { runner, clock, attached, last } = setup(async () => {
    checks += 1;
    return plan(false);
  });
  runner.start();
  await settle();
  assert.equal(last().phase, 'offline');
  assert.match(last().note, /未开播/);

  await clock.advance(60_000);
  assert.equal(checks, 2);
  assert.equal(attached.length, 0);
  runner.dispose();
});

test('建连后立刻报错不算故障：不等待，直接换下一条线路', async () => {
  const { runner, clock, attached, last, connection } = setup(async () => plan());
  runner.start();
  await settle();
  // 两条线路各快速试一次
  for (const round of [0, 1]) {
    connection(round).hooks.onError('NetworkError：NetworkStatusCodeInvalid');
    assert.equal(last().phase, 'failed');
    assert.match(last().note, /NetworkStatusCodeInvalid，换线路重试/);
    await clock.advance(0);
  }
  assert.equal(attached.length, 3);
  assert.equal(address(connection(0).line), 'https://a/src/0.flv');
  assert.equal(address(connection(1).line), 'https://b/src/1.flv');
  assert.equal(address(connection(2).line), 'https://a/src/0.flv');
  assert.ok(connection(0).disposed && connection(1).disposed);

  // 所有线路都秒失败之后才进入退避
  connection(2).hooks.onError('NetworkError：NetworkStatusCodeInvalid');
  assert.match(last().note, /NetworkStatusCodeInvalid，10 秒后重试/);
  await clock.advance(9999);
  assert.equal(attached.length, 3);
  await clock.advance(1);
  assert.equal(attached.length, 4);
  runner.dispose();
});

test('播放中途断开按指数退避，退避最长五分钟', async () => {
  const { runner, clock, video, connection, retrySeconds } = setup(async () => plan());
  video.streaming = true;
  runner.start();
  await settle();
  const expected = [10, 20, 40, 80, 160, 300, 300];
  for (const [round, seconds] of expected.entries()) {
    await clock.advance(5000);
    connection(round).hooks.onError('x');
    assert.equal(retrySeconds(), seconds);
    await clock.advance(seconds * 1000);
  }
  runner.dispose();
});

test('没有首选线路时即使过了秒失败窗口也每次换线', async () => {
  const { runner, clock, connection, retrySeconds } = setup(async () => plan());
  runner.start();
  await settle();
  await clock.advance(5000);
  connection(0).hooks.onError('x');
  assert.equal(retrySeconds(), 10);
  await clock.advance(10_000);
  assert.equal(address(connection(1).line), 'https://b/src/1.flv');
  runner.dispose();
});

test('线路解析失败同样进入退避', async () => {
  let attempts = 0;
  const { runner, clock, attached, last } = setup(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('虎牙房间接口返回 500');
    return plan();
  });
  runner.start();
  await settle();
  assert.equal(last().phase, 'failed');
  assert.match(last().note, /线路解析失败：虎牙房间接口返回 500，10 秒后重试/);
  assert.equal(attached.length, 0);

  await clock.advance(10_000);
  assert.equal(attached.length, 1);
  runner.dispose();
});

test('连接后一直没有画面，八秒后判定失败', async () => {
  const { runner, clock, attached, last, connection } = setup(async () => plan());
  runner.start();
  await settle();
  await clock.advance(7999);
  assert.equal(last().phase, 'connecting');
  await clock.advance(1);
  assert.equal(last().phase, 'failed');
  assert.match(last().note, /连接后一直没有画面/);
  assert.ok(connection(0).disposed);
  assert.equal(attached.length, 1);
  runner.dispose();
});

test('播放中画面冻结：先提示缓冲，再判定卡住', async () => {
  const { runner, clock, video, last, connection } = setup(async () => plan());
  runner.start();
  await settle();
  video.streaming = true;
  await clock.advance(6000);
  assert.equal(last().phase, 'playing');

  video.streaming = false;
  await clock.advance(4000);
  assert.equal(last().phase, 'stalled');
  assert.equal(last().note, '缓冲中');
  await clock.advance(4000);
  assert.equal(last().phase, 'failed');
  assert.match(last().note, /画面卡住/);
  assert.ok(connection(0).disposed);
  runner.dispose();
});

test('play() 一直挂着不起播时，看门狗照样判定没有画面', async () => {
  const { runner, clock, video, last, connection } = setup(async () => plan(true, [line('hls', 'h', 2)]));
  video.play = () => new Promise<void>(() => {});
  runner.start();
  await settle();
  await clock.advance(30_000);
  assert.equal(last().phase, 'failed');
  assert.match(last().note, /连接后一直没有画面/);
  assert.ok(connection(0).disposed);
  runner.dispose();
  assert.equal(clock.pending, 0);
});

test('画面走走停停：半分钟里走的不到一半就判定失败，换线重连', async () => {
  const { runner, clock, video, attached, last, connection, retrySeconds } = setup(async () => plan());
  runner.start();
  await settle();
  // 每 6 秒只走 1 秒：单次停顿够不着卡住的判定线，凑起来又几乎没看
  for (let cycle = 1; cycle <= 5; cycle += 1) {
    video.stale = cycle;
    await clock.advance(6000);
  }
  await clock.advance(3000);
  assert.match(last().note, /画面走走停停，10 秒后重试/);
  assert.equal(retrySeconds(), 10);
  await clock.advance(10_000);
  assert.equal(attached.length, 2);
  assert.equal(address(connection(1).line), 'https://b/src/1.flv');
  runner.dispose();
});

test('实际看满三十秒才算线路稳住：走得慢的流不会成为首选', async () => {
  const { runner, clock, video, connection, retrySeconds } = setup(async () => plan());
  runner.start();
  await settle();
  // 每 5 秒走 3 秒：过得去走走停停的判定，但半分钟里实际只看了二十来秒
  video.stale = 3;
  for (let cycle = 2; cycle <= 8; cycle += 1) {
    await clock.advance(5000);
    video.stale = cycle * 3;
  }
  connection(0).hooks.onError('x');
  assert.equal(retrySeconds(), 10);
  await clock.advance(10_000);
  assert.equal(address(connection(1).line), 'https://b/src/1.flv');
  runner.dispose();
});

test('FLV 播放几秒就自行结束：一分钟内不再碰 FLV，直接切到 HLS，中间不试其它 FLV', async () => {
  const lines = [line('flv', 'a', 0), line('flv', 'b', 1), line('hls', 'c', 2)];
  const { runner, clock, video, attached, last, connection, retrySeconds } = setup(async () => plan(true, lines));
  video.streaming = true;
  runner.start();
  await settle();

  await clock.advance(6000);
  connection(0).hooks.onEnded();
  assert.match(last().note, /节点只给了开头几秒，换线路重试/);
  await clock.advance(0);
  assert.equal(attached.length, 2);
  assert.equal(connection(1).line.kind, 'hls');
  assert.equal(last().cdn, 'HLS2·HLS');

  // 停用期内 HLS 断开，FLV 还在停用中，仍然回到 HLS
  await clock.advance(35_000);
  connection(1).hooks.onError('x');
  assert.equal(retrySeconds(), 10);
  await clock.advance(10_000);
  assert.equal(address(connection(2).line), 'https://c/src/2.hls');

  runner.dispose();
});

test('停用期过后重新回到 FLV', async () => {
  const lines = [line('flv', 'a', 0), line('flv', 'b', 1), line('hls', 'c', 2)];
  const { runner, clock, video, attached, connection, retrySeconds } = setup(async () => plan(true, lines));
  video.streaming = true;
  runner.start();
  await settle();
  await clock.advance(6000);
  connection(0).hooks.onEnded();
  await clock.advance(0);
  assert.equal(connection(1).line.kind, 'hls');

  // 一分钟之后 FLV 重新可选，即使 HLS 已经播稳也排在它前面
  await clock.advance(50_000);
  connection(1).hooks.onError('x');
  assert.equal(retrySeconds(), 10);
  await clock.advance(10_000);
  assert.equal(attached.length, 3);
  assert.equal(address(connection(2).line), 'https://a/src/0.flv');

  runner.dispose();
});

test('只有 FLV 的房间提前结束后不马上轮换，退避后再试', async () => {
  const { runner, clock, video, attached, last, connection, retrySeconds } = setup(async () => plan(true, FLV));
  video.streaming = true;
  runner.start();
  await settle();
  await clock.advance(6000);
  connection(0).hooks.onEnded();
  await clock.advance(0);
  assert.equal(attached.length, 1);
  assert.equal(retrySeconds(), 10);
  assert.match(last().note, /节点暂时只给了开头几秒/);

  // 退避结束时停用期还没过，继续退避
  await clock.advance(10_000);
  assert.equal(attached.length, 1);
  assert.equal(retrySeconds(), 20);

  // 手动重载清空停用期，重新从第一条 FLV 试起
  runner.restart();
  await settle();
  assert.equal(attached.length, 2);
  assert.equal(address(connection(1).line), 'https://a/src/0.flv');
  runner.dispose();
});

test('预览窗口结束得比第一次巡检还早时，同样按提前结束处理', async () => {
  const lines = [...FLV, line('hls', 'c', 2)];
  const { runner, clock, attached, connection } = setup(async () => plan(true, lines));
  runner.start();
  await settle();
  await clock.advance(800);
  connection(0).hooks.onEnded();
  await clock.advance(0);
  assert.equal(attached.length, 2);
  assert.equal(connection(1).line.kind, 'hls');
  runner.dispose();
});

test('稳定半分钟后线路成为首选：之后的重试先回到它', async () => {
  const { runner, clock, video, connection, retrySeconds } = setup(async () => plan());
  video.streaming = true;
  runner.start();
  await settle();
  await clock.advance(35_000);
  connection(0).hooks.onError('x');
  assert.equal(retrySeconds(), 10);
  await clock.advance(15_000);
  assert.equal(address(connection(1).line), 'https://a/src/0.flv');

  // 连续断开才换线路
  connection(1).hooks.onError('x');
  await clock.advance(25_000);
  assert.equal(address(connection(2).line), 'https://b/src/1.flv');

  await clock.advance(35_000);
  connection(2).hooks.onError('x');
  assert.equal(retrySeconds(), 10);
  await clock.advance(10_000);
  assert.equal(address(connection(3).line), 'https://b/src/1.flv');
  runner.dispose();
});

test('切换清晰度带上新的码率重连，码率不变时不动作', async () => {
  const { runner, attached, bitrates, connection } = setup(async () => plan());
  runner.start();
  await settle();
  runner.setBitrate(0);
  await settle();
  assert.equal(attached.length, 1);

  runner.setBitrate(2000);
  await settle();
  assert.equal(attached.length, 2);
  assert.deepEqual(bitrates, [0, 2000]);
  assert.ok(connection(0).disposed);
  runner.dispose();
});

test('手动重载清空线路记忆与退避', async () => {
  const { runner, clock, video, last, connection, retrySeconds } = setup(async () => plan());
  video.streaming = true;
  runner.start();
  await settle();
  await clock.advance(5000);
  connection(0).hooks.onError('x');
  await clock.advance(15_000);
  connection(1).hooks.onError('x');
  assert.equal(retrySeconds(), 20);

  runner.restart();
  await settle();
  assert.equal(address(connection(2).line), 'https://a/src/0.flv');
  assert.equal(last().phase, 'connecting');
  await clock.advance(5000);
  connection(2).hooks.onError('x');
  assert.equal(retrySeconds(), 10);
  runner.dispose();
});

test('重载后旧连接迟到的错误被忽略', async () => {
  const { runner, clock, statuses, last, connection } = setup(async () => plan());
  runner.start();
  await settle();
  const stale = connection(0).hooks;
  runner.restart();
  await settle();
  const before = statuses.length;
  stale.onError('迟到的错误');
  stale.onEnded();
  assert.equal(statuses.length, before);
  assert.equal(last().phase, 'connecting');
  runner.dispose();
  assert.equal(clock.pending, 0);
});

test('销毁后不再建连，也不再有状态输出', async () => {
  let release: (value: FeedPlan) => void = () => {};
  const { runner, clock, attached, statuses } = setup(() => new Promise<FeedPlan>((resolve) => (release = resolve)));
  runner.start();
  await settle();
  runner.dispose();
  const before = statuses.length;
  release(plan());
  await settle();
  await clock.advance(120_000);
  assert.equal(attached.length, 0);
  assert.equal(statuses.length, before);
  assert.equal(clock.pending, 0);
});

test('HLS 起播慢不算卡住，播放中停住也多等一会儿', async () => {
  const { runner, clock, video, last } = setup(async () => plan(true, [line('hls', 'h', 2)]));
  runner.start();
  await settle();
  // FLV 下八秒没画面就会重连
  await clock.advance(12_000);
  assert.equal(last().phase, 'connecting');

  video.streaming = true;
  await clock.advance(2000);
  assert.equal(last().phase, 'playing');

  video.streaming = false;
  await clock.advance(10_000);
  assert.equal(last().phase, 'stalled');
  await clock.advance(7_000);
  assert.equal(last().phase, 'failed');
  assert.ok(last().note.startsWith('画面卡住'));
  runner.dispose();
  assert.equal(clock.pending, 0);
});

test('HLS 建连后立刻报错也按退避重试，不立刻重来', async () => {
  const { runner, clock, attached, last, connection, retrySeconds } = setup(async () => plan(true, [line('hls', 'h', 2)]));
  runner.start();
  await settle();
  connection(0).hooks.onError('HTTP 403');
  assert.equal(last().phase, 'failed');
  assert.equal(retrySeconds(), 10);
  assert.equal(attached.length, 1);
  runner.dispose();
  assert.equal(clock.pending, 0);
});

test('HLS 线路本身不可用时马上换下一条，不按限流退避', async () => {
  const { runner, clock, attached, last, connection } = setup(async () => plan(true, [line('hls', 'h', 2), line('hls', 'h', 3)]));
  runner.start();
  await settle();
  connection(0).hooks.onError('HTTP 404', true);
  assert.equal(last().phase, 'failed');
  assert.ok(last().note.endsWith('换线路重试'));
  await clock.advance(0);
  assert.equal(attached.length, 2);
  assert.equal(address(connection(1).line), 'https://h/src/3.hls');
  runner.dispose();
  assert.equal(clock.pending, 0);
});

test('探测到线路没有当前清晰度时跳过它，直接连下一条', async () => {
  const { runner, clock, attached, missing, connection } = setup(async () => plan());
  missing.add('https://a/src/0.flv');
  runner.start();
  await settle();
  assert.equal(attached.length, 1);
  assert.equal(address(connection(0).line), 'https://b/src/1.flv');
  runner.dispose();
  assert.equal(clock.pending, 0);
});

test('所有 FLV 线路都没有当前清晰度时落到 HLS', async () => {
  const { runner, clock, attached, missing, connection } = setup(async () => plan(true, [...FLV, line('hls', 'h', 2)]));
  missing.add('https://a/src/0.flv');
  missing.add('https://b/src/1.flv');
  runner.start();
  await settle();
  assert.equal(attached.length, 1);
  assert.equal(connection(0).line.kind, 'hls');
  runner.dispose();
  assert.equal(clock.pending, 0);
});

test('全部线路都探不到时按原顺序硬连', async () => {
  const { runner, clock, attached, missing, connection } = setup(async () => plan());
  missing.add('https://a/src/0.flv');
  missing.add('https://b/src/1.flv');
  runner.start();
  await settle();
  assert.equal(attached.length, 1);
  assert.equal(address(connection(0).line), 'https://a/src/0.flv');
  runner.dispose();
  assert.equal(clock.pending, 0);
});

test('首选线路在当前清晰度下播过，重连时不再探测', async () => {
  const { runner, clock, video, attached, missing, probed, connection, retrySeconds } = setup(async () => plan());
  missing.add('https://a/src/0.flv');
  video.streaming = true;
  runner.start();
  await settle();
  assert.deepEqual(probed, ['https://a/src/0.flv', 'https://b/src/1.flv']);
  await clock.advance(35_000);
  connection(0).hooks.onError('x');
  assert.equal(retrySeconds(), 10);
  await clock.advance(10_000);
  assert.equal(attached.length, 2);
  assert.equal(address(connection(1).line), 'https://b/src/1.flv');
  assert.equal(probed.length, 2);
  runner.dispose();
});

test('探测结果只在连续换线期间有效：退避之后线路有了清晰度就会被重新选上', async () => {
  const { runner, clock, attached, missing, probed, connection, retrySeconds } = setup(async () => plan());
  const first = 'https://a/src/0.flv';
  const second = 'https://b/src/1.flv';
  missing.add(first);
  runner.start();
  await settle();
  // 这一轮里换线不再回头探第一条
  connection(0).hooks.onError('x');
  await clock.advance(0);
  connection(1).hooks.onError('x');
  await clock.advance(0);
  connection(2).hooks.onError('x');
  assert.equal(retrySeconds(), 10);
  assert.deepEqual(probed, [first, second, second, second]);
  assert.ok(attached.every((item) => address(item.line) === second));

  missing.delete(first);
  await clock.advance(10_000);
  connection(3).hooks.onError('x');
  await clock.advance(0);
  assert.equal(address(connection(4).line), first);
  assert.equal(probed.filter((item) => item === first).length, 2);
  runner.dispose();
});

test('切换清晰度后首选与探测结果作废，从头重新探测', async () => {
  const { runner, clock, video, attached, missing, probed, connection } = setup(async () => plan());
  const first = 'https://a/src/0.flv';
  const second = 'https://b/src/1.flv';
  missing.add(first);
  video.streaming = true;
  runner.start();
  await settle();
  await clock.advance(35_000);

  // 新档位下第一条线路有了
  missing.delete(first);
  runner.setBitrate(2000);
  await settle();
  assert.equal(attached.length, 2);
  assert.equal(address(connection(1).line), first);
  assert.deepEqual(probed, [first, second, first]);
  runner.dispose();
});

test('线路返回无效状态码时，即使已经过了快速失败的窗口也马上换线', async () => {
  const { runner, clock, video, attached, last, connection } = setup(async () => plan());
  runner.start();
  await settle();
  video.streaming = true;
  await clock.advance(11000);
  connection(0).hooks.onError('NetworkError：HttpStatusCodeInvalid', true);
  assert.ok(last().note.endsWith('换线路重试'));
  await clock.advance(0);
  assert.equal(attached.length, 2);
  assert.equal(address(connection(1).line), 'https://b/src/1.flv');
  runner.dispose();
  assert.equal(clock.pending, 0);
});
