// 잠긴 미국 주식 옵션 자료 읽기(하네스·전략용)
//   US_OPTIONS_KEY=암호문구 node read-us.mjs            전 종목 요약
//   US_OPTIONS_KEY=암호문구 node read-us.mjs NVDA       한 종목의 만기·행사가별 OI  [만기, [[행사가, 콜, 풋], …]]
//   US_OPTIONS_KEY=암호문구 node read-us.mjs history    날짜별 기록
import { unseal } from './lib/seal.js';

const from = process.env.DERIVS_DATA ?? 'https://raw.githubusercontent.com/bsw4271-creator/derivs-dashboard/data/', name = process.argv[2] ?? 'summary';
if (!process.env.US_OPTIONS_KEY) throw new Error('US_OPTIONS_KEY가 없습니다');
const res = await fetch(`${from}us/${name}.json`);
if (!res.ok) throw new Error(`us/${name}.json HTTP ${res.status}`);
const data = await unseal(process.env.US_OPTIONS_KEY, await res.json()).catch(() => { throw new Error('암호문구가 맞지 않습니다'); });
console.log(JSON.stringify(data, null, 1));
