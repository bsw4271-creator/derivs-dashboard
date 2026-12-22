// 지난 30일을 되돌려 청산 구간(추정)이 가격을 맞혔는지 시험한다: node study/predictive.mjs <수집기 출력 폴더>
// 각 시각에는 그때까지의 자료로 만든 지도만 쓴다. 재는 방법과 판정은 lib/study.js와 같고, 손절 두 줄만 여기서 더 잰다.
//   손절  같은 시각·같은 2 ATR 거리에서 한쪽 손절만 두꺼운 구간과 겹칠 때(또는 구간 너머일 때), 반대쪽보다 더 자주 맞나(%p)
import fs from 'node:fs';
import { ASSETS } from '../lib/assets.js';
import { PROFILES, runModel, calibrate } from '../lib/model.js';
import { modelBars, clusters, within } from '../lib/analyze.js';
import { runStudy, judge } from '../lib/study.js';

const dir = process.argv[2] ?? 'out', read = (f) => JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')), rows = [], stops = [], bars = {}, skill = {};
for (const a of ASSETS) {
  const hist = read(`asset/${a.id}.json`), venues = Object.fromEntries(Object.entries(read(`signals/${a.id}.json`).venues).map(([v, usd]) => [v, { usd }]));
  const b = modelBars(hist, venues), m = runModel(b, PROFILES[a.profile], { keep: b.length });
  skill[a.id] = calibrate(b, m).skill; bars[a.id] = hist.bars;
  for (let t = 168; t < b.length; t += 4) {
    const p = b[t].c, C = m.cols[t], one = (A, side) => clusters(m.grid, A, p, side, 1, { reach: 0.05, top: 1 })[0]?.price ?? null, dn = one(C.L, -1), up = one(C.S, 1);
    rows.push({ t: new Date(b[t].t * 36e5).toISOString(), id: a.id, price: p, nearBelowPx: dn, nearAbovePx: up, long5pctUsd: within(m.grid, C.L, p, -1, 5), short5pctUsd: within(m.grid, C.S, p, 1, 5) });
    if (t + 24 >= b.length || !dn || !up) continue;
    let atr = 0, lo = Infinity, hi = 0;
    for (let k = t - 13; k <= t; k++) atr += (Math.max(b[k].h, b[k - 1].c) - Math.min(b[k].l, b[k - 1].c)) / 14;
    for (let h = 1; h <= 24; h++) { lo = Math.min(lo, b[t + h].l); hi = Math.max(hi, b[t + h].h); }
    const L = p - 2 * atr, S = p + 2 * atr, side = [{ on: Math.abs(dn / L - 1) < 0.005, past: dn > L * 1.005, hit: lo <= L }, { on: Math.abs(up / S - 1) < 0.005, past: up < S * 0.995, hit: hi >= S }], o = { id: a.id, day: Math.floor(b[t].t / 24) };
    for (const k of ['on', 'past']) for (const i of [0, 1]) if (side[i][k] && !side[1 - i].on && !side[1 - i].past) o[k] = side[i].hit - side[1 - i].hit;
    if (o.on != null || o.past != null) stops.push(o);
  }
}
const show = (r, u = '') => (r ? `${r.value}${u}  95% [${r.ci95}]  99% [${r.ci99}]  앞·뒤 ${r.halves.join('·')}  → ${r.verdict}` : '자료 없음'), pct = (k) => (o) => (o[k] == null ? null : [[o[k] * 100, 1]]);
for (const [name, ok] of [['전체', () => true], ['코인', (id) => ASSETS.find((a) => a.id === id).group === 'crypto'], ['주식·지수·원자재', (id) => ASSETS.find((a) => a.id === id).group !== 'crypto'], ['skill 0.3 이상', (id) => skill[id] >= 0.3]]) {
  const s = runStudy({ rows: rows.filter((r) => ok(r.id)), bars, now: Date.now() }).sources.est, q = stops.filter((o) => ok(o.id));
  console.log(`\n${name}: ${s.from} ~ ${s.to}, ${s.assets}종목, ${s.n}개 시각\n  방향 4시간    ${show(s.dir4)}\n  방향 12시간   ${show(s.dir12)}\n  방향 24시간   ${show(s.dir24)}\n  끌어당김      ${show(s.pull, '%p')}\n  되돌림        ${show(s.bounce)}\n  손절 겹침     ${show(judge(q, pct('on'), s.days, 1), '%p')}\n  손절 구간너머 ${show(judge(q, pct('past'), s.days, 1), '%p')}`);
}
