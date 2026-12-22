// 거래소·옵션 데이터 읽기. 브라우저와 Node에서 같은 코드를 쓴다. 모두 로그인·키가 필요 없는 공개 주소다.
//
// OI는 반드시 "한쪽 기준"으로 맞춘다. 거래소마다 세는 방법이 달라 그대로 더하면 두 배로 부풀려진다.
//   바이낸스·OKX: 한쪽 기준 그대로
//   바이비트: singleOpenInterest(한쪽) 사용 — openInterest는 양쪽 합계
//   게이트: 총 OI = 롱 합계의 정확히 2배 → 절반
//   비트겟: 문서상 롱+숏 합계 → 절반
//   하이퍼리퀴드: 302개 종목 지갑 대조에서 한쪽 합계가 한 번도 50%를 넘지 않음 → 양쪽 합계로 보고 절반
import { venueSymbol } from './assets.js';

const H = 3600000;
export class SourceError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 잠깐의 오류(혼잡·끊김·시간 초과·5xx)는 다시 시도하고, 막힌 곳(451·403)은 바로 포기한다.
export function makeClient({ timeout = 15000, headers = {}, retries = 0, wait = 1500, fetchFn = (...a) => globalThis.fetch(...a) } = {}) {
  async function request(url, opt = {}) {
    for (let n = 0; ; n++) {
      try { return await once(url, opt); } catch (e) { if (n >= retries || e.kind === 'blocked' || e.kind === 'http') throw e; await sleep(wait * (n + 1) * (e.kind === 'busy' ? 3 : 1)); }
    }
  }
  async function once(url, opt) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), opt.timeout ?? timeout);
    try {
      const res = await fetchFn(url, { ...opt, headers: { ...headers, ...opt.headers }, signal: ctl.signal });
      if (!res.ok) throw new SourceError([401, 403, 451].includes(res.status) ? 'blocked' : res.status === 429 ? 'busy' : res.status >= 500 ? 'server' : 'http', `HTTP ${res.status}`);
      return res;
    } catch (e) {
      if (e instanceof SourceError) throw e;
      throw new SourceError(e?.name === 'AbortError' ? 'timeout' : 'network', String(e?.message || e));
    } finally { clearTimeout(timer); }
  }
  return {
    json: async (url, opt) => (await request(url, opt)).json(),
    text: async (url, opt) => (await request(url, opt)).text(),
    hl: async (body, opt) => (await request('https://api.hyperliquid.xyz/info', { method: 'POST', body: JSON.stringify(body), ...opt, headers: { 'Content-Type': 'application/json' } })).json(),
  };
}

const num = (x) => (x == null || x === '' || !Number.isFinite(+x) ? null : +x);
const BN = 'https://fapi.binance.com', BY = 'https://api.bybit.com', OK = 'https://www.okx.com', BG = 'https://api.bitget.com', GT = 'https://api.gateio.ws/api/v4/futures/usdt';

// ── 시간봉: 되는 거래소 하나를 쓴다 ─────────────────────
// 반환: [[시각(시간 단위 정수), 시, 고, 저, 종, 거래량(코인·주), 평균체결가], …]
const candleSources = {
  binance: async (c, a, hours) => (await c.json(`${BN}/fapi/v1/klines?symbol=${venueSymbol.binance(a)}&interval=1h&limit=${hours}`))
    .map((k) => [k[0] / H, +k[1], +k[2], +k[3], +k[4], +k[5], +k[5] ? +k[7] / +k[5] : +k[4]]),
  gate: async (c, a, hours) => (await c.json(`${GT}/candlesticks?contract=${venueSymbol.gate(a)}&interval=1h&limit=${hours}`))
    .map((k) => { const usd = num(k.sum) ?? 0, mid = (+k.h + +k.l + +k.c) / 3; return [k.t / 3600, +k.o, +k.h, +k.l, +k.c, usd / mid, mid]; }),
  hyperliquid: async (c, a, hours) => (await c.hl({ type: 'candleSnapshot', req: { coin: a.hl, interval: '1h', startTime: Date.now() - hours * H, endTime: Date.now() } }))
    .map((k) => [k.t / H, +k.o, +k.h, +k.l, +k.c, +k.v, (+k.h + +k.l + +k.c) / 3]),
};
export async function candles(c, a, hours = 720, order = ['binance', 'gate', 'hyperliquid']) {
  const errors = {};
  for (const v of order) {
    if (v === 'hyperliquid' && (!a.hl || a.hlScale)) continue;
    try {
      const bars = await candleSources[v](c, a, hours);
      if (bars.length >= 48) return { venue: v, bars, errors };
      errors[v] = '자료 부족';
    } catch (e) { errors[v] = e.kind || 'error'; }
  }
  throw new SourceError('all', JSON.stringify(errors));
}

// ── OI 이력(1시간, 한쪽 기준, 코인·주 단위) ───────────────
// 반환: Map(봉 시각 → 그 봉이 끝났을 때의 OI)
const oiSources = {
  binance: async (c, a, hours) => {
    const s = venueSymbol.binance(a), url = (q) => `${BN}/futures/data/openInterestHist?symbol=${s}&period=1h&limit=${Math.min(500, hours)}${q}`;
    let rows = await c.json(url(''));
    if (hours > 500 && rows.length === 500) rows = (await c.json(url(`&endTime=${rows[0].timestamp - H}`))).concat(rows);
    return snapshotsToEnds(rows.map((r) => [r.timestamp / H, +r.sumOpenInterest]));
  },
  bybit: async (c, a, hours) => {
    const out = []; let cursor = '';
    for (let n = 0; n < Math.ceil(hours / 200); n++) {
      const r = (await c.json(`${BY}/v5/market/open-interest?category=linear&symbol=${venueSymbol.bybit(a)}&intervalTime=1h&limit=${Math.min(200, hours)}${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)).result;
      for (const x of r?.list ?? []) out.push([+x.timestamp / H, num(x.singleOpenInterest) ?? +x.openInterest / 2]);
      if (!(cursor = r?.nextPageCursor)) break;
    }
    return snapshotsToEnds(out);
  },
  // OKX 이력은 브라우저에서 막혀 있어(CORS) 수집기에서만 읽힌다.
  okx: async (c, a, hours) => {
    const out = []; let end = '';
    for (let n = 0; n < Math.ceil(hours / 100); n++) {
      const r = await c.json(`${OK}/api/v5/rubik/stat/contracts/open-interest-history?instId=${venueSymbol.okx(a)}&period=1H&limit=100${end && `&end=${end}`}`);
      if (!r.data?.length) break;
      for (const x of r.data) out.push([+x[0] / H, +x[2]]);
      end = r.data.at(-1)[0]; await sleep(c.pause ?? 120); // 2초에 10번 제한
    }
    return snapshotsToEnds(out);
  },
};
// 정각에 찍힌 값은 바로 앞 봉이 끝났을 때의 값이다.
function snapshotsToEnds(rows) { return new Map(rows.map(([t, v]) => [t - 1, v])); }

// 게이트: OI·실제 청산·펀딩이 한 번에 온다. 진행 중인 봉은 계속 갱신되므로 값 자체가 "봉 끝" 값이다.
export async function gateStats(c, a, hours = 720) {
  const rows = await c.json(`${GT}/contract_stats?contract=${venueSymbol.gate(a)}&interval=1h&limit=${hours}`);
  const oi = new Map(), liq = new Map();
  for (const r of rows) {
    const t = r.time / 3600, px = +r.mark_price;
    if (px > 0) oi.set(t, +r.open_interest_usd / 2 / px);
    liq.set(t, [Math.round(+r.long_liq_usd || 0), Math.round(+r.short_liq_usd || 0)]);
  }
  return { oi, liq };
}

// OKX: 최근 24시간 청산 주문 목록 → 시간별 합계. 게이트보다 빠짐이 적어 금액 보정에 함께 쓴다.
// 반환: { from: 온전히 읽은 첫 시각, hours: Map(시각 → [롱 청산 USD, 숏 청산 USD]) }
export async function okxLiquidations(c, a, { maxPages = 10 } = {}) {
  const inst = venueSymbol.okx(a), url = `${OK}/api/v5/public/liquidation-orders?instType=SWAP&uly=${inst.replace('-SWAP', '')}&state=filled&limit=100`;
  const ct = +(await c.json(`${OK}/api/v5/public/instruments?instType=SWAP&instId=${inst}`)).data?.[0]?.ctVal;
  if (!(ct > 0)) return null;
  const hours = new Map(), now = Math.floor(Date.now() / H);
  let after = '', oldest = now, complete = false;
  for (let n = 0; n < maxPages; n++) {
    const rows = ((await c.json(url + (after && `&after=${after}`))).data ?? []).flatMap((x) => x.details ?? []);
    for (const x of rows) {
      const t = Math.floor(+x.ts / H), v = hours.get(t) ?? [0, 0];
      v[x.posSide === 'long' ? 0 : 1] += +x.sz * ct * +x.bkPx; hours.set(t, v); oldest = Math.min(oldest, t);
    }
    if (rows.length < 100 || rows.at(-1).ts === after) { complete = true; break; }
    after = rows.at(-1).ts; await sleep(c.pause ?? 60);
  }
  // 끝까지 읽었으면 24시간 전체가 온전하고, 중간에 멈췄으면 가장 오래된 시간은 일부만 담겨 있다.
  const from = complete ? now - 23 : oldest + 1;
  return { from, hours: new Map([...hours].filter(([t]) => t >= from).map(([t, v]) => [t, v.map(Math.round)])) };
}
export const alignLiq = (bars, r) => (r ? bars.map((b) => (b[0] >= r.from ? r.hours.get(b[0]) ?? [0, 0] : null)) : null);

// ── 지금 시점 값(한 번에 모든 종목) ─────────────────────
// 반환: { 거래소: { 종목id: { oi, usd, f8 } } }  f8 = 8시간 기준 펀딩비(%)
export async function currentBoard(c, assets, { gate = true } = {}) {
  const out = {}, errors = {};
  const run = async (name, fn) => { try { out[name] = await fn(); } catch (e) { errors[name] = e.kind || 'error'; } };
  const pick = (venue, list, key) => { const m = new Map(list.map((x) => [x[key], x])); return assets.map((a) => [a, m.get(venueSymbol[venue](a))]).filter(([, x]) => x); };
  await Promise.all([
    run('binance', async () => {
      const [prem, info, tick] = await Promise.all([c.json(`${BN}/fapi/v1/premiumIndex`), c.json(`${BN}/fapi/v1/fundingInfo`), c.json(`${BN}/fapi/v1/ticker/24hr`)]);
      const every = new Map(info.map((x) => [x.symbol, x.fundingIntervalHours])), t = new Map(tick.map((x) => [x.symbol, x]));
      const r = {};
      await Promise.all(pick('binance', prem, 'symbol').map(async ([a, x]) => {
        const oi = num((await c.json(`${BN}/fapi/v1/openInterest?symbol=${x.symbol}`)).openInterest), px = +x.markPrice;
        r[a.id] = { oi, usd: oi * px, f8: +x.lastFundingRate * 100 * (8 / (every.get(x.symbol) || 8)), px, chg: num(t.get(x.symbol)?.priceChangePercent) };
      }));
      return r;
    }),
    run('bybit', async () => Object.fromEntries(pick('bybit', (await c.json(`${BY}/v5/market/tickers?category=linear`)).result.list, 'symbol')
      .map(([a, x]) => { const oi = num(x.singleOpenInterest) ?? +x.openInterest / 2, px = +x.markPrice || +x.lastPrice; return [a.id, { oi, usd: oi * px, f8: +x.fundingRate * 100 * (8 / (+x.fundingIntervalHour || 8)), px, chg: num(x.price24hPcnt) * 100 }]; }))),
    run('okx', async () => {
      const [oi, fr] = await Promise.all([c.json(`${OK}/api/v5/public/open-interest?instType=SWAP`), c.json(`${OK}/api/v5/public/funding-rate?instId=ANY`).catch(() => ({ data: [] }))]);
      const f = new Map(fr.data.map((x) => [x.instId, +x.fundingRate * 100 * (8 / ((+x.nextFundingTime - +x.fundingTime) / H || 8))]));
      return Object.fromEntries(pick('okx', oi.data, 'instId').map(([a, x]) => [a.id, { oi: +x.oiCcy, usd: +x.oiUsd, f8: f.get(x.instId) ?? null, px: +x.oiUsd / +x.oiCcy }]));
    }),
    run('bitget', async () => Object.fromEntries(pick('bitget', (await c.json(`${BG}/api/v2/mix/market/tickers?productType=USDT-FUTURES`)).data, 'symbol')
      .map(([a, x]) => { const oi = +x.holdingAmount / 2, px = +x.markPrice || +x.lastPr; return [a.id, { oi, usd: oi * px, f8: null, px, chg: num(x.change24h) * 100 }]; }))),
    gate && run('gate', async () => {
      const [tick, info] = await Promise.all([c.json(`${GT}/tickers`), c.json(`${GT}/contracts`)]);
      const m = new Map(info.map((x) => [x.name, x]));
      return Object.fromEntries(pick('gate', tick, 'contract').map(([a, x]) => {
        const k = m.get(x.contract), px = +x.mark_price || +x.last, oi = (+x.total_size * +k.quanto_multiplier) / 2;
        return [a.id, { oi, usd: oi * px, f8: +x.funding_rate * 100 * (28800 / (+k.funding_interval || 28800)), px, chg: num(x.change_percentage) }];
      }));
    }),
    run('hyperliquid', async () => {
      const dexs = [...new Set(assets.filter((a) => a.hl).map((a) => (a.hl.includes(':') ? a.hl.split(':')[0] : '')))];
      const m = new Map();
      for (const [meta, ctx] of await Promise.all(dexs.map((dex) => c.hl({ type: 'metaAndAssetCtxs', ...(dex && { dex }) })))) meta.universe.forEach((u, i) => m.set(u.name, { ...ctx[i], lev: u.maxLeverage }));
      const r = {};
      for (const a of assets) {
        const x = a.hl && m.get(a.hl);
        if (!x) continue;
        const px = +x.markPx, oi = +x.openInterest / 2;
        r[a.id] = { oi, usd: oi * px, f8: +x.funding * 800, px, chg: (px / +x.prevDayPx - 1) * 100, lev: x.lev };
      }
      return r;
    }),
  ].filter(Boolean));
  return { venues: out, errors };
}

// ── 한 종목 자세히 ────────────────────────────────
// 화면·수집기가 함께 쓰는 정리된 형태로 돌려준다.
export async function assetHistory(c, a, { hours = 720, oi = ['binance', 'bybit', 'gate'], candleOrder } = {}) {
  const errors = {};
  const [cd, gt, ...hist] = await Promise.all([
    candles(c, a, hours, candleOrder),
    gateStats(c, a, hours).catch((e) => { errors.gate = e.kind || 'error'; return null; }),
    ...oi.filter((v) => v !== 'gate').map((v) => oiSources[v](c, a, hours).then((m) => [v, m]).catch((e) => { errors[v] = e.kind || 'error'; return [v, null]; })),
  ]);
  const bars = cd.bars.filter((b) => b[5] > 0 && b[4] > 0);
  const series = {};
  for (const [v, m] of [...hist, ['gate', gt?.oi]]) {
    if (!m?.size) continue;
    const col = align(bars, m);
    if (col) series[v] = col;
  }
  return { id: a.id, t: Date.now(), candleVenue: cd.venue, bars, oi: series, liq: bars.map((b) => gt?.liq.get(b[0]) ?? null), errors: { ...cd.errors, ...errors } };
}
// 빈칸은 바로 앞 값으로 채운다. 앞부분이 너무 비어 있으면 그 거래소는 쓰지 않는다.
export function align(bars, m) {
  let last = null, missing = 0;
  const col = bars.map((b) => { const v = m.get(b[0]); if (v > 0) last = v; else if (last == null) missing++; return last; });
  if (missing > bars.length * 0.5) return null;
  const first = col.find((x) => x != null);
  return col.map((x) => x ?? first);
}

// ── 옵션 ─────────────────────────────────────────
export const deribitChain = async (c, base) => (await c.json(`https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${base.includes('_') ? 'USDC' : base}&kind=option`, { timeout: 25000 })).result;
export const occSeries = (c, symbol) => c.text(`https://marketdata.theocc.com/series-search?symbolType=U&symbol=${symbol}`, { timeout: 30000 });
