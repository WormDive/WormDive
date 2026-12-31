// weights.json of the training as src/icon-model: normalization is worked into the convolutions, and numbers become small ones.
const fs=require('fs');const w=JSON.parse(fs.readFileSync('weights.json')),labels=JSON.parse(fs.readFileSync('labels.json'));
const conv=w.filter(e=>e.shape.length===4||e.shape.length===2),steps=[1,2,1,2,1,2,1];const vec=w.filter(e=>e.shape.length===1);
const g=n=>w.filter(e=>e.name?.includes(n));const layers=[],out=[];
const add=(W,b,from,to,side,step)=>{const s=new Float32Array(to);W.forEach((v,i)=>{s[i%to]=Math.max(s[i%to],Math.abs(v));});for(let i=0;i<to;i++)s[i]=s[i]/127||1;out.push(Buffer.from(s.buffer),Buffer.from(Float32Array.from(b).buffer),Buffer.from(Int8Array.from(W,(v,i)=>Math.round(v/s[i%to])).buffer));layers.push({from,to,step,side});};
// order in the file: trainable first or by layer; found by shape
const kernels=w.filter(e=>e.shape.length===4),dense=w.find(e=>e.shape.length===2),names=w.map(e=>e.name);
let rest=w.filter(e=>e.shape.length===1);const db=rest.find(e=>e.shape[0]===labels.length&&!/norm/i.test(e.name));rest=rest.filter(e=>e!==db);
kernels.forEach((k,i)=>{const n=k.shape[3],of=(t)=>{const m=rest.filter(e=>e.name.includes(t));return m[i].data;};const ga=of('gamma'),be=of('beta'),me=of('moving_mean'),va=of('moving_variance');const m=ga.map((x,j)=>x/Math.sqrt(va[j]+1e-3));add(k.data.map((v,j)=>v*m[j%n]),be.map((b,j)=>b-me[j]*m[j]),k.shape[2],n,3,steps[i]);});
add(dense.data,db.data,dense.shape[0],dense.shape[1],1,1);
const dir=process.env.WORMDIVE + '/src/icon-model';fs.mkdirSync(dir,{recursive:true});const b=Buffer.concat(out);fs.writeFileSync(dir+'/model.bin',b);fs.writeFileSync(dir+'/model.json',JSON.stringify({labels,layers,scale:+(process.env.SCALE||1)})+'\n');console.log('bytes',b.length);
