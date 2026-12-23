// 볼 종목 목록. 줄을 추가하거나 지우면 화면·수집기에 함께 반영된다.
// profile: 레버리지 가정(lib/model.js) · hl: 하이퍼리퀴드 이름 · deribit/occ: 옵션 출처 · 나머지는 거래소별로 이름이 다를 때만 적는다.
export const GROUPS = [
  ['crypto', '코인'],
  ['us', '미국 주식'],
  ['kr', '한국 주식'],
  ['index', '지수·ETF'],
  ['cmd', '원자재'],
];

export const ASSETS = [
  { id: 'BTC', name: '비트코인', group: 'crypto', profile: 'major', hl: 'BTC', deribit: 'BTC' },
  { id: 'ETH', name: '이더리움', group: 'crypto', profile: 'major', hl: 'ETH', deribit: 'ETH' },
  { id: 'SOL', name: '솔라나', group: 'crypto', profile: 'alt', hl: 'SOL', deribit: 'SOL_USDC' },
  { id: 'HYPE', name: '하이프', group: 'crypto', profile: 'alt', hl: 'HYPE', deribit: 'HYPE_USDC' },
  { id: 'XRP', name: '리플', group: 'crypto', profile: 'alt', hl: 'XRP', deribit: 'XRP_USDC' },
  { id: 'ZEC', name: '지캐시', group: 'crypto', profile: 'alt', hl: 'ZEC' },
  { id: 'TAO', name: '비트텐서', group: 'crypto', profile: 'alt', hl: 'TAO' },
  { id: 'NEAR', name: '니어', group: 'crypto', profile: 'alt', hl: 'NEAR' },
  { id: 'WLD', name: '월드코인', group: 'crypto', profile: 'alt', hl: 'WLD' },
  { id: 'XMR', name: '모네로', group: 'crypto', profile: 'alt', hl: 'XMR' },
  { id: 'ENA', name: '에테나', group: 'crypto', profile: 'alt', hl: 'ENA' },
  { id: 'STRK', name: '스타크넷', group: 'crypto', profile: 'alt', hl: 'STRK' },

  { id: 'NVDA', name: '엔비디아', group: 'us', profile: 'stock', hl: 'xyz:NVDA', occ: 'NVDA' },
  { id: 'TSLA', name: '테슬라', group: 'us', profile: 'stock', hl: 'xyz:TSLA', occ: 'TSLA' },
  { id: 'GOOGL', name: '구글', group: 'us', profile: 'stock', hl: 'xyz:GOOGL', occ: 'GOOGL' },
  { id: 'AAPL', name: '애플', group: 'us', profile: 'stock', hl: 'xyz:AAPL', occ: 'AAPL' },
  { id: 'AMZN', name: '아마존', group: 'us', profile: 'stock', hl: 'xyz:AMZN', occ: 'AMZN' },
  { id: 'META', name: '메타', group: 'us', profile: 'stock', hl: 'xyz:META', occ: 'META' },
  { id: 'MSFT', name: '마이크로소프트', group: 'us', profile: 'stock', hl: 'xyz:MSFT', occ: 'MSFT' },
  { id: 'AMD', name: 'AMD', group: 'us', profile: 'stock', hl: 'xyz:AMD', occ: 'AMD', bybit: 'AMDSTOCKUSDT' },
  { id: 'MU', name: '마이크론', group: 'us', profile: 'stock', hl: 'xyz:MU', occ: 'MU' },
  { id: 'SNDK', name: '샌디스크', group: 'us', profile: 'stock', hl: 'xyz:SNDK', occ: 'SNDK' },
  { id: 'INTC', name: '인텔', group: 'us', profile: 'stock', hl: 'xyz:INTC', occ: 'INTC' },
  { id: 'MSTR', name: '스트래티지', group: 'us', profile: 'stock', hl: 'xyz:MSTR', occ: 'MSTR' },
  { id: 'COIN', name: '코인베이스', group: 'us', profile: 'stock', hl: 'xyz:COIN', occ: 'COIN' },
  { id: 'CRCL', name: '서클', group: 'us', profile: 'stock', hl: 'xyz:CRCL', occ: 'CRCL' },
  { id: 'ANT', name: '앤트로픽', group: 'us', profile: 'stock', hl: 'xyz:ANT', occ: 'ANT', okx: 'ANTHROPIC-USDT-SWAP' },
  { id: 'SPCX', name: '스페이스X', group: 'us', profile: 'stock', hl: 'xyz:SPCX', occ: 'SPCX' },
  { id: 'PLTR', name: '팔란티어', group: 'us', profile: 'stock', hl: 'xyz:PLTR', occ: 'PLTR' },

  { id: 'SKHYNIX', name: 'SK하이닉스', group: 'kr', profile: 'stock', hl: 'xyz:SKHX' },
  { id: 'SAMSUNG', name: '삼성전자', group: 'kr', profile: 'stock', hl: 'xyz:SMSN' },
  { id: 'HYUNDAI', name: '현대차', group: 'kr', profile: 'stock', hl: 'xyz:HYUNDAI' },

  // 하이퍼리퀴드는 지수(SP500·XYZ100)로 상장돼 있어 가격 비율로 ETF 단위에 맞춘다.
  { id: 'SPY', name: 'S&P500 (SPY)', group: 'index', profile: 'index', hl: 'xyz:SP500', hlScale: true, occ: 'SPY' },
  { id: 'QQQ', name: '나스닥100 (QQQ)', group: 'index', profile: 'index', hl: 'xyz:XYZ100', hlScale: true, occ: 'QQQ' },
  { id: 'SOXL', name: '반도체 3배 (SOXL)', group: 'index', profile: 'stock', hl: 'xyz:SOXL', occ: 'SOXL' },
  { id: 'EWY', name: '한국 (EWY)', group: 'index', profile: 'index', hl: 'xyz:EWY', occ: 'EWY' },
  { id: 'KORU', name: '한국 3배 (KORU)', group: 'index', profile: 'stock', hl: 'xyz:KORU', occ: 'KORU' },
  { id: 'DRAM', name: '메모리 ETF (DRAM)', group: 'index', profile: 'stock', hl: 'xyz:DRAM', occ: 'DRAM' },

  { id: 'XAU', name: '금', group: 'cmd', profile: 'index', hl: 'xyz:GOLD' },
  { id: 'XAG', name: '은', group: 'cmd', profile: 'index', hl: 'xyz:SILVER' },
  { id: 'CL', name: '원유 (WTI)', group: 'cmd', profile: 'index', hl: 'xyz:CL' },
];

export const byId = Object.fromEntries(ASSETS.map((a) => [a.id, a]));
export const venueSymbol = {
  binance: (a) => a.binance ?? `${a.id}USDT`,
  bybit: (a) => a.bybit ?? `${a.id}USDT`,
  okx: (a) => a.okx ?? `${a.id}-USDT-SWAP`,
  bitget: (a) => a.bitget ?? `${a.id}USDT`,
  gate: (a) => a.gate ?? `${a.id}_USDT`,
};
// 화면 색은 이 순서로 고정된다(색각 이상에서도 구분되도록 검사한 순서). 순서를 바꾸면 색도 바뀐다.
export const VENUES = [
  ['binance', '바이낸스'],
  ['bybit', '바이비트'],
  ['gate', '게이트'],
  ['okx', 'OKX'],
  ['bitget', '비트겟'],
  ['hyperliquid', '하이퍼리퀴드'],
];
