import { ASSETS } from '../lib/assets.js';
// 씨앗이 고정된 난수로 만든 가짜 시세
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export function fakeHist(ids, nowMs, n = 720) {
  const end = Math.floor(nowMs / 3600000), out = {};
  ids.forEach((id, k) => {
    const r = rng(k + 7), a = ASSETS.find((x) => x.id === id); let px = { BTC: 45000, HYPE: 64, NVDA: 140, SPY: 730, SKHYNIX: 900 }[id] ?? 100, oi = 1e9 / px;
    const bars = [], bn = [], by = [], gt = [], liq = [];
    for (let i = 0; i < n; i++) {
      const o = px, c = o * (1 + (r() - 0.5) * 0.02), h = Math.max(o, c) * (1 + r() * 0.004), l = Math.min(o, c) * (1 - r() * 0.004), v = (oi * (0.03 + r() * 0.1));
      bars.push([end - n + 1 + i, o, h, l, c, v, (o + c) / 2]); px = c; oi *= 1 + (r() - 0.49) * 0.02;
      bn.push(oi); by.push(oi * 0.3); gt.push(oi * 0.35);
      liq.push([Math.round(Math.max(0, o - l) / o * 2e7 * r()), Math.round(Math.max(0, h - o) / o * 2e7 * r())]);
    }
    const v = (q, f8) => ({ oi: q, usd: q * px, f8, px, chg: 1.2 });
    out[id] = { id, bars, oi: { binance: bn, bybit: by, gate: gt }, liq, venues: { binance: v(oi, 0.01), bybit: v(oi * 0.3, 0.008), gate: v(oi * 0.35, 0.012), okx: v(oi * 0.27, 0.005), bitget: v(oi * 0.16, null), hyperliquid: { ...v(oi * 0.2, 0.004), px: a.hlScale ? px * 10 : px, oi: a.hlScale ? (oi * 0.2) / 10 : oi * 0.2, lev: 20 } } };
  });
  return out;
}
export const occText = (sym, list) => ['', '\t\tSeries/contract\t\tStrike\t\t\tOpen Interest', 'ProductSymbol\tyear\tMonth\tDay\tInteger\tDec\tC/P\tCall\tPut\tPosition Limit', ...list.map(([s, y, m, d, k, c, p]) => [s, y, m, d, Math.floor(k), String(Math.round((k % 1) * 1000)).padStart(3, '0'), 'C P', c, p, 25000000].join('\t'))].join('\n');

// 가짜 시장: 가격은 무작위로 움직이고, drift를 주면 추정 청산 쏠림(short5pct-long5pct)이 가리키는 쪽으로만 밀린다.
export function world({ assets = 20, hours = 720, drift = 0, common = 0.6, seed = 1 } = {}) {
  let s = seed * 7919 + 13; const u = () => (s = (s * 48271) % 2147483647) / 2147483647, z = () => Math.sqrt(-2 * Math.log(u() || 1e-9)) * Math.cos(2 * Math.PI * u());
  const T0 = 498700, bars = {}, rows = [], mk = Array.from({ length: hours }, z);
  for (let a = 0; a < assets; a++) {
    const id = 'A' + a, b = [], lean = []; let p = 100, to = z();
    for (let h = 0; h < hours; h++) {
      to = 0.97 * to + 0.24 * z(); lean.push(Math.tanh(to));
      const o = p; p *= Math.exp(0.006 * (common * mk[h] + Math.sqrt(1 - common ** 2) * z() + drift * lean[Math.max(0, h - 1)]));
      const w = 0.004 * Math.abs(z()); b.push([T0 + h, o, Math.max(o, p) * (1 + w), Math.min(o, p) * (1 - w), p]);
    }
    bars[id] = b;
    for (let h = 0; h < hours; h++) { const px = b[h][4]; rows.push({ t: new Date((T0 + h + 0.5) * 36e5).toISOString().slice(0, 16) + 'Z', id, price: px, nearBelowPx: px * (0.99 - 0.04 * u()), nearAbovePx: px * (1.01 + 0.04 * u()), short5pctUsd: 1 + lean[h], long5pctUsd: 1 - lean[h], hlNearBelowPx: px * 0.95, hlNearAbovePx: px * 1.06, hlShort10Usd: 1 + u(), hlLong10Usd: 1 + u(), weekMaxPain: a < 5 ? 100 : null, putWall45d: a < 5 ? 90 : null, callWall45d: a < 5 ? 110 : null }); }
  }
  return { rows, bars, now: (T0 + hours) * 36e5 };
}
