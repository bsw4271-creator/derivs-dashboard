import test from 'node:test';
import assert from 'node:assert/strict';
import { treemap, mapTiles, barCap, sparkPoints } from '../lib/layout.js';

const items = [6000, 2760, 936, 693, 541, 421, 250, 120, 50, 20, 1].map((v, i) => ({ id: i, v }));

test('트리맵: 넓이가 값에 비례하고 판을 빈틈없이 채우며 겹치지 않는다', () => {
  for (const [W, H] of [[358, 300], [1208, 340]]) {
    const r = treemap(items, W, H), sum = items.reduce((s, d) => s + d.v, 0);
    assert.equal(r.length, items.length);
    for (const c of r) {
      assert.ok(Math.abs((c.w * c.h) / (W * H) - c.item.v / sum) < 1e-9);
      assert.ok(c.x >= -1e-6 && c.y >= -1e-6 && c.x + c.w <= W + 1e-6 && c.y + c.h <= H + 1e-6);
    }
    for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
      const a = r[i], b = r[j], ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert.ok(ox < 1e-6 || oy < 1e-6);
    }
  }
  assert.deepEqual(treemap([], 100, 100), []);
  assert.deepEqual(treemap([{ v: 0 }, { v: null }], 100, 100), []);
});

test('지도: 좁은 칸은 하나로 묶고 빠뜨리지 않는다', () => {
  for (const [W, H] of [[328, 320], [358, 320], [1208, 340]]) {
    const r = mapTiles(items, W, H), rest = r.filter((c) => c.item.rest);
    assert.equal(rest.length, 1); assert.ok(rest[0].item.rest.length >= 2);
    assert.equal(r.length - 1 + rest[0].item.rest.length, items.length);
    for (const c of r) if (!c.item.rest) assert.ok(Math.min(c.w, c.h) >= 36);
  }
  assert.equal(mapTiles(items.slice(0, 2), 358, 300).some((c) => c.item.rest), false);
  assert.deepEqual(mapTiles([], 358, 300), []);
});

test('청산 막대 눈금: 혼자 튀는 값이 있을 때만 낮춘다', () => {
  const calm = Array.from({ length: 168 }, (_, i) => 100 + (i % 10));
  assert.equal(barCap(calm), 109);
  const spike = [...calm]; spike[40] = 9000;
  assert.ok(barCap(spike) < 9000 && barCap(spike) >= 109);
  const few = Array(336).fill(0); [1600, 228, 60, 40, 30, 30, 20, 20, 10].forEach((v, i) => { few[i * 9] = v; });
  assert.ok(few.filter((v) => v > barCap(few)).length <= 3); // 드문드문한 종목에서 대부분이 잘리지 않게
  assert.equal(barCap([]), 1);
  assert.equal(barCap([0, 5, 0]), 5);
});

test('7일 추세선: 마지막 값을 남기고 간격을 지킨다', () => {
  const bars = Array.from({ length: 720 }, (_, i) => [i, 0, 0, 0, i]), p = sparkPoints(bars);
  assert.equal(p.length, 43); assert.equal(p.at(-1), 719); assert.equal(p[0], 719 - 168);
  assert.deepEqual(sparkPoints(bars.slice(0, 1)), [0]);
});
