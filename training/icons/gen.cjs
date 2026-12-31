// worker: makes samples. args: part parts out seed mode
const fs=require('fs');const {draw,clutter,seeded,look,SIDE}=require('./make.cjs');
const [,,part,parts,tag,seed,scale]=process.argv;const old=JSON.parse(fs.readFileSync('list.json')),at=new Map(old.map((o,i)=>[o.f,i]));
const list=JSON.parse(fs.readFileSync('list.json')).filter(o=>at.has(o.f)),masks=fs.readFileSync('masks.bin'),text=fs.existsSync('text.bin')?fs.readFileSync('text.bin'):Buffer.alloc(0);
const labels=['other',...[...new Set(list.map(o=>o.label))].filter(l=>l!=='other').sort()];if(part==='0')fs.writeFileSync('labels.json',JSON.stringify(labels));
const count={};for(const o of list)if(!o.held)count[o.label]=(count[o.label]??0)+1;
const SL=new Set(labels.filter(l=>l.endsWith(' off')).map(l=>l.slice(0,-4)));const held=tag==='held',r=seeded(+seed*1000+ +part);const X=[],Y=[],W=[];
const put=(o,y,w)=>{const v=look(o.px,o.w,o.h);if(v?.view){X.push(v.view);Y.push(y);W.push(w);}};
list.forEach((o,i)=>{if(o.held!==held||i%parts!=part)return;const off=at.get(o.f)*4096,y=labels.indexOf(o.label);if(y<0)return;
 const n=held?3:o.label==='other'?1+(r()<.6):Math.max(3,Math.min(40,Math.round(1300/count[o.label])));
 for(let k=0;k<n*(+scale||1);k++)put(draw(masks,off,r),y,o.label==='other'?1:1);
 if(!held&&SL.has(o.label))for(let k=0;k<Math.ceil(n*.35);k++)put(draw(masks,off,r,{slash:true}),labels.indexOf(o.label+' off'),1);});
if(!held){for(let k=0;k<6000/parts;k++)put(clutter(r),0,1);}
const T=text.length/4096;for(let k=part|0;k<T;k+=+parts){const h=k%8===0;if(h!==held)continue;for(let j=0;j<3;j++)put(draw(text,k*4096,r),0,1);}
fs.writeFileSync(`${tag}.${part}.x`,Buffer.concat(X));fs.writeFileSync(`${tag}.${part}.y`,Buffer.from(Uint16Array.from(Y).buffer));
