import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LanePool } from '../src/renderer/src/lib/lanes.ts';

test('同一泳道在上一条弹幕完全进入画面前不会被再次分配', () => {
  const lanes = new LanePool();
  lanes.resize(2);
  assert.equal(lanes.size, 2);
  assert.equal(lanes.acquire(1000, 1500), 0);
  assert.equal(lanes.acquire(1200, 1500), 1);
  assert.equal(lanes.acquire(1300, 1500), -1);
  assert.equal(lanes.acquire(2499, 1500), -1);
  assert.equal(lanes.acquire(2500, 1500), 0);
});

test('优先使用空置最久的泳道', () => {
  const lanes = new LanePool();
  lanes.resize(3);
  assert.equal(lanes.acquire(0, 1000), 0);
  assert.equal(lanes.acquire(0, 1000), 1);
  assert.equal(lanes.acquire(0, 1000), 2);
  assert.equal(lanes.acquire(1500, 1000), 0);
  assert.equal(lanes.acquire(1600, 1000), 1);
});

test('缩放泳道数量并整体释放', () => {
  const lanes = new LanePool();
  assert.equal(lanes.acquire(0, 5000), -1);
  lanes.resize(1);
  assert.equal(lanes.acquire(0, 5000), 0);
  lanes.resize(4);
  assert.equal(lanes.acquire(0, 5000), 1);
  lanes.clear();
  assert.equal(lanes.acquire(0, 5000), 0);
  lanes.resize(0);
  assert.equal(lanes.size, 0);
  assert.equal(lanes.acquire(100_000, 1), -1);
});
