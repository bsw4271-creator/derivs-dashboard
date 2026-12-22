// 매시간 기록이 가격을 맞혔는지 재는 시험. 자료가 쌓이기 전(2026-12-22)에 방법을 정했고, 결과를 보고 바꾸지 않는다.
//
//   dir     기록이 가리키는 쪽으로 간 폭. 1 = 그 기간의 보통 변동폭만큼 갔다는 뜻
//   pull    24시간 안에 그 가격대에 닿은 비율 - 같은 거리의 반대편 가격에 닿은 비율(%p)
//   bounce  닿은 뒤 12시간 동안 되돌린 폭 - 반대편 가격에 닿았을 때 되돌린 폭(12시간 보통 변동폭 기준)
//
// 셋 다 "그 시각에 알던 것 × 그 뒤의 움직임"의 단순 평균이라, 예측력이 없으면 기댓값이 0이다. 표본 전체의 평균이나 순위를
// 쓰면 맥스페인처럼 고정된 가격대가 늘 맞는 것처럼 보이는 착시가 생긴다(모의 자료로 확인).
// 같은 날의 종목은 함께 움직이므로 3일을 한 덩어리로 보고 t 분포로 구간을 낸다.
// 판정: 20일 넘게 쌓였고, 99% 구간이 0을 품지 않고, 앞뒤 절반의 부호가 같을 때만 "효과 있음".
const num = (x) => (x === '' || x == null || !Number.isFinite(+x) ? null : +x), clip = (x) => Math.max(-1, Math.min(1, x));
export const PLAN = { version: 1, decided: '2026-12-22', minDays: 20, reach: 0.15 };
const lean = (up, dn) => (up + dn > 0 ? (up - dn) / (up + dn) : null);
// 한 줄 기록 → 아래·위 가격대(dn, up)와 가리키는 쪽(to: -1 아래 ~ +1 위). 가격대는 지금 가격에서 15% 안에 있을 때만 쓴다.
export const SOURCES = {
  est: ['청산 구간(추정)', (r) => ({ dn: r.nearBelowPx, up: r.nearAbovePx, to: lean(r.short5pctUsd, r.long5pctUsd) })],
  whales: ['큰손 청산가(실측)', (r) => ({ dn: r.hlNearBelowPx, up: r.hlNearAbovePx, to: lean(r.hlShort10Usd, r.hlLong10Usd) })],
  // 풋 행사가에 가까우면 위, 콜 행사가에 가까우면 아래로 튕긴다는 통설을 시험한다
  walls: ['옵션 OI가 몰린 행사가', (r) => ({ dn: r.putWall45d, up: r.callWall45d, to: r.callWall45d > r.price && r.putWall45d < r.price && r.putWall45d > 0 ? (r.callWall45d + r.putWall45d - 2 * r.price) / (r.callWall45d - r.putWall45d) : null })],
  maxPain: ['맥스페인', (r) => ({ dn: r.weekMaxPain < r.price ? r.weekMaxPain : null, up: r.weekMaxPain > r.price ? r.weekMaxPain : null, to: r.weekMaxPain > 0 ? clip(Math.log(r.weekMaxPain / r.price) / PLAN.reach) : null })],
};

export function parseHistory(csv) {
  const [head, ...lines] = csv.trim().split('\n'), k = head.split(',');
  return lines.map((l) => { const v = l.split(','); return Object.fromEntries(k.map((x, i) => [x, x === 't' || x === 'id' ? v[i] : num(v[i])])); });
}

// 기록 한 줄 + 그 뒤의 시간봉 → 재료. bars: [[시각(시간), 시, 고, 저, 종], …]
function observe(r, get, bars, at) {
  const hour = Math.floor(Date.parse(r.t) / 3600e3), k = at.get(hour), p = r.price;
  if (k == null || k < 49 || k + 36 >= bars.length || !(p > 0)) return null;
  let v = 0; for (let i = k - 47; i <= k; i++) v += Math.log(bars[i][4] / bars[i - 1][4]) ** 2;
  const sd = Math.sqrt(v / 48) || 1e-9, { dn, up, to } = get(r), ret = (h) => Math.log(bars[k + h][4] / p), o = { day: Math.floor(hour / 24), w: r.w ?? 1, to, lv: [] };
  for (const h of [4, 12, 24]) o['f' + h] = ret(h) / (sd * Math.sqrt(h));
  const touch = (d, side) => { for (let h = 1; h <= 24; h++) if (side > 0 ? Math.log(bars[k + h][2] / p) >= d : Math.log(bars[k + h][3] / p) <= -d) return (d - side * ret(h + 12)) / (sd * Math.sqrt(12)); return null; };
  for (const [x, side] of [[dn, -1], [up, 1]]) if (x > 0 && (x / p - 1) * side > 0 && Math.abs(x / p - 1) <= PLAN.reach) { const d = Math.abs(Math.log(x / p)); o.lv.push([touch(d, side), touch(d, -side)]); }
  return to == null && !o.lv.length ? null : o;
}

// 재는 값은 모두 "합 ÷ 합"의 차이로 쓴다: [[분자1, 분모1], [분자2, 분모2]] → 분자1/분모1 - 분자2/분모2
const dir = (h) => (o) => (o.to == null ? null : [[o.w * o.to * o['f' + h], o.w * Math.abs(o.to)]]);
const pull = (o) => (o.lv.length ? [[o.w * o.lv.reduce((s, [a, b]) => s + (a != null) - (b != null), 0) * 100, o.w * o.lv.length]] : null);
const bounce = (o) => (o.lv.length ? [0, 1].map((i) => { const x = o.lv.map((q) => q[i]).filter((q) => q != null); return [o.w * x.reduce((s, q) => s + q, 0), o.w * x.length]; }) : null);
function estimate(l, fn) {
  const g = new Map(), T = [[0, 0], [0, 0]];
  for (const o of l) { const x = fn(o); if (!x) continue; const k = Math.floor(o.day / 3), b = g.get(k) ?? g.set(k, [[0, 0], [0, 0]]).get(k); x.forEach(([a, c], i) => { b[i][0] += a; b[i][1] += c; T[i][0] += a; T[i][1] += c; }); }
  const use = T.map((t) => t[1] > 0), m = T.map(([a, c]) => (c > 0 ? a / c : 0)), G = g.size;
  if (!use[0] || G < 4) return null;
  let e = 0; for (const b of g.values()) { const d = (b[0][0] - m[0] * b[0][1]) / T[0][1] - (use[1] ? (b[1][0] - m[1] * b[1][1]) / T[1][1] : 0); e += d * d; }
  return { v: m[0] - m[1], se: Math.sqrt((G / (G - 1)) * e), df: G - 1 };
}
// t 분포 임계값(양쪽 꼬리). 표준정규값에서 Cornish-Fisher 전개로 구한다.
const tq = (z, n) => z + (z ** 3 + z) / (4 * n) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * n * n) + (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * n ** 3);
export function judge(l, fn, days, digits) {
  const e = estimate(l, fn); if (!e) return null;
  const f = (x) => +x.toFixed(digits), ci = (z) => [f(e.v - tq(z, e.df) * e.se), f(e.v + tq(z, e.df) * e.se)], ci99 = ci(2.5758);
  const mid = (Math.min(...l.map((o) => o.day)) + Math.max(...l.map((o) => o.day)) + 1) / 2, halves = [l.filter((o) => o.day < mid), l.filter((o) => o.day >= mid)].map((q) => estimate(q, fn)?.v ?? null);
  const real = (ci99[0] > 0 || ci99[1] < 0) && halves.every((h) => h != null && Math.sign(h) === Math.sign(e.v));
  return { value: f(e.v), ci95: ci(1.96), ci99, halves: halves.map((h) => (h == null ? null : f(h))), verdict: days < PLAN.minDays ? '자료 부족' : real ? '효과 있음' : '확인 안 됨' };
}

// rows: parseHistory 결과, us: { 종목: [[시각, 가격, 풋콜, 만기, 맥스페인, 콜 행사가, 풋 행사가], …] }(하루 한 줄), bars: { 종목: 시간봉 }
export function runStudy({ rows, us = {}, bars, now }) {
  // 매시간 기록은 거의 겹치므로 종목마다 4시간에 하나만 쓴다. 하루 한 줄인 미국 옵션과 비중을 맞추려고 1/6씩 센다.
  const seen = new Set(), thin = rows.filter((r) => { const k = `${r.id}|${Math.floor(Date.parse(r.t) / 144e5)}`; return !seen.has(k) && seen.add(k); }).map((r) => ({ ...r, w: 1 / 6 }));
  const at = Object.fromEntries(Object.entries(bars).map(([id, b]) => [id, new Map(b.map((x, i) => [x[0], i]))]));
  const opt = [...thin.filter((r) => r.weekMaxPain != null), ...Object.entries(us).flatMap(([id, l]) => l.filter((x) => x[0].length > 10).map((x) => ({ t: x[0], id, price: x[1], weekMaxPain: x[4], callWall45d: x[5], putWall45d: x[6] })))], sources = {};
  for (const [key, [name, get]] of Object.entries(SOURCES)) {
    const from = key === 'walls' || key === 'maxPain' ? opt : thin, l = [], ids = new Set();
    for (const r of from) { const o = bars[r.id] && observe(r, get, bars[r.id], at[r.id]); if (o) { l.push(o); ids.add(r.id); } }
    if (!l.length) { sources[key] = { name, n: 0, days: 0 }; continue; }
    const d = [...new Set(l.map((o) => o.day))].sort((a, b) => a - b), day = (x) => new Date(x * 864e5).toISOString().slice(0, 10);
    sources[key] = { name, n: l.length, assets: ids.size, days: d.length, from: day(d[0]), to: day(d.at(-1)), dir4: judge(l, dir(4), d.length, 3), dir12: judge(l, dir(12), d.length, 3), dir24: judge(l, dir(24), d.length, 3), pull: judge(l, pull, d.length, 1), bounce: judge(l, bounce, d.length, 2) };
  }
  return { plan: PLAN, asOf: new Date(now).toISOString(), sources };
}
