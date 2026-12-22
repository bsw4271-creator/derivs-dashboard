// 청산 구간이 가격을 맞히는지 시험한다: node study/predictive.mjs <수집기 출력 폴더>
//   방향      위아래 5% 안 청산 쏠림과 그 뒤 수익률의 순위상관(지난 24시간 수익률의 영향은 뺌)
//   끌어당김  5% 안에서 가장 두꺼운 구간에 24시간 안에 닿은 비율 - 같은 거리의 반대편 가격에 닿은 비율
//   손절      같은 시각·같은 2 ATR 거리에서 한쪽 손절만 두꺼운 구간과 겹칠 때(또는 그 너머일 때)의 손절 확률 차이
// 각 시각에는 그때까지의 자료로 만든 지도만 쓴다. 대괄호는 3일 묶음으로 다시 뽑은 95% 구간이고, 0을 품으면 효과가 확인되지 않은 것이다.
import fs from 'node:fs';
import { ASSETS } from '../lib/assets.js';
import { PROFILES, runModel, calibrate, pearson } from '../lib/model.js';
import { modelBars, clusters, within } from '../lib/analyze.js';

const dir = process.argv[2] ?? 'out', WARM = 168, H = [4, 12, 24], rows = [], skill = {};
const read = (f) => JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')), mean = (x) => x.reduce((s, v) => s + v, 0) / x.length;
for (const a of ASSETS) {
  const hist = read(`asset/${a.id}.json`), venues = Object.fromEntries(Object.entries(read(`signals/${a.id}.json`).venues).map(([v, usd]) => [v, { usd }]));
  const b = modelBars(hist, venues), m = runModel(b, PROFILES[a.profile], { keep: b.length }), ret = b.map((x, i) => (i ? Math.log(x.c / b[i - 1].c) : 0));
  skill[a.id] = calibrate(b, m).skill;
  const mine = [];
  for (let t = WARM; t < b.length - 24; t++) {
    const p = b[t].c, C = m.cols[t], one = (A, side) => clusters(m.grid, A, p, side, 1, { reach: 0.05, top: 1 })[0], dn = one(C.L, -1), up = one(C.S, 1);
    if (!dn || !up) continue;
    const l = within(m.grid, C.L, p, -1, 5), s = within(m.grid, C.S, p, 1, 5), da = Math.log(up.price / p), db = Math.log(p / dn.price), sd = Math.sqrt(mean(ret.slice(t - 167, t + 1).map((x) => x * x))) || 1e-9;
    const r = { id: a.id, crypto: a.group === 'crypto', day: Math.floor(b[t].t / 24), lean: (s - l) / (s + l || 1), past: Math.log(p / b[t - 24].c) };
    let hi = 0, lo = 0;
    for (let h = 1; h <= 24; h++) { hi = Math.max(hi, Math.log(b[t + h].h / p)); lo = Math.min(lo, Math.log(b[t + h].l / p)); if (H.includes(h)) r['f' + h] = Math.log(b[t + h].c / p) / sd; }
    r.pull = ((hi >= da) - (-lo >= da) + (-lo >= db) - (hi >= db)) / 2;
    let atr = 0; for (let k = t - 13; k <= t; k++) atr += Math.max(b[k].h, b[k - 1].c) - Math.min(b[k].l, b[k - 1].c);
    const sL = -Math.log(1 - atr / 7 / p), sS = Math.log(1 + atr / 7 / p); // 2 × ATR14
    r.stop = [{ on: Math.abs(db - sL) < 0.005, past: db < sL - 0.005, hit: -lo >= sL }, { on: Math.abs(da - sS) < 0.005, past: da < sS - 0.005, hit: hi >= sS }];
    mine.push(r);
  }
  // 종목 안에서 순위로 바꿔 종목끼리의 차이를 없앤다
  for (const k of ['lean', 'past', ...H.map((h) => 'f' + h)]) [...mine.keys()].sort((i, j) => mine[i][k] - mine[j][k]).forEach((i, n) => { mine[i]['r_' + k] = n / (mine.length - 1) - 0.5; });
  rows.push(...mine);
}
const lean = (h) => (l) => { const c = (x, y) => pearson(l.map((r) => r['r_' + x]), l.map((r) => r['r_' + y])), a = c('lean', 'f' + h), b = c('lean', 'past'), d = c('f' + h, 'past'); return (a - b * d) / Math.sqrt((1 - b * b) * (1 - d * d)); };
const pull = (l) => mean(l.map((r) => r.pull)) * 100;
const stop = (k) => (l) => { const d = [[], []]; for (const r of l) for (const i of [0, 1]) { const x = r.stop[i], y = r.stop[1 - i]; if (x[k] && !y.on && !y.past) d[i].push(x.hit - y.hit); } return d[0].length && d[1].length ? ((mean(d[0]) + mean(d[1])) / 2) * 100 : 0; };
let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const text = (l, fn, d) => { const g = Object.values(Object.groupBy ? Object.groupBy(l, (r) => Math.floor(r.day / 3)) : l.reduce((o, r) => ((o[Math.floor(r.day / 3)] ??= []).push(r), o), {})), v = Array.from({ length: 400 }, () => fn(Array.from(g, () => g[Math.floor(rnd() * g.length)]).flat())).sort((x, y) => x - y), n = (x) => (x > 0 ? '+' : '') + x.toFixed(d); return `${n(fn(l))} [${n(v[10])}, ${n(v[389])}]`; };
const days = rows.map((r) => r.day), date = (d) => new Date(d * 864e5).toISOString().slice(0, 10);
console.log(`${date(days.reduce((a, b) => Math.min(a, b)))} ~ ${date(days.reduce((a, b) => Math.max(a, b)))}, 종목 ${ASSETS.length}개, 시각 ${rows.length}개`);
for (const [name, ok] of [['전체', () => true], ['코인', (r) => r.crypto], ['주식·지수·원자재', (r) => !r.crypto], ['skill 0.3 이상', (r) => skill[r.id] >= 0.3]]) {
  const l = rows.filter(ok);
  console.log(`\n${name}\n  방향      ${H.map((h) => `${h}시간 ${text(l, lean(h), 3)}`).join('   ')}\n  끌어당김  ${text(l, pull, 1)}%p\n  손절      구간과 겹침 ${text(l, stop('on'), 1)}%p   구간 너머 ${text(l, stop('past'), 1)}%p`);
}
