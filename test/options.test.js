import test from 'node:test';
import assert from 'node:assert/strict';
import { maxPain, greeks, parseDeribitName, fromDeribit, fromOcc, optionSummary, weeklies, walls, gexAt, gammaFlip } from '../lib/options.js';
import { occText } from './helpers.js';

test('맥스페인: 손으로 계산한 값과 같다', () => {
  // 100: 콜 0 + 풋(110:10*10)=100 · 110: 콜(100:10*10)=100 → 둘 다 100, 105: 콜 50 + 풋 50 = 100 … 콜이 두 배면 낮은 쪽으로 끌린다
  assert.equal(maxPain([{ k: 100, cOi: 20, pOi: 0 }, { k: 105, cOi: 0, pOi: 0 }, { k: 110, cOi: 0, pOi: 10 }]), 100);
  assert.equal(maxPain([{ k: 100, cOi: 10, pOi: 0 }, { k: 105, cOi: 0, pOi: 0 }, { k: 110, cOi: 0, pOi: 20 }]), 110);
});
test('델타·감마: 교과서 값', () => {
  const g = greeks(100, 100, 1, 0.2); // d1 = 0.1 → N(d1)=0.5398, φ/(Fσ√T)=0.019848
  assert.ok(Math.abs(g.cd - 0.5398) < 1e-3 && Math.abs(g.pd + 0.4602) < 1e-3 && Math.abs(g.gamma - 0.019848) < 1e-5);
  assert.equal(greeks(100, 100, 0, 0.2), null);
});
test('데리비트 이름 읽기(소수점 d 포함)', () => {
  assert.deepEqual(parseDeribitName('HYPE_USDC-1JAN27-52d5-P'), { base: 'HYPE_USDC', ts: Date.UTC(2027, 0, 1, 8), expiry: '2027-01-01', k: 52.5, side: 'P' });
  assert.equal(parseDeribitName('BTC-PERPETUAL'), null);
});
test('데리비트 목록 → 만기별 표', () => {
  const b = (n, oi) => ({ instrument_name: n, open_interest: oi, mark_iv: 60, mark_price: 0.01, underlying_price: 45000 });
  const e = fromDeribit([b('BTC-25DEC26-45000-C', 3), b('BTC-25DEC26-45000-P', 2), b('BTC-26MAR27-50000-C', 1), b('ETH-25DEC26-1500-C', 9)], 'BTC');
  assert.equal(e.length, 2); assert.deepEqual([e[0].rows[0].cOi, e[0].rows[0].pOi, e[0].rows[0].cPx], [3, 2, 450]);
});
test('OCC 표 읽기: 변형 상품은 빼고 소수 행사가를 살린다', () => {
  const t = occText('NVDA', [['NVDA', 2026, 12, 24, 140, 10, 20], ['NVDA', 2026, 12, 24, 142.5, 5, 6], ['1NVDA', 2026, 12, 24, 140, 999, 999]]);
  const e = fromOcc(t, 'NVDA'); assert.equal(e.length, 1); assert.deepEqual(e[0].rows, [{ k: 140, cOi: 10, pOi: 20 }, { k: 142.5, cOi: 5, pOi: 6 }]);
  assert.throws(() => fromOcc('No data exists for XYZ symbol', 'XYZ'), /OCC/);
});
test('주간 만기: 금요일이 휴장이면 목요일 만기', () => {
  const E = (d) => ({ expiry: d, ts: Date.parse(d + 'T21:00:00Z'), rows: [{ k: 100, cOi: 1, pOi: 1 }] }), list = ['2026-12-23', '2026-12-24', '2026-12-28', '2026-12-31', '2027-01-08'].map(E);
  assert.deepEqual(weeklies(list).map((e) => e.expiry), ['2026-12-24', '2026-12-31', '2027-01-08']);
  assert.equal(optionSummary(list, 100, Date.UTC(2026, 11, 22), 'OCC').week.expiry, '2026-12-24');
  assert.equal(optionSummary(list, 100, Date.UTC(2026, 11, 24, 12), 'OCC').week.expiry, '2026-12-31'); // 하루도 안 남으면 다음 주
  assert.equal(optionSummary(list, 100, Date.UTC(2027, 1, 1), 'OCC'), null);
});
test('벽은 현재가 ±20% 안에서만 찾는다', () => assert.deepEqual(walls([{ k: 60, cOi: 0, pOi: 999 }, { k: 90, cOi: 0, pOi: 5 }, { k: 110, cOi: 7, pOi: 0 }, { k: 200, cOi: 999, pOi: 0 }], 100), { call: 110, put: 90 }));
test('감마: 콜만 있으면 양수, 풋만 있으면 음수, 섞이면 그 사이에 전환가', () => {
  const now = 0, mk = (rows) => [{ ts: 30 * 864e5, rows }];
  assert.ok(gexAt(mk([{ k: 100, cOi: 10, pOi: 0, iv: 50 }]), 100, now) > 0 && gexAt(mk([{ k: 100, cOi: 0, pOi: 10, iv: 50 }]), 100, now) < 0);
  const f = gammaFlip(mk([{ k: 90, cOi: 0, pOi: 10, iv: 50 }, { k: 110, cOi: 10, pOi: 0, iv: 50 }]), 100, now); assert.ok(f > 90 && f < 110);
});
