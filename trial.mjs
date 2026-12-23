import fs from 'node:fs';
const J=(f)=>JSON.parse(fs.readFileSync('out/'+f,'utf8')),N=(m)=>console.log('::notice::TRIAL '+m);
const s=J('status.json');N(`초 ${process.env.SEC} 상태 ${JSON.stringify(s.status)} 실패 ${JSON.stringify(s.failed)}`);
const ids=['TAO','NEAR','WLD','XMR','ENA','STRK','PLTR','KORU','DRAM','XAG','XAU','BTC'];
for(let i=0;i<ids.length;i+=6)N(ids.slice(i,i+6).map(id=>{const w=J(`signals/${id}.json`).hlWhales;return id+' '+JSON.stringify(w)}).join(' || '));
