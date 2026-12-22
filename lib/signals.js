// 봇·전략이 읽는 파일 만들기
import { VENUES } from './assets.js';
import { round } from './options.js';

export const SCHEMA = 'derivs-dashboard/signals@1';
export const FIELDS = {
  price: '현재가', chg24hPct: '24시간 가격 변화(%)', oiUsd: '미결제약정 합계(USD, 한쪽 기준)',
  oiChg4hPct: '4시간 OI 변화(%, 수량 기준). oiChgVenues의 거래소만 본 값', oiChg24hPct: '24시간 OI 변화(%, 수량 기준). oiChgVenues의 거래소만 본 값', oiChgVenues: 'OI 변화를 잰 거래소. binance가 없으면 시장 전체와 부호까지 다를 수 있음', funding8hPct: '펀딩비(8시간 환산 %, OI 가중 평균)',
  regime: 'long_build 상승+OI증가 · short_cover 상승+OI감소 · short_build 하락+OI증가 · long_exit 하락+OI감소 · quiet 뚜렷하지 않음 · null 바이낸스를 못 읽어 판단하지 않음',
  'liqEst.below / above': '[추정] 아래(롱 청산)·위(숏 청산)에서 두꺼운 구간 3곳, 15% 안. usd = 실제 청산 기록으로 보정한 예상 청산액. 자릿수 수준의 어림값',
  'liqEst.nearBelow / nearAbove': '[추정] 5% 안에서 가장 두꺼운 구간',
  'liqEst.within': '[추정] 2·5·10% 움직였을 때 청산될 것으로 보는 금액 누계',
  'liqEst.skill': '모델이 실제 청산을 설명한 정도(-1~1). 0.3 이상 쓸 만함, 0.15 미만은 참고만',
  liq24h: '[실측] 최근 24시간 실제 청산액(게이트+OKX, venues는 읽힌 시간)',
  hlWhales: '[실측] 하이퍼리퀴드 상위 계정의 실제 청산가 묶음. below/above는 금액 큰 순, nearBelow/nearAbove는 10% 안에서 가장 두꺼운 곳. coverLongPct/coverShortPct = 전체 포지션 중 잡힌 비율',
  options: '옵션 요약. pcOi 풋÷콜 OI, maxPain 맥스페인, expMovePct 만기까지 예상 변동폭(%), callWall45d·putWall45d OI가 가장 많은 행사가, gammaFlip 감마 전환가(딜러 가정). 미국 주식은 재배포할 수 없는 자료라 공개 파일에서는 비어 있음',
  venues: '거래소별 OI(USD, 한쪽 기준)', coverage: '이번 계산에 들어간 거래소',
};

export function buildSignals({ t, rows, sources }) {
  return {
    schema: SCHEMA, generatedAt: new Date(t).toISOString(),
    notice: 'liqEst는 추정치이고 가격 방향을 예측하지 못함(README의 시험 결과). liq24h·hlWhales·oiUsd는 실측치. 투자 조언이 아님.',
    sources, fields: FIELDS, assets: Object.fromEntries(rows.map((r) => [r.id, r])),
  };
}

export function signalRow(asset, summary, { venues = {}, hl = null, options = null } = {}) {
  const v = Object.fromEntries(VENUES.map(([k]) => [k, venues[k]?.usd ? Math.round(venues[k].usd) : null]).filter(([, x]) => x));
  const slim = (l) => l?.map(({ price, distPct, usd }) => ({ price: sig(price), distPct, usd })) ?? null;
  const e = summary.liqEst;
  return {
    id: asset.id, name: asset.name, group: asset.group, ...summary, price: sig(summary.price, 6),
    liqEst: e ? { ...e, below: slim(e.below), above: slim(e.above), nearBelow: e.nearBelow && slim([e.nearBelow])[0], nearAbove: e.nearAbove && slim([e.nearAbove])[0] } : null,
    hlWhales: hl ? { below: slim(hl.below), above: slim(hl.above), nearBelow: hl.nearBelow ? slim([hl.nearBelow])[0] : null, nearAbove: hl.nearAbove ? slim([hl.nearAbove])[0] : null, within10: hl.within10 ?? null, coverLongPct: hl.coverLongPct, coverShortPct: hl.coverShortPct, asOf: hl.asOf } : null,
    options, venues: v, coverage: Object.keys(v),
  };
}
export const sig = (x, n = 5) => (x == null ? null : +(+x).toPrecision(n));

const usd = (x) => (x == null ? '-' : x >= 1e9 ? `$${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : `$${Math.round(x / 1e3)}K`);
const pct = (x, d = 1) => (x == null ? '-' : `${x > 0 ? '+' : ''}${x.toFixed(d)}%`);
const RT = { long_build: '상승+OI증가', short_cover: '상승+OI감소', short_build: '하락+OI증가', long_exit: '하락+OI감소', quiet: '중립' };

// 글로 읽는 봇(그록봇 등)용: 한 종목 한 줄. JSON 전체보다 훨씬 짧다.
export function briefText(sig1) {
  const rows = Object.values(sig1.assets), part = rows.some((r) => !r.regime); // 바이낸스를 못 읽었으면 OI 증감과 흐름은 싣지 않는다
  const lines = [`파생 요약 ${sig1.generatedAt} (청산 구간은 추정이며 방향 예측력 없음, 나머지는 실측${part ? '. 바이낸스·바이비트가 빠진 OI라 증감과 흐름은 싣지 않음' : ''})`, `종목 | 가격(24h) | OI${part ? '' : '(24h)'} | 펀딩8h${part ? '' : ' | 흐름'} | 청산 추정 5%안 아래/위 | HL고래 청산 아래/위 | 옵션 풋콜·맥스페인·벽`];
  for (const r of rows) {
    const c = (x) => (x ? `${sig(x.price)}(${pct(x.distPct)},${usd(x.usd)})` : '-'), e = r.liqEst, h = r.hlWhales, o = r.options;
    lines.push([r.id, `${r.price}(${pct(r.chg24hPct)})`, part ? usd(r.oiUsd) : `${usd(r.oiUsd)}(${pct(r.oiChg24hPct)})`, r.funding8hPct == null ? '-' : pct(r.funding8hPct, 3), ...(part ? [] : [RT[r.regime]]),
      e ? `${c(e.nearBelow)}/${c(e.nearAbove)}${e.skill < 0.15 ? ' 신뢰낮음' : ''}` : '-', h ? `${c(h.below?.[0])}/${c(h.above?.[0])}` : '-',
      o ? `${o.pcOi}·${o.week?.maxPain}(${o.week?.expiry.slice(5)})·풋${o.putWall45d ?? '-'}/콜${o.callWall45d ?? '-'}` : '-'].join(' | '));
  }
  return lines.join('\n') + '\n';
}

// 나중에 전략 검증에 쓰도록 매시간 한 줄씩 쌓는 기록
export const HISTORY_HEAD = 't,id,price,oiUsd,oiChg24hPct,funding8hPct,liqLong24h,liqShort24h,nearBelowPx,nearBelowUsd,nearAbovePx,nearAboveUsd,long5pctUsd,short5pctUsd,skill,pcOi,weekMaxPain,gammaFlip,hlBelowPx,hlBelowUsd,hlAbovePx,hlAboveUsd,venues,hlNearBelowPx,hlNearBelowUsd,hlNearAbovePx,hlNearAboveUsd,hlLong10Usd,hlShort10Usd,putWall45d,callWall45d,expMovePct'; // 새 항목은 끝에만 붙인다(지난 줄을 그대로 읽을 수 있게)
export function historyRow(t, r) {
  const e = r.liqEst, o = r.options, h = r.hlWhales;
  return [new Date(t).toISOString().slice(0, 16) + 'Z', r.id, r.price, r.oiUsd, r.oiChg24hPct, r.funding8hPct, r.liq24h?.longUsd, r.liq24h?.shortUsd,
    sig(e?.nearBelow?.price), e?.nearBelow?.usd, sig(e?.nearAbove?.price), e?.nearAbove?.usd, e?.within?.[5]?.longUsd, e?.within?.[5]?.shortUsd, e?.skill,
    o?.pcOi, o?.week?.maxPain, o?.gammaFlip, h?.below?.[0]?.price, h?.below?.[0]?.usd, h?.above?.[0]?.price, h?.above?.[0]?.usd, r.coverage?.length,
    h?.nearBelow?.price, h?.nearBelow?.usd, h?.nearAbove?.price, h?.nearAbove?.usd, h?.within10?.longUsd, h?.within10?.shortUsd, o?.putWall45d, o?.callWall45d, o?.week?.expMovePct].map((x) => x ?? '').join(',');
}
export { round };
