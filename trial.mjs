import fs from 'node:fs';
const J=(f)=>JSON.parse(fs.readFileSync('out/'+f,'utf8')),N=(m)=>console.log('::notice::TRIAL '+m);
const s=J('status.json');N(`초 ${process.env.SEC} 상태 ${JSON.stringify(s.status)} 실패 ${JSON.stringify(s.failed)}`);
const ids=['TAO','NEAR','WLD','XMR','ENA','STRK','PLTR','KORU','DRAM','XAG','XAU','BTC'];
const row=(id)=>{const j=J(`signals/${id}.json`),L=j.liqEst??{};return `${id} px ${j.price} oi ${Math.round(j.oiUsd/1e6)}M skill ${L.skill} cov ${JSON.stringify(j.coverage)} below ${JSON.stringify(L.nearBelow)} above ${JSON.stringify(L.nearAbove)} whale ${JSON.stringify(j.hlWhales?.within10)} liq ${JSON.stringify(j.liq24h)} fund ${j.funding8hPct} us ${fs.existsSync('out/us/'+id+'.json')}`};
N(ids.slice(0,6).map(row).join(' || '));N(ids.slice(6).map(row).join(' || '));
const h=fs.readdirSync('out/history').sort().at(-1),l=fs.readFileSync('out/history/'+h,'utf8').trim().split('\n'),t=l.at(-1).split(',')[0];
N(`기록 마지막 시각 ${t} 줄 ${l.filter(x=>x.startsWith(t)).length} brief ${fs.statSync('out/brief.txt').size}B signals ${fs.readdirSync('out/signals').length} 크기 ${JSON.stringify(ids.map(i=>fs.statSync(`out/signals/${i}.json`).size))}`);
