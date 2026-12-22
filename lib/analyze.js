// 정리된 원자료(assetHistory + currentBoard) → 화면과 봇이 쓰는 숫자
import { PROFILES, runModel, calibrate } from './model.js';
import { round } from './options.js';

const sum = (a) => a.reduce((x, y) => x + (y || 0), 0);

export function modelBars(hist, venues) {
  const names = Object.keys(hist.oi);
  if (!names.length) return null;
  // 이력이 없는 거래소(OKX·비트겟·하이퍼리퀴드) 몫만큼 키운다. 모양은 그대로, 크기만 전체에 맞춘다.
  const known = sum(names.map((v) => venues?.[v]?.usd)), all = sum(Object.values(venues ?? {}).map((v) => v?.usd));
  const scale = known > 0 && all > known ? all / known : 1;
  const cv = hist.oi[hist.candleVenue], shareOkx = all > 0 ? (venues?.okx?.usd ?? 0) / all : 0;
  return hist.bars.map((b, i) => {
    const base = sum(names.map((v) => hist.oi[v][i])), total = base * scale;
    return { t: b[0], o: b[1], h: b[2], l: b[3], c: b[4], p: b[6] || b[4], turn: b[5] / (cv?.[i] || base), oi: total, share: hist.oi.gate ? hist.oi.gate[i] / total : 0, liq: hist.oi.gate ? hist.liq[i] : null, shareOkx, liqOkx: hist.liqOkx?.[i] ?? null };
  });
}

// 봉우리 찾기: ±0.5% 폭으로 묶고, 서로 1% 이상 떨어진 것만 남긴다.
export function clusters(grid, A, price, side, k = 1, { reach = 0.15, top = 3 } = {}) {
  const w = Math.round(0.005 / grid.step), gap = Math.round(0.01 / grid.step), list = [];
  for (let i = w; i < grid.n - w; i++) {
    const p = grid.price(i), d = p / price - 1;
    if (side > 0 ? d <= 0 || d > reach : d >= 0 || d < -reach) continue;
    let s = 0, m = 0;
    for (let j = i - w; j <= i + w; j++) { s += A[j]; m += A[j] * grid.price(j); }
    if (s > 0) list.push({ i, v: s, p: m / s });
  }
  list.sort((a, b) => b.v - a.v);
  const out = [];
  for (const x of list) if (out.every((y) => Math.abs(y.i - x.i) >= gap + w)) { out.push(x); if (out.length >= top) break; }
  return out.map((x) => ({ price: x.p, distPct: round((x.p / price - 1) * 100, 2), usd: Math.round(x.v * x.p * k) }));
}

export function within(grid, A, price, side, pct, k = 1) {
  let s = 0;
  for (let i = 0; i < grid.n; i++) { const p = grid.price(i), d = (p / price - 1) * side; if (d > 0 && d <= pct / 100) s += A[i] * p; }
  return Math.round(s * k);
}

export function regime(pxPct, oiPct) {
  if (pxPct == null || oiPct == null) return null;
  if (Math.abs(oiPct) < 1 || Math.abs(pxPct) < 0.5) return 'quiet';
  return pxPct > 0 ? (oiPct > 0 ? 'long_build' : 'short_cover') : oiPct > 0 ? 'short_build' : 'long_exit';
}
export const REGIME_TEXT = {
  long_build: '24시간 동안 오르면서 새 포지션이 늘었습니다. 매수 쪽이 주도하는 흐름입니다.',
  short_cover: '24시간 동안 올랐지만 포지션은 줄었습니다. 숏을 정리하는 성격입니다.',
  short_build: '24시간 동안 내리면서 새 포지션이 늘었습니다. 매도 쪽이 주도하는 흐름입니다.',
  long_exit: '24시간 동안 내리면서 포지션이 줄었습니다. 롱을 정리하는 성격입니다.',
  quiet: '24시간 동안 가격과 포지션에 뚜렷한 쏠림은 없습니다.',
};

// h시간 전과 비교한 OI 변화(%). 이력이 있는 거래소만으로 잰다.
export const oiChange = (bars, h) => (bars?.length ? (bars.at(-1).oi / bars[Math.max(0, bars.length - 1 - h)].oi - 1) * 100 : null);

export function analyze(asset, hist, venues, { keep = 0 } = {}) {
  const bars = modelBars(hist, venues), last = hist.bars.at(-1), n = hist.bars.length;
  const price = Object.values(venues ?? {}).find((v) => v?.px && !asset.hlScale)?.px ?? last[4];
  const px = venues?.[hist.candleVenue]?.px ?? (asset.hlScale ? last[4] : price);
  const ago = (h) => hist.bars[Math.max(0, n - 1 - h)][4];
  const exch = venues?.[hist.candleVenue]?.chg, chg = (h) => (h === 24 && exch != null ? exch : (px / ago(h) - 1) * 100), oiChg = (h) => oiChange(bars, h);
  const usd = sum(Object.values(venues ?? {}).map((v) => v?.usd)) || (bars ? bars.at(-1).oi * px : null);
  const fr = Object.values(venues ?? {}).filter((v) => v?.f8 != null && v.usd > 0);
  const out = {
    id: asset.id, price: px, chg24hPct: round(chg(24), 2),
    oiUsd: usd && Math.round(usd), oiChg4hPct: round(oiChg(4), 2), oiChg24hPct: round(oiChg(24), 2),
    funding8hPct: fr.length ? round(sum(fr.map((v) => v.f8 * v.usd)) / sum(fr.map((v) => v.usd)), 4) : null,
  };
  // 가장 큰 바이낸스가 빠지면 OI 증감은 부호까지 달라질 수 있다(2026-12-22 실측: 31종목 중 12종목의 흐름이 달랐다). 그때는 흐름을 비워 둔다.
  out.oiChgVenues = Object.keys(hist.oi);
  out.regime = out.oiChgVenues.includes('binance') || asset.binance === false ? regime(chg(24), oiChg(24)) : null;
  // 실제 청산액: 게이트 + OKX(읽힌 시간만)
  const parts = [['gate', hist.liq], ['okx', hist.liqOkx]].map(([v, a]) => [v, a?.slice(-24).filter(Boolean) ?? []]).filter(([, a]) => a.length);
  out.liq24h = parts.length ? { longUsd: sum(parts.flatMap(([, a]) => a.map((x) => x[0]))), shortUsd: sum(parts.flatMap(([, a]) => a.map((x) => x[1]))), venues: Object.fromEntries(parts.map(([v, a]) => [v, `${a.length}시간`])) } : null;
  if (!bars) return { summary: out, bars: null, model: null };

  const model = runModel(bars, PROFILES[asset.profile] ?? PROFILES.stock, { keep }), cal = calibrate(bars, model);
  const k = cal.factor ?? 0;
  out.liqEst = {
    below: clusters(model.grid, model.L, px, -1, k), above: clusters(model.grid, model.S, px, 1, k),
    // 5% 안에서 가장 두꺼운 구간
    nearBelow: clusters(model.grid, model.L, px, -1, k, { reach: 0.05, top: 1 })[0] ?? null, nearAbove: clusters(model.grid, model.S, px, 1, k, { reach: 0.05, top: 1 })[0] ?? null,
    within: Object.fromEntries([2, 5, 10].map((p) => [p, { longUsd: within(model.grid, model.L, px, -1, p, k), shortUsd: within(model.grid, model.S, px, 1, p, k) }])),
    skill: round(cal.skill, 2), factorPct: round(k * 100, 2), calibratedBy: cal.ratio ? 'gate30d+okx' : 'gate30d',
  };
  return { summary: out, bars, model, cal, factor: k };
}

// 하이퍼리퀴드 실제 청산가 목록 → 가격 묶음(1% 폭)
// pos: [[수량(+롱/-숏), 청산가], …]
export function hlMap(pos, price, oiOneSide, { width = 0.01, reach = 0.6 } = {}) {
  const m = new Map(); let l = 0, s = 0, none = 0;
  for (const [q, liq] of pos) {
    if (q > 0) l += q; else s -= q;
    if (!(liq > 0)) { none += Math.abs(q); continue; }
    const d = Math.log(liq / price);
    if (Math.abs(d) > reach || (q > 0 ? d >= 0 : d <= 0)) continue;
    const i = Math.floor(d / width), x = m.get(i) ?? { l: 0, s: 0, m: 0, n: 0 };
    x[q > 0 ? 'l' : 's'] += Math.abs(q) * price; x.m += Math.abs(q) * liq; x.q = (x.q || 0) + Math.abs(q); x.n++; m.set(i, x);
  }
  const bins = [...m].sort((a, b) => a[0] - b[0]).map(([, x]) => [x.m / x.q, Math.round(x.l), Math.round(x.s), x.n]);
  const top = (k) => bins.filter((b) => b[k] > 0).sort((a, b) => b[k] - a[k]).slice(0, 3).map((b) => ({ price: b[0], distPct: round((b[0] / price - 1) * 100, 2), usd: b[k], wallets: b[3] }));
  // 10% 안: 가장 두꺼운 곳과 합계(가까운 청산가가 가격을 움직이는지 시험하는 데 쓴다)
  const in10 = bins.filter((b) => Math.abs(b[0] / price - 1) <= 0.1), near = (k) => in10.filter((b) => b[k] > 0).sort((a, b) => b[k] - a[k]).slice(0, 1).map((b) => ({ price: b[0], distPct: round((b[0] / price - 1) * 100, 2), usd: b[k] }))[0] ?? null;
  return { bins, below: top(1), above: top(2), nearBelow: near(1), nearAbove: near(2), within10: { longUsd: in10.reduce((s, b) => s + b[1], 0), shortUsd: in10.reduce((s, b) => s + b[2], 0) }, coverLongPct: round((l / oiOneSide) * 100, 0), coverShortPct: round((s / oiOneSide) * 100, 0), noLiqPct: round((none / (l + s || 1)) * 100, 0) };
}
