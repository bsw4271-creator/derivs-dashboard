import test from 'node:test';
import assert from 'node:assert/strict';
import { PROFILES, runModel, calibrate, venueRatio, spearman, partialSpearman } from '../lib/model.js';
import { modelBars, clusters, regime, hlMap, analyze } from '../lib/analyze.js';
import { byId } from '../lib/assets.js';
import { fakeHist } from './helpers.js';

const now = Date.UTC(2026, 11, 22, 1), hist = fakeHist(['BTC', 'NVDA', 'SPY'], now);
const sum = (a) => a.reduce((x, y) => x + y, 0);

test('레버리지 비중의 합은 1', () => { for (const p of Object.values(PROFILES)) assert.ok(Math.abs(sum(p.tiers.map((t) => t[1])) - 1) < 1e-9); });

test('매 시간 롱 합계 = 숏 합계 = OI (없던 물량이 생기지 않는다)', () => {
  const bars = modelBars(hist.BTC, hist.BTC.venues), r = runModel(bars, PROFILES.major, { keep: 200 });
  r.cols.forEach((c, i) => { const oi = bars[bars.length - 200 + i].oi; assert.ok(Math.abs(sum(c.L) / oi - 1) < 0.01); assert.ok(Math.abs(sum(c.S) / oi - 1) < 0.01); });
});

test('가격이 지나간 청산가는 지워진다', () => {
  const bars = modelBars(hist.BTC, hist.BTC.venues).slice(0, 400), last = { ...bars.at(-1) };
  last.l = last.c * 0.9; last.h = last.c * 1.1; bars.push(last);
  const r = runModel(bars, PROFILES.major);
  // 방금 새로 생긴 물량(50배 = 1.5% 거리)만 빼면 10% 안쪽 기존 물량은 모두 청산됐어야 한다
  assert.ok(r.hitL.at(-1) > 0 && r.hitS.at(-1) > 0);
  const before = runModel(bars.slice(0, -1), PROFILES.major), iLow = before.grid.index(last.l);
  assert.ok(r.hitL.at(-1) >= sum(Array.from(before.L).slice(iLow + 1)) * 0.999);
});

test('이력이 없는 거래소 몫만큼 크기를 키운다', () => {
  const v = hist.BTC.venues, b = modelBars(hist.BTC, v), known = v.binance.usd + v.bybit.usd + v.gate.usd, all = sum(Object.values(v).map((x) => x.usd));
  assert.ok(Math.abs(b.at(-1).oi / (sum(Object.values(hist.BTC.oi).map((a) => a.at(-1)))) - all / known) < 1e-6);
});

test('모델이 청산을 만든 장본인이면 신뢰도가 높고, 무작위면 0에 가깝다', () => {
  const bars = modelBars(hist.BTC, hist.BTC.venues), r = runModel(bars, PROFILES.major);
  const real = bars.map((b, i) => ({ ...b, liq: [r.hitL[i] * b.c * b.share * 0.05, r.hitS[i] * b.c * b.share * 0.05] })), c = calibrate(real, r);
  assert.ok(c.skill > 0.9); assert.ok(Math.abs(c.factor - 0.05) < 1e-6);
  const shuffled = bars.map((b, i) => ({ ...b, liq: [((i * 7919) % 997) + 1, ((i * 104729) % 991) + 1] }));
  assert.ok(Math.abs(calibrate(shuffled, r).skill) < 0.15);
});

test('거래소 차이 보정: OKX까지 합친 비율, 0.5~10배로 제한', () => {
  const b = (g, o) => ({ liq: [g, 0], liqOkx: [o, 0], share: 0.2, shareOkx: 0.2 });
  assert.equal(venueRatio(Array.from({ length: 10 }, () => b(1, 3))), 2);
  assert.equal(venueRatio(Array.from({ length: 10 }, () => b(0, 5))), 10);
  assert.equal(venueRatio(Array.from({ length: 3 }, () => b(1, 3))), null);
});

test('순위상관', () => { assert.ok(Math.abs(spearman([1, 2, 3, 4], [10, 20, 30, 40]) - 1) < 1e-9); assert.ok(Math.abs(partialSpearman([1, 2, 3, 4, 5], [1, 2, 3, 4, 5], [5, 1, 4, 2, 3])) > 0.99); });

test('구간은 방향에 맞고 서로 떨어져 있다', () => {
  const s = analyze(byId.NVDA, hist.NVDA, hist.NVDA.venues).summary, e = s.liqEst;
  for (const x of e.below) assert.ok(x.price < s.price && x.distPct >= -15.6); for (const x of e.above) assert.ok(x.price > s.price && x.distPct <= 15.6);
  for (const l of [e.below, e.above]) for (const x of l) for (const y of l) if (x !== y) assert.ok(Math.abs(x.price / y.price - 1) > 0.009);
  assert.ok(e.within[2].longUsd <= e.within[5].longUsd && e.within[5].longUsd <= e.within[10].longUsd);
  assert.equal(clusters({ n: 10, step: 0.002, price: (i) => 100 + i }, new Float64Array(10), 105, 1).length, 0);
});

test('가격·OI 흐름 구분', () => { assert.deepEqual([regime(2, 3), regime(2, -3), regime(-2, 3), regime(-2, -3), regime(0.1, 5), regime(null, 1)], ['long_build', 'short_cover', 'short_build', 'long_exit', 'quiet', null]); });

test('하이퍼리퀴드 실제 청산가 묶기', () => {
  const m = hlMap([[10, 90], [5, 90.2], [-8, 112], [-3, 95], [4, null], [2, 500]], 100, 40);
  assert.equal(m.below[0].usd, 1500); assert.equal(m.above[0].usd, 800); assert.equal(m.above.length, 1); // 숏인데 아래쪽인 값은 뺀다
  assert.equal(m.coverLongPct, 53); assert.equal(m.coverShortPct, 28);
});
