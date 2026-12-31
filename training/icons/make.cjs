// Draws icons the way apps show them. rng: numbers from 0 to 1.
const {look,SIDE}=require(process.env.WORMDIVE + '/src/icon-look.js');const N=64;
const seeded=(a)=>()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
function shrink(mask,off,s,fx,fy,sx,sy,w,h,x0,y0){ // icon at x0,y0 with size s
  const out=new Float32Array(w*h),st=N/s,p=Math.max(2,Math.min(4,Math.ceil(st)));
  for(let y=0;y<h;y++){for(let x=0;x<w;x++){let sum=0;for(let v=0;v<p;v++)for(let u=0;u<p;u++){const mx=((x+(u+.5)/p-x0-fx)*st-N/2)/sx+N/2,my=((y+(v+.5)/p-y0-fy)*st-N/2)/sy+N/2;const a=mx-.5,b=my-.5,ix=Math.floor(a),iy=Math.floor(b);if(ix<-1||iy<-1||ix>=N||iy>=N)continue;const q=(i,j)=>i<0||j<0||i>=N||j>=N?0:mask[off+j*N+i];const dx=a-ix,dy=b-iy;sum+=(q(ix,iy)*(1-dx)+q(ix+1,iy)*dx)*(1-dy)+(q(ix,iy+1)*(1-dx)+q(ix+1,iy+1)*dx)*dy;}out[y*w+x]=sum/p/p/255;}}
  return out;}
function draw(masks,off,r,{slash=false,loose=false}={}){
  const s=11+Math.floor((r()<.7?r()*16:r()*34)),pad=()=>Math.floor(r()<.4?1+r()*4:r()*22);const l=pad(),t=pad(),w=s+l+(r()<.7?l:pad()),h=s+t+(r()<.7?t:pad());
  const m=shrink(masks,off,s,r()-.5,r()-.5,.92+r()*.16,.92+r()*.16,w,h,l,t),g=.6+r()*.9;for(let i=0;i<m.length;i++)if(m[i]>0&&m[i]<1)m[i]=Math.pow(m[i],g);
  let cut=null,line=null;
  if(slash){cut=new Float32Array(w*h);line=new Float32Array(w*h);const k=r()<.75?1:-1,th=.5+s*(.02+r()*.05),gap=r()<.8?th+.6+s*.05*r():th,o=(r()-.5)*s*.12,e=s*(.36+r()*.14);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const a=x+.5-l-s/2,b=(y+.5-t-s/2)*k,d=Math.abs(a-b+o)/1.4142,al=Math.abs(a+b)/2;if(al>e+1)continue;line[y*w+x]=Math.max(0,Math.min(1,th-d+.5));cut[y*w+x]=Math.max(0,Math.min(1,gap-d+.5));}}
  const col=()=>r()<.55?(v=>[v,v+r()*8,v+r()*14].map(x=>Math.min(255,x)))(r()<.5?r()*70:170+r()*85):[r()*255,r()*255,r()*255];const lum=c=>c[0]*.3+c[1]*.59+c[2]*.11;
  const bg=col();let face=bg,shape=null;
  if(r()<.28){do face=col();while(Math.max(...face.map((v,i)=>Math.abs(v-bg[i])))<22);const ro=r(),mg=2+r()*s*.35,x0=Math.max(0,l-mg),y0=Math.max(0,t-mg),x1=Math.min(w,l+s+mg),y1=Math.min(h,t+s+mg),R=ro<.5?Math.min(x1-x0,y1-y0)/2:r()*8,cx=(x0+x1)/2,cy=(y0+y1)/2;
    shape=(x,y)=>{const qx=Math.abs(x+.5-cx)-(x1-x0)/2+R,qy=Math.abs(y+.5-cy)-(y1-y0)/2+R;return Math.max(0,Math.min(1,.5-(Math.hypot(Math.max(qx,0),Math.max(qy,0))+Math.min(Math.max(qx,qy),0)-R)));};}
  let fg,n=0;do fg=col();while(Math.abs(lum(fg)-lum(face))<45&&n++<40);const red=r()<.3?[200+r()*55,40+r()*50,40+r()*50]:fg;
  const op=.55+r()*.45,gr=r()<.25?r()*14:0,noise=r()<.3?r()*5:0,px=new Uint8Array(w*h*3),dot=r()<.06?[l+s*(.75+r()*.25),t+s*r()*.25,s*(.12+r()*.1)]:null,dc=[220,50,60];
  const frame=!shape&&r()<.07?bg.map(v=>v>128?v-40-r()*60:v+40+r()*60):null;
  for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){const f=shape?shape(x,y):0;let a=m[i]*op;const c=cut?cut[i]:0,k=line?line[i]*op:0,d=dot?Math.max(0,Math.min(1,dot[2]-Math.hypot(x+.5-dot[0],y+.5-dot[1])+.5)):0;a*=1-c;
    for(let q=0;q<3;q++){let v=bg[q]+(face[q]-bg[q])*f+gr*(y/h-.5);v+=(fg[q]-v)*a;v+=(red[q]-v)*k;v+=(dc[q]-v)*d;if(frame&&(x<1||y<1||x>=w-1||y>=h-1))v=frame[q];px[i*3+q]=Math.max(0,Math.min(255,v+(r()-.5)*noise));}}
  return {px,w,h};}
// No icon: patches of pictures, soft shapes, boxes, and bars.
function clutter(r){const w=12+Math.floor(r()*40),h=12+Math.floor(r()*40),px=new Uint8Array(w*h*3),b=Array.from({length:2+Math.floor(r()*6)},()=>[r()*w,r()*h,2+r()*w*.5,[r()*255,r()*255,r()*255],r()<.5,2+r()*h*.5]),bg=[r()*255,r()*255,r()*255];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const c=[...bg];for(const [X,Y,R,C,box,H] of b){const a=box?(Math.abs(x-X)<R&&Math.abs(y-Y)<H?1:0):Math.exp(-((x-X)**2+(y-Y)**2)/R/R);for(let q=0;q<3;q++)c[q]+=(C[q]-c[q])*a;}for(let q=0;q<3;q++)px[(y*w+x)*3+q]=c[q];}return{px,w,h};}
module.exports={draw,clutter,seeded,look,SIDE};
