// 거래소 응답을 흉내 내는 시험용 클라이언트. 정리된 자료를 각 거래소의 원래 응답 모양으로 되돌려 준다.
import { ASSETS, venueSymbol } from '../lib/assets.js';
import { SourceError } from '../lib/sources.js';

const H = 3600000;
const HOST = { 'fapi.binance.com': 'binance', 'api.bybit.com': 'bybit', 'www.okx.com': 'okx', 'api.bitget.com': 'bitget', 'api.gateio.ws': 'gate', 'www.deribit.com': 'deribit', 'marketdata.theocc.com': 'occ', 'stats-data.hyperliquid.xyz': 'hyperliquid' };

export function makeReplay({ hist, opt = {}, occ = {}, hlPos = {}, okxLiq = {}, blocked = [], noOkxHistory = false, wallets = 20 }) {
  const calls = {}, assets = ASSETS.filter((a) => hist[a.id]);
  const find = (v, s) => assets.find((a) => venueSymbol[v](a) === s);
  const V = (v) => assets.map((a) => [a, hist[a.id].venues[v]]).filter(([, x]) => x);
  const enter = (v) => { calls[v] = (calls[v] || 0) + 1; if (blocked.includes(v)) throw new SourceError('blocked', 'HTTP 451'); };
  const users = Array.from({ length: wallets }, (_, i) => `0x${String(i).padStart(40, '0')}`);

  async function json(url) {
    const u = new URL(url), v = HOST[u.hostname], q = u.searchParams, p = u.pathname;
    enter(v);
    if (v === 'binance') {
      if (p.endsWith('/premiumIndex')) return V(v).map(([a, x]) => ({ symbol: venueSymbol[v](a), markPrice: String(x.px), lastFundingRate: String(x.f8 / 100) }));
      if (p.endsWith('/fundingInfo')) return V(v).map(([a]) => ({ symbol: venueSymbol[v](a), fundingIntervalHours: 8 }));
      if (p.endsWith('/ticker/24hr')) return V(v).map(([a, x]) => ({ symbol: venueSymbol[v](a), priceChangePercent: String(x.chg) }));
      const h = hist[find(v, q.get('symbol')).id];
      if (p.endsWith('/openInterest')) return { openInterest: String(h.venues[v].oi) };
      if (p.endsWith('/klines')) return h.bars.slice(-q.get('limit')).map((b) => [b[0] * H, ...b.slice(1, 6).map(String), 0, String(b[5] * b[6])]);
      if (p.endsWith('/openInterestHist')) {
        const end = q.get('endTime') ? +q.get('endTime') : Infinity;
        return h.bars.map((b, i) => ({ timestamp: (b[0] + 1) * H, sumOpenInterest: String(h.oi.binance[i]) })).filter((r) => r.timestamp <= end).slice(-q.get('limit'));
      }
    }
    if (v === 'bybit') {
      if (p.endsWith('/tickers')) return { result: { list: V(v).map(([a, x]) => ({ symbol: venueSymbol[v](a), markPrice: x.px, openInterest: String(x.oi * 2), singleOpenInterest: String(x.oi), fundingRate: x.f8 / 100, fundingIntervalHour: '8', price24hPcnt: x.chg / 100 })) } };
      const h = hist[find(v, q.get('symbol')).id], from = +(q.get('cursor') || 0), n = +q.get('limit');
      const all = h.bars.map((b, i) => ({ timestamp: String((b[0] + 1) * H), openInterest: String(h.oi.bybit[i] * 2), singleOpenInterest: String(h.oi.bybit[i]) })).reverse();
      return { result: { list: all.slice(from, from + n), nextPageCursor: from + n < all.length ? String(from + n) : '' } };
    }
    if (v === 'okx') {
      if (p.endsWith('/funding-rate')) return { data: V(v).map(([a, x]) => ({ instId: venueSymbol[v](a), fundingRate: String(x.f8 / 100), fundingTime: '0', nextFundingTime: String(8 * H) })) };
      if (p.endsWith('/instruments')) return { data: [{ ctVal: '0.1' }] };
      if (p.endsWith('/liquidation-orders')) {
        const a = assets.find((x) => venueSymbol.okx(x) === q.get('uly') + '-SWAP'), h = hist[a.id], after = q.get('after') ? +q.get('after') : Infinity;
        const px = h.bars.at(-1)[4], rows = Object.entries(okxLiq[a.id]?.h ?? {}).flatMap(([t, [l, s]]) => [['long', l], ['short', s]].filter(([, v]) => v > 0).map(([posSide, v], i) => ({ ts: String(t * H + 1000 + i), posSide, bkPx: String(px), sz: String(v / px / 0.1) })));
        return { data: [{ details: rows.filter((r) => +r.ts < after).sort((x, y) => y.ts - x.ts).slice(0, 100) }] };
      }
      if (p.endsWith('/open-interest')) return { data: V(v).map(([a, x]) => ({ instId: venueSymbol[v](a), oiCcy: String(x.oi), oiUsd: String(x.usd) })) };
      if (noOkxHistory) throw new SourceError('network', 'CORS');
      const a = find(v, q.get('instId')), h = hist[a.id], k = h.venues.okx.oi / h.oi.gate.at(-1), end = q.get('end') ? +q.get('end') : Infinity;
      return { data: h.bars.map((b, i) => [String((b[0] + 1) * H), '0', String(h.oi.gate[i] * k), '0']).filter((r) => +r[0] < end).reverse().slice(0, 100) };
    }
    if (v === 'bitget') return { data: V(v).map(([a, x]) => ({ symbol: venueSymbol[v](a), markPrice: x.px, holdingAmount: String(x.oi * 2), change24h: x.chg / 100 })) };
    if (v === 'gate') {
      if (p.endsWith('/tickers')) return V(v).map(([a, x]) => ({ contract: venueSymbol[v](a), mark_price: String(x.px), total_size: String((x.oi * 2) / 0.01), funding_rate: String(x.f8 / 100), change_percentage: String(x.chg) }));
      if (p.endsWith('/contracts')) return V(v).map(([a]) => ({ name: venueSymbol[v](a), quanto_multiplier: '0.01', funding_interval: 28800 }));
      const h = hist[find(v, q.get('contract')).id], n = +q.get('limit');
      if (p.endsWith('/candlesticks')) return h.bars.slice(-n).map((b) => ({ t: b[0] * 3600, o: String(b[1]), h: String(b[2]), l: String(b[3]), c: String(b[4]), sum: String(b[5] * b[6] * 0.2) }));
      if (p.endsWith('/contract_stats')) return h.bars.map((b, i) => ({ time: b[0] * 3600, mark_price: b[4], open_interest_usd: h.oi.gate[i] * 2 * b[4], long_liq_usd: h.liq[i]?.[0] ?? 0, short_liq_usd: h.liq[i]?.[1] ?? 0 })).slice(-n);
    }
    if (v === 'deribit') return { result: opt[q.get('currency')] ?? [] };
    if (v === 'hyperliquid') return { leaderboardRows: users.map((a, i) => ({ ethAddress: a, accountValue: String(1e6 - i), windowPerformances: [['month', { vlm: '1' }]] })) };
    throw new Error('시험용 주소가 아님: ' + url);
  }
  async function text(url) {
    enter('occ');
    const s = new URL(url).searchParams.get('symbol');
    if (!occ[s]) return `No data exists for ${s} symbol`;
    return occ[s];
  }
  async function hl(body) {
    enter('hyperliquid');
    if (body.type === 'metaAndAssetCtxs') {
      const list = assets.filter((a) => a.hl && hist[a.id].venues.hyperliquid && (body.dex ? a.hl.startsWith(body.dex + ':') : !a.hl.includes(':')));
      return [{ universe: list.map((a) => ({ name: a.hl, maxLeverage: hist[a.id].venues.hyperliquid.lev })) }, list.map((a) => { const x = hist[a.id].venues.hyperliquid; return { markPx: String(x.px), openInterest: String(x.oi * 2), funding: String(x.f8 / 800), prevDayPx: String(x.px / (1 + x.chg / 100)) }; })];
    }
    if (body.type === 'clearinghouseState') {
      const n = users.indexOf(body.user), out = [];
      for (const [coin, list] of Object.entries(hlPos)) if ((coin.includes(':') ? coin.split(':')[0] : '') === (body.dex ?? '')) list.forEach(([szi, liq], i) => { if (i % users.length === n) out.push({ position: { coin, szi: String(szi), liquidationPx: liq == null ? null : String(liq) } }); });
      return { assetPositions: out };
    }
    if (body.type === 'candleSnapshot') { const a = assets.find((x) => x.hl === body.req.coin); return hist[a.id].bars.map((b) => ({ t: b[0] * H, o: b[1], h: b[2], l: b[3], c: b[4], v: b[5] })); }
    throw new Error('시험용 요청이 아님: ' + body.type);
  }
  return { json, text, hl, calls, pause: 0 };
}
export const bookSummary = (l) => l.map(([instrument_name, open_interest, mark_iv, mark_price, underlying_price, volume_usd]) => ({ instrument_name, open_interest, mark_iv, mark_price, underlying_price, volume_usd }));
