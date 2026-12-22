// 하이퍼리퀴드는 모든 계정의 포지션이 공개돼 있어 "진짜 청산가"를 읽을 수 있다.
// 전부 훑기에는 계정이 너무 많아, 잔고가 큰 순서로 N개만 읽는다(보통 전체 포지션의 40~70%). 지갑 주소는 저장하지 않는다.
export async function scanHyperliquid(c, coins, { accounts = 600, perSecond = 7, log = () => {} } = {}) {
  const t0 = Date.now();
  const board = await c.json('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard', { timeout: 90000 });
  const list = board.leaderboardRows
    .map((x) => ({ a: x.ethAddress, v: +x.accountValue, vol: +(x.windowPerformances.find(([k]) => k === 'month')?.[1]?.vlm || 0) }))
    .filter((x) => x.vol > 0 && x.v > 0).sort((x, y) => y.v - x.v).slice(0, accounts);
  const dexs = [...new Set(coins.map((x) => (x.includes(':') ? x.split(':')[0] : '')))];
  const jobs = list.flatMap((x) => dexs.map((dex) => ({ user: x.a, dex })));
  const want = new Set(coins), pos = Object.fromEntries(coins.map((x) => [x, []]));
  let i = 0, ok = 0, fail = 0;
  const lanes = 5, gap = (1000 * lanes) / perSecond;
  await Promise.all(Array.from({ length: lanes }, async (_, n) => {
    await sleep(n * (gap / lanes));
    while (i < jobs.length) {
      const j = jobs[i++], started = Date.now();
      for (let tries = 0; ; tries++) {
        try {
          const r = await c.hl({ type: 'clearinghouseState', user: j.user, ...(j.dex && { dex: j.dex }) });
          for (const { position: p } of r.assetPositions ?? []) if (want.has(p.coin)) pos[p.coin].push([+p.szi, p.liquidationPx == null ? null : +p.liquidationPx]);
          ok++; break;
        } catch (e) {
          if (tries >= 3) { fail++; break; }
          await sleep(e.kind === 'busy' ? 10000 : 1500);
        }
      }
      if (ok % 300 === 0) log(`하이퍼리퀴드 ${ok}/${jobs.length}`);
      await sleep(Math.max(0, gap - (Date.now() - started)));
    }
  }));
  return { t: t0, accounts: list.length, ok, fail, pos };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
