import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DoubleTap } from '../src/renderer/src/lib/double-tap.ts';

/** 手动时钟：定时器只在 advance 时触发。 */
function harness(windowMs = 300) {
  let now = 0;
  let sequence = 0;
  const pending = new Map<number, { at: number; task: () => void }>();
  const taps = new DoubleTap(windowMs, {
    setTimer: (task, delayMs) => {
      const id = ++sequence;
      pending.set(id, { at: now + delayMs, task });
      return id;
    },
    clearTimer: (handle) => {
      pending.delete(handle as number);
    },
  });
  const advance = (ms: number): void => {
    now += ms;
    for (const [id, timer] of [...pending.entries()]) {
      if (timer.at > now) continue;
      pending.delete(id);
      timer.task();
    }
  };
  return { taps, advance, get pending() { return pending.size; } };
}

test('单击：等过了双击窗口才执行', () => {
  const h = harness();
  const log: string[] = [];
  h.taps.tap('1', () => log.push('单1'), () => log.push('双1'));
  assert.deepEqual(log, []);
  assert.equal(h.taps.waiting, '1');
  h.advance(299);
  assert.deepEqual(log, []);
  h.advance(1);
  assert.deepEqual(log, ['单1']);
  assert.equal(h.taps.waiting, null);
  assert.equal(h.pending, 0);
});

test('连按两次同一个键：只执行双击，第一次的单击作废', () => {
  const h = harness();
  const log: string[] = [];
  h.taps.tap('1', () => log.push('单1'), () => log.push('双1'));
  h.advance(120);
  h.taps.tap('1', () => log.push('单1'), () => log.push('双1'));
  assert.deepEqual(log, ['双1']);
  h.advance(1000);
  assert.deepEqual(log, ['双1']);
  assert.equal(h.pending, 0);
});

test('隔得太久的两次按键是两次单击', () => {
  const h = harness();
  const log: string[] = [];
  h.taps.tap('1', () => log.push('单1'), () => log.push('双1'));
  h.advance(301);
  h.taps.tap('1', () => log.push('单1'), () => log.push('双1'));
  h.advance(300);
  assert.deepEqual(log, ['单1', '单1']);
});

test('按了别的键：上一个键的单击立刻执行，两个键互不拼成双击', () => {
  const h = harness();
  const log: string[] = [];
  h.taps.tap('1', () => log.push('单1'), () => log.push('双1'));
  h.advance(50);
  h.taps.tap('2', () => log.push('单2'), () => log.push('双2'));
  assert.deepEqual(log, ['单1']);
  h.taps.tap('2', () => log.push('单2'), () => log.push('双2'));
  assert.deepEqual(log, ['单1', '双2']);
  assert.equal(h.pending, 0);
});

test('cancel 丢掉还在等的单击', () => {
  const h = harness();
  const log: string[] = [];
  h.taps.tap('1', () => log.push('单1'), () => log.push('双1'));
  h.taps.cancel();
  assert.equal(h.taps.waiting, null);
  h.advance(1000);
  assert.deepEqual(log, []);
});
