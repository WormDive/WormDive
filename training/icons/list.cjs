const fs=require('fs'),path=require('path');const concepts=require('./concepts.cjs');const nm=path.join(__dirname,'node_modules');
const walk=(d)=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):e.name.endsWith('.svg')?[path.join(d,e.name)]:[]);
const base=(f)=>path.basename(f,'.svg').toLowerCase().replace(/_/g,'-');
const sets={
 material:['@material-design-icons/svg',base], fluent:['@fluentui/svg-icons/icons',f=>base(f).replace(/-\d+-(filled|regular|light|color)$/,'')],
 tabler:['@tabler/icons/icons',base], lucide:['lucide-static/icons',base],
 phosphor:['@phosphor-icons/core/assets',f=>base(f).replace(/-(bold|duotone|fill|light|thin)$/,'')],
 bootstrap:['bootstrap-icons/icons',f=>base(f).replace(/-fill$/,'')], ionicons:['ionicons/dist/svg',f=>base(f).replace(/-(outline|sharp)$/,'')],
 mdi:['@mdi/svg/svg',f=>base(f).replace(/-outline$/,'')], heroicons:['heroicons',base], octicons:['@primer/octicons/build/svg',f=>base(f).replace(/-\d+$/,'').replace(/-fill$/,'')],
 carbon:['@carbon/icons/svg/32',f=>base(f).replace(/--filled$/,'')], eva:['eva-icons',f=>base(f).replace(/-outline$/,'')], ant:['@ant-design/icons-svg/inline-svg',base], codicons:['@vscode/codicons/src/icons',base],
};
const HELD=new Set(['ionicons','octicons','eva','codicons']);
const of=new Map();for(const [c,l] of Object.entries(concepts))for(const n of l)if(!of.has(n))of.set(n,c);
const OFF=/^(.+?)-?(off|slash|mute|muted|disabled|slashed)$/, SLASHED=new Set(['microphone','camera','sound','headphones','notifications','show','like','location','cloud','wifi','bluetooth','link','flag','filter','pin','lock','phone device','call','screen share','share screen','favorite','bookmark','captions','image','photo camera','message','screen','people','profile','emoji','music','shield','light bulb','bolt','calendar']);
const words=new Set([...of.keys()].flatMap(n=>n.split('-')).filter(w=>w.length>2));
const extra={ 'volume-mute':'sound off','volume-off':'sound off','volume-x':'sound off','speaker-x':'sound off','speaker-simple-x':'sound off','volume-3':'','volume-xmark':'sound off','mute':'sound off','speaker-mute':'sound off','volume-cross':'sound off','eye-closed':'show off','speaker-x-mark':'sound off','eye-invisible':'show off' };
const out=[];
for(const [set,[dir,name]] of Object.entries(sets))for(const f of walk(path.join(nm,dir))){
  const n=name(f);let label=extra[n];
  if(label===undefined){label=of.get(n);
   if(!label){const m=OFF.exec(n);const b=m&&(of.get(m[1])??of.get(m[1].replace(/-$/,'')));if(b&&SLASHED.has(b))label=b+' off';}
  }
  if(label===''||label===undefined)label=n.split('-').some(w=>words.has(w))||/logo|^q$|letter|number/.test(n)?null:'other';
  if((set==='ant'&&['alert','notification','forward','control'].includes(n))||(set==='mdi'&&n==='bolt')||(set==='phosphor'&&n==='cross'))continue;
  if(label&&/color/.test(path.basename(f))&&set==='fluent')continue;
  if(label)out.push({set,f:path.relative(nm,f).replace(/\\/g,'/'),n,label,held:HELD.has(set)});
}
fs.writeFileSync(path.join(__dirname,'list.json'),JSON.stringify(out));
const t={},h={};for(const o of out)(o.held?h:t)[o.label]=((o.held?h:t)[o.label]??0)+1;
const labels=Object.keys(t);
console.log(out.length,'icons',labels.length,'labels; other',t.other,h.other);
console.log('few:',labels.filter(l=>t[l]<12).map(l=>l+' '+t[l]).join(', '));
console.log('none:',Object.keys(concepts).filter(c=>!t[c]).join(', '));
console.log('held icons',out.filter(o=>o.held&&o.label!=='other').length,'labels',Object.keys(h).length);
