const fs=require('fs'),path=require('path');const dir=process.cwd()+'/';
(async()=>{try{const list=JSON.parse(fs.readFileSync(dir+'list.json')),N=64;const c=new OffscreenCanvas(N,N),g=c.getContext('2d',{willReadFrequently:true});
const out=Buffer.alloc(list.length*N*N);let bad=0,next=0;
const one=async(i)=>{let s=fs.readFileSync(dir+'node_modules/'+list[i].f,'utf8');s=s.replace(/<svg([^>]*)>/,(m,a)=>{if(!/viewBox/.test(a)){const w=/width="([\d.]+)/.exec(a),h=/height="([\d.]+)/.exec(a);a+=` viewBox="0 0 ${w?w[1]:24} ${h?h[1]:24}"`;}a=a.replace(/\s(width|height)="[^"]*"/g,'');if(!/xmlns=/.test(a))a+=' xmlns="http://www.w3.org/2000/svg"';return `<svg${a} width="64" height="64">`;}).replace('<svg','<svg style="color:#000"').replace(/ class="ionicon[^"]*"/g,'');
 if(/ionicon/.test(s))s=s.replace('</svg>','<style>.ionicon-fill-none{fill:none}.ionicon-stroke-width{stroke-width:32px}.ionicon{stroke:currentColor;fill:currentColor}</style></svg>');
 if(list[i].set==='ionicons')s=s.replace(/(<(?:path|rect|circle|line|polyline|polygon|ellipse)[^>]*class="[^"]*ionicon-fill-none[^"]*")/g,'$1 stroke="#000"').replace(/<\/svg>\s*$/,'<style>.ionicon-fill-none{fill:none;stroke:#000}.ionicon-stroke-width{stroke-width:32px;stroke:#000}</style></svg>');
 const im=new Image();im.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(s);try{await im.decode();}catch{bad++;return;}
 g.clearRect(0,0,N,N);g.drawImage(im,0,0,N,N);const d=g.getImageData(0,0,N,N).data;let sum=0;for(let k=0;k<N*N;k++){out[i*N*N+k]=d[k*4+3];sum+=d[k*4+3];}if(!sum)bad++;};
await Promise.all(Array.from({length:16},async()=>{while(next<list.length)await one(next++);}));
fs.writeFileSync(dir+'masks.bin',out);console.log('masks',list.length,'bad',bad);
}catch(e){console.log('ERR',e.stack);}require('electron').ipcRenderer.send('done');})();
