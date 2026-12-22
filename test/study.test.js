import test from 'node:test';
import assert from 'node:assert/strict';
import { runStudy, parseHistory } from '../lib/study.js';
import { world } from './helpers.js';

const M = ['dir4', 'dir12', 'dir24', 'pull', 'bounce'], found = (r) => Object.entries(r.sources).flatMap(([k, v]) => M.filter((m) => v[m]?.verdict === '효과 있음').map((m) => `${k}.${m}`));
test('효과가 없는 시장에서는 "효과 있음"이 거의 나오지 않는다', () => {
  let n = 0; for (let i = 1; i <= 40; i++) n += found(runStudy(world({ seed: i }))).length;
  assert.ok(n <= 40 * 20 * 0.04, `800번 중 ${n}번`);
});
test('고정된 가격대(맥스페인)가 맞는 것처럼 보이는 착시가 없다', () => {
  const v = Array.from({ length: 60 }, (_, i) => runStudy(world({ seed: 100 + i, assets: 8 })).sources.maxPain.dir24.value), m = v.reduce((a, b) => a + b, 0) / v.length;
  assert.ok(Math.abs(m) < 0.12, `평균 ${m.toFixed(3)}`);
});
test('심어 둔 효과는 찾아내고, 관계없는 기록에는 번지지 않는다', () => {
  const r = runStudy(world({ seed: 3, drift: 0.25 })), f = found(r);
  assert.ok(f.includes('est.dir12') && r.sources.est.dir12.value > 0); assert.ok(!f.some((x) => x.startsWith('walls') || x.startsWith('whales')), f.join());
  const back = runStudy(world({ seed: 3, drift: -0.25 })); assert.ok(back.sources.est.dir12.value < 0);
});
test('20일이 안 되면 판정하지 않고, 기록이 없어도 멈추지 않는다', () => {
  assert.equal(runStudy(world({ hours: 300, drift: 0.25 })).sources.est.dir12.verdict, '자료 부족');
  const r = runStudy({ rows: [], bars: {}, now: 0 }); assert.deepEqual(Object.keys(r.sources), ['est', 'whales', 'walls', 'maxPain']); assert.equal(r.sources.est.n, 0);
});
test('미국 옵션은 하루 한 줄 기록으로 함께 센다', () => {
  const w = world({ assets: 6 }), us = { A5: w.rows.filter((r) => r.id === 'A5' && r.t.slice(11, 13) === '10').map((r) => [r.t, r.price, 1, '2027-01-15', 101, 112, 91]) };
  const r = runStudy({ ...w, us }); assert.equal(r.sources.walls.assets, 6); assert.equal(runStudy(w).sources.walls.assets, 5);
});
test('항목이 늘기 전의 지난 줄도 읽는다', () => {
  const r = parseHistory('t,id,price,extra\n2026-12-22T05:59Z,BTC,44800\n2026-12-22T07:09Z,BTC,44900,7\n');
  assert.deepEqual(r.map((x) => [x.price, x.extra]), [[44800, null], [44900, 7]]);
});
