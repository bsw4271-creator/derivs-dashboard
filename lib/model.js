// 청산 구간 추정 모델 — 순수 계산만 한다(네트워크·화면 코드 없음).
//
// 거래소는 개인별 진입가·레버리지를 공개하지 않는다. 그래서 어떤 서비스의 청산 히트맵이든 "추정치"다.
// 이 모델의 순서:
//  1) 매 시간 미결제약정(OI)에서 비는 만큼, 그 시간 평균 체결가에 롱·숏이 같은 양 새로 생겼다고 본다.
//  2) 그 포지션을 레버리지 단계별 비중으로 나눠 청산가를 구하고 가격 칸에 쌓는다.
//  3) 이후 가격이 그 칸을 지나가면 청산된 것으로 보고 지운다.
//  4) 매 시간 롱 합계 = 숏 합계 = 실제 OI로 맞춘다. 없던 물량이 생기지 않는다.
//  5) 모델이 "지나갔다"고 본 금액과 실제 청산 기록(게이트)을 비교해 금액을 보정한다(calibrate).

// [레버리지, 비중] · mmr = 유지증거금률. 비중은 가정이며, 30일 실제 청산과 비교했을 때 결과가 비중에 크게 민감하지 않았다.
export const PROFILES = {
  major: { tiers: [[50, 0.10], [25, 0.20], [10, 0.35], [5, 0.25], [3, 0.10]], mmr: 0.005 },
  alt: { tiers: [[50, 0.05], [25, 0.20], [10, 0.35], [5, 0.28], [3, 0.12]], mmr: 0.01 },
  index: { tiers: [[50, 0.12], [25, 0.28], [10, 0.35], [5, 0.25]], mmr: 0.007 },
  stock: { tiers: [[25, 0.15], [20, 0.20], [10, 0.30], [5, 0.23], [3, 0.12]], mmr: 0.015 },
};
export const CHURN = 0.15, CHURN_MAX = 0.5, STEP = 0.002;

export function makeGrid(lo, hi, step = STEP) {
  const a = Math.floor(Math.log(lo) / step), n = Math.ceil(Math.log(hi) / step) - a + 1;
  return { step, a, n, index: (p) => Math.floor(Math.log(p) / step) - a, price: (i) => Math.exp((i + a + 0.5) * step) };
}

// bars: [{ l, h, c, p(평균체결가), turn(그 시간 거래량 ÷ OI), oi(봉 끝 OI) }]
// keep: 마지막 몇 봉의 분포를 남길지(히트맵용)
export function runModel(bars, { tiers, mmr }, { churn = CHURN, churnMax = CHURN_MAX, step = STEP, keep = 0, span = 0.45 } = {}) {
  const g = makeGrid(Math.min(...bars.map((b) => b.l)) * (1 - span), Math.max(...bars.map((b) => b.h)) * (1 + span), step);
  const L = new Float64Array(g.n), S = new Float64Array(g.n);
  const hitL = new Float64Array(bars.length), hitS = new Float64Array(bars.length), cols = [];
  let sumL = 0, sumS = 0;

  const refill = (A, sum, b, lam, side) => {
    let f = 1 - lam;
    if (sum * f > b.oi) f = b.oi / sum;
    if (f !== 1) for (let i = 0; i < g.n; i++) A[i] *= f;
    const add = b.oi - sum * f;
    if (add > 0) for (const [lev, w] of tiers) {
      const i = g.index(b.p * (1 + side * (mmr - 1 / lev)));
      if (i >= 0 && i < g.n) A[i] += add * w;
    }
    return b.oi;
  };

  bars.forEach((b, k) => {
    const iLow = Math.max(0, g.index(b.l)), iHigh = Math.min(g.n - 1, g.index(b.h));
    for (let i = iLow; i < g.n; i++) if (L[i]) { hitL[k] += L[i]; L[i] = 0; }
    for (let i = 0; i <= iHigh; i++) if (S[i]) { hitS[k] += S[i]; S[i] = 0; }
    const lam = Math.min(churnMax, churn * (b.turn || 0));
    sumL = refill(L, sumL - hitL[k], b, lam, 1);
    sumS = refill(S, sumS - hitS[k], b, lam, -1);
    if (k >= bars.length - keep) cols.push({ L: Float64Array.from(L), S: Float64Array.from(S) });
  });
  return { grid: g, L, S, hitL, hitS, cols };
}

// ── 통계 ───────────────────────────────────────
function ranks(a) {
  const ix = [...a.keys()].sort((i, j) => a[i] - a[j]), r = new Array(a.length);
  for (let i = 0; i < ix.length;) {
    let j = i; while (j + 1 < ix.length && a[ix[j + 1]] === a[ix[i]]) j++;
    for (let k = i; k <= j; k++) r[ix[k]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
}
export function pearson(x, y) {
  const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < n; i++) { a += (x[i] - mx) * (y[i] - my); b += (x[i] - mx) ** 2; c += (y[i] - my) ** 2; }
  return b && c ? a / Math.sqrt(b * c) : 0;
}
export const spearman = (x, y) => pearson(ranks(x), ranks(y));
// z(가격이 움직인 폭)의 영향을 뺀 x–y 순위상관
export function partialSpearman(x, y, z) {
  const a = spearman(x, y), b = spearman(x, z), c = spearman(y, z), d = Math.sqrt((1 - b * b) * (1 - c * c));
  return d > 1e-9 ? (a - b * c) / d : 0;
}

// 실제 청산 기록과 맞춰 본다.
//  factor: 모델이 지나갔다고 본 금액 중 실제로 청산 기록이 남은 비율
//          = 게이트 30일 비율 × venueRatio(같은 시간의 OI 대비 청산이 OKX까지 합치면 몇 배인지, 0.5~10배로 제한)
//  skill : 가격이 얼마나 움직였는지를 이미 안다고 해도, 모델이 청산 규모를 더 설명하는 정도(-1~1)
export function venueRatio(bars) {
  let both = 0, gate = 0, sBoth = 0, sGate = 0, n = 0;
  for (const b of bars) {
    if (!b.liq || !b.liqOkx || !(b.shareOkx > 0) || !(b.share > 0)) continue;
    const g = b.liq[0] + b.liq[1];
    gate += g; both += g + b.liqOkx[0] + b.liqOkx[1]; sGate += b.share; sBoth += b.share + b.shareOkx; n++;
  }
  if (n < 6 || !both) return null;
  return Math.min(10, Math.max(0.5, gate ? both / sBoth / (gate / sGate) : 10));
}
export function calibrate(bars, r, warm = 120) {
  let act = 0, mod = 0;
  const idx = [];
  for (let i = Math.max(1, warm); i < bars.length; i++) if (bars[i].liq) idx.push(i);
  if (idx.length < 120) return { factor: null, skill: null, hours: idx.length };
  for (const i of idx) {
    act += bars[i].liq[0] + bars[i].liq[1];
    mod += (r.hitL[i] + r.hitS[i]) * bars[i].c * bars[i].share;
  }
  const side = (hit, k, move) => partialSpearman(idx.map((i) => hit[i]), idx.map((i) => bars[i].liq[k]), idx.map(move));
  const down = side(r.hitL, 0, (i) => Math.max(0, Math.log(bars[i - 1].c / bars[i].l)));
  const up = side(r.hitS, 1, (i) => Math.max(0, Math.log(bars[i].h / bars[i - 1].c)));
  const ratio = venueRatio(bars);
  return { factor: mod > 0 && act > 0 ? (act / mod) * (ratio ?? 1) : null, ratio, skill: (down + up) / 2, hours: idx.length, actualUsd: act };
}
