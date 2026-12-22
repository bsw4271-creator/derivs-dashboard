// 옵션 계산 — 순수 함수만. 입력은 만기별 행사가 목록이다.
// 행: { k: 행사가, cOi, pOi, iv?(%), cIv?, pIv?, cPx?, pPx?, cVol?, pVol? }  OI 단위는 기초자산 수량(코인·주)

const DAY = 86400000;
const SQRT2PI = Math.sqrt(2 * Math.PI);
export const pdf = (x) => Math.exp(-(x * x) / 2) / SQRT2PI;
export function cdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = pdf(x) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - d : d;
}

// 선도가격 기준(Black-76) 델타·감마. iv는 소수(0.65)
export function greeks(F, K, T, iv) {
  if (!(F > 0 && K > 0 && T > 0 && iv > 0)) return null;
  const s = iv * Math.sqrt(T), d1 = (Math.log(F / K) + (s * s) / 2) / s;
  return { cd: cdf(d1), pd: cdf(d1) - 1, gamma: pdf(d1) / (F * s) };
}

// 옵션을 산 사람에게 지급되는 총액이 가장 작아지는 행사가
export function maxPain(rows) {
  let best = null, min = Infinity;
  for (const { k: S } of rows) {
    let pay = 0;
    for (const r of rows) pay += r.cOi * Math.max(0, S - r.k) + r.pOi * Math.max(0, r.k - S);
    if (pay < min) { min = pay; best = S; }
  }
  return best;
}

export function atmIv(rows, F) {
  const w = rows.filter((r) => ivOf(r) > 0).sort((a, b) => a.k - b.k);
  if (!w.length) return null;
  const hi = w.findIndex((r) => r.k >= F);
  if (hi === -1) return ivOf(w.at(-1));
  if (hi === 0) return ivOf(w[0]);
  const a = w[hi - 1], b = w[hi], t = (F - a.k) / (b.k - a.k);
  return ivOf(a) * (1 - t) + ivOf(b) * t;
}
export const ivOf = (r) => r.iv ?? (r.cIv && r.pIv ? (r.cIv + r.pIv) / 2 : r.cIv ?? r.pIv ?? null);

// 딜러가 콜은 사고 풋은 판 상태라는 흔한 가정의 감마 노출. 단위: 가격 1% 움직일 때 되사고팔 금액(USD)
export function gexAt(expiries, spot, now) {
  let total = 0;
  for (const e of expiries) {
    const T = (e.ts - now) / (365 * DAY);
    if (T <= 0) continue;
    for (const r of e.rows) {
      const iv = ivOf(r);
      if (!iv) continue;
      const g = greeks(spot * (e.carry ?? 1), r.k, T, iv / 100);
      if (g) total += (r.cOi - r.pOi) * g.gamma * spot * spot * 0.01;
    }
  }
  return total;
}

export function gammaFlip(expiries, spot, now, span = 0.25, n = 100) {
  let prev = null, best = null;
  for (let i = 0; i <= n; i++) {
    const s = spot * (1 - span + (2 * span * i) / n), v = gexAt(expiries, s, now);
    if (prev && Math.sign(v) !== Math.sign(prev.v) && v !== 0) {
      const x = prev.s + ((s - prev.s) * Math.abs(prev.v)) / (Math.abs(prev.v) + Math.abs(v));
      if (best === null || Math.abs(x - spot) < Math.abs(best - spot)) best = x;
    }
    prev = { s, v };
  }
  return best;
}

// OI가 가장 많이 쌓인 행사가(콜은 현재가 위, 풋은 아래). 너무 먼 행사가는 뺀다.
export function walls(rows, spot, reach = 0.2) {
  const top = (key, ok) => rows.filter((r) => r[key] > 0 && Math.abs(r.k / spot - 1) <= reach && ok(r.k)).sort((a, b) => b[key] - a[key])[0]?.k ?? null;
  return { call: top('cOi', (k) => k >= spot), put: top('pOi', (k) => k <= spot) };
}

export function summarizeExpiry(e, spot, now) {
  const cOi = sum(e.rows, 'cOi'), pOi = sum(e.rows, 'pOi'), F = spot * (e.carry ?? 1);
  const days = (e.ts - now) / DAY, iv = atmIv(e.rows, F);
  const move = iv ? (iv / 100) * Math.sqrt(Math.max(days, 0) / 365) : null;
  const w = walls(e.rows, spot);
  return {
    expiry: e.expiry, days: round(days, 2), cOi: round(cOi, 1), pOi: round(pOi, 1), pc: cOi ? round(pOi / cOi, 3) : null,
    maxPain: maxPain(e.rows.filter((r) => r.cOi + r.pOi > 0)), atmIv: iv ? round(iv, 1) : null,
    movePct: move ? round(move * 100, 2) : null, callWall: w.call, putWall: w.put,
  };
}
const sum = (a, k) => a.reduce((s, r) => s + (r[k] || 0), 0);
export const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

// ── 원본 → 만기별 행 ────────────────────────────────
const MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };

// Deribit: BTC-25DEC26-60000-C, HYPE_USDC-1JAN27-52d5-P ("d"는 소수점). 만기는 08:00 UTC
export function parseDeribitName(name) {
  const m = /^([A-Z0-9_]+)-(\d{1,2})([A-Z]{3})(\d{2})-([0-9d]+)-([CP])$/.exec(name);
  if (!m) return null;
  const ts = Date.UTC(2000 + +m[4], MON[m[3]], +m[2], 8);
  return { base: m[1], ts, expiry: new Date(ts).toISOString().slice(0, 10), k: +m[5].replace('d', '.'), side: m[6] };
}

// list: Deribit get_book_summary_by_currency 결과
export function fromDeribit(list, base) {
  const by = new Map();
  for (const x of list) {
    const p = parseDeribitName(x.instrument_name);
    if (!p || p.base !== base) continue;
    if (!by.has(p.expiry)) by.set(p.expiry, { expiry: p.expiry, ts: p.ts, F: x.underlying_price, m: new Map() });
    const e = by.get(p.expiry);
    if (!e.m.has(p.k)) e.m.set(p.k, { k: p.k, cOi: 0, pOi: 0 });
    const r = e.m.get(p.k), linear = base.includes('_');
    const px = linear ? x.mark_price : x.mark_price * x.underlying_price;
    if (p.side === 'C') Object.assign(r, { cOi: x.open_interest || 0, cIv: x.mark_iv || null, cPx: px, cVol: x.volume_usd || 0 });
    else Object.assign(r, { pOi: x.open_interest || 0, pIv: x.mark_iv || null, pPx: px, pVol: x.volume_usd || 0 });
  }
  return [...by.values()].sort((a, b) => a.ts - b.ts).map(({ m, ...e }) => ({ ...e, rows: [...m.values()].sort((a, b) => a.k - b.k) }));
}

// OCC series-search: 탭으로 나뉜 표. OI는 계약 수(1계약 = 100주).
export function fromOcc(text, symbol) {
  const lines = text.split(/\r?\n/), h = lines.findIndex((l) => l.startsWith('ProductSymbol'));
  if (h < 0) throw new Error('OCC 표를 찾지 못했습니다: ' + text.trim().slice(0, 80));
  const by = new Map();
  for (const line of lines.slice(h + 1)) {
    const f = line.split('\t').map((s) => s.trim()).filter(Boolean);
    if (f.length < 9 || f[0] !== symbol) continue; // 1NVDA 같은 변형 상품은 뺀다
    const [, y, mo, d, int, dec, , c, p] = f;
    const expiry = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`, k = +`${+int}.${dec}`;
    if (!by.has(expiry)) by.set(expiry, { expiry, ts: Date.parse(expiry + 'T21:00:00Z'), rows: [] });
    by.get(expiry).rows.push({ k, cOi: +c, pOi: +p });
  }
  return [...by.values()].sort((a, b) => a.ts - b.ts).map((e) => ({ ...e, rows: e.rows.sort((a, b) => a.k - b.k) }));
}

// 저장용으로 짧게: [만기, [[행사가, 콜 OI, 풋 OI], …]]
export const packOcc = (list) => list.map((e) => [e.expiry, e.rows.filter((r) => r.cOi || r.pOi).map((r) => [r.k, r.cOi, r.pOi])]).filter(([, r]) => r.length);
export const unpackOcc = (rows) => rows.map(([expiry, r]) => ({ expiry, ts: Date.parse(expiry + 'T21:00:00Z'), rows: r.map(([k, cOi, pOi]) => ({ k, cOi, pOi })) }));

// ── 묶음 요약 ─────────────────────────────────────
// 그 주(월~일)에 마지막으로 끝나는 만기 = 주간 만기. 금요일이 휴장이면 목요일 만기가 여기에 해당한다.
const weekKey = (e) => { const d = new Date(e.expiry + 'T12:00:00Z'); return Math.floor((d.getTime() / DAY + 3) / 7); };
export const weeklies = (list) => list.filter((e, i) => i === list.length - 1 || weekKey(list[i + 1]) !== weekKey(e));
const total = (e) => sum(e.rows, 'cOi') + sum(e.rows, 'pOi');
export const liveExpiries = (list, now) => list.filter((e) => e.ts > now && total(e) > 0);

// 콜·풋을 행사가별로 합친 표(만기 45일 이내)
export function mergeRows(list, now, days = 45) {
  const m = new Map();
  for (const e of list) if ((e.ts - now) / DAY <= days) for (const r of e.rows) {
    const x = m.get(r.k) ?? { k: r.k, cOi: 0, pOi: 0 };
    x.cOi += r.cOi; x.pOi += r.pOi; m.set(r.k, x);
  }
  return [...m.values()].sort((a, b) => a.k - b.k);
}

export function optionSummary(list, spot, now, source, asOf = null) {
  const live = liveExpiries(list, now).map((e) => ({ ...e, carry: e.F ? e.F / spot : 1 }));
  if (!live.length) return null;
  const cOi = live.reduce((s, e) => s + sum(e.rows, 'cOi'), 0), pOi = live.reduce((s, e) => s + sum(e.rows, 'pOi'), 0);
  const week = weeklies(live).find((e) => e.ts - now >= DAY) ?? live[0], largest = [...live].sort((a, b) => total(b) - total(a))[0];
  const w = walls(mergeRows(live, now), spot), hasIv = live.some((e) => e.rows.some((r) => ivOf(r) > 0));
  const pick = ({ expiry, days, pc, maxPain, atmIv, movePct }) => ({ expiry, days, pcOi: pc, maxPain, atmIv, expMovePct: movePct });
  return {
    source, asOf, pcOi: cOi ? round(pOi / cOi, 3) : null,
    week: pick(summarizeExpiry(week, spot, now)), largest: pick(summarizeExpiry(largest, spot, now)),
    callWall45d: w.call, putWall45d: w.put,
    gammaFlip: hasIv ? round(gammaFlip(live, spot, now), 4) : null, gexUsdPer1Pct: hasIv ? Math.round(gexAt(live, spot, now)) : null,
  };
}

// 화면용으로 줄인 체인: 현재가 근처 행사가만
export function compactChain(list, spot, now, { reach = 0.35, max = 12 } = {}) {
  return liveExpiries(list, now).slice(0, max).map((e) => ({
    expiry: e.expiry, ts: e.ts, F: round(e.F ?? null, 4),
    rows: e.rows.filter((r) => Math.abs(r.k / spot - 1) <= reach && (r.cOi || r.pOi)).map((r) => [r.k, r.cOi, r.pOi, r.cIv ?? null, r.pIv ?? null, round(r.cPx ?? null, 4), round(r.pPx ?? null, 4)]),
    sum: summarizeExpiry({ ...e, carry: e.F ? e.F / spot : 1 }, spot, now),
  }));
}
