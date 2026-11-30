const cv=$('#core'),cx=cv.getContext('2d');
const TAU=Math.PI*2,CLASSIC_RING_POINTS=1000,FULL_ECLIPSE_QUEUE=12;
const CORE_STYLES={classic:'Изначальный круг',sun:'Солнце',clock:'Часы',lava:'Лавовая лампа'};
const classicRingPoints=Array.from({length:CLASSIC_RING_POINTS},()=>[Math.random(),Math.random(),Math.random()]);
const reducedCoreMotion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
const clientCore=document.documentElement.dataset.client==='true';
const coreCanAnimate=clientCore?()=>!document.hidden:oknoMotion.active;
let rgb=[76,217,155],level=.28,eclipse=0,forcePaint=false,lastSig='',eclipseOverride=null;
const CORE_STYLE_KEY='dzhinni-core-style';
const validCoreStyle=style=>clientCore?'classic':Object.hasOwn(CORE_STYLES,style)?style:'sun';
const getCoreStyle=()=>{try{return validCoreStyle(localStorage.getItem(CORE_STYLE_KEY))}catch{return validCoreStyle()}};
let coreStyle=getCoreStyle();
let coreAnimationTime=0,lavaAnimationTime=0,sunAnimationTime=0,lastCoreFrame=null;
function createTypingPulse(){
 const windowMs=1400,attackMs=230,releaseMs=1550;
 let inputs=[],heat=0,previous=null;
 function recent(at){inputs=inputs.filter(input=>at-input.at<windowMs)}
 return {
  type(at,count){recent(at);inputs.push({at,count})},
  sample(at){
   recent(at);
   const seconds=windowMs/1000, charactersPerSecond=inputs.reduce((sum,input)=>sum+input.count,0)/seconds;
   const target=1-Math.exp(-charactersPerSecond/4.5),elapsed=previous===null?0:Math.max(0,at-previous);
   previous=at;
   const time=target>heat?attackMs:releaseMs;
   heat+=(target-heat)*(1-Math.exp(-elapsed/time));
   return heat;
  }
 };
}
const typingPulse=createTypingPulse();
const hex=h=>{const n=parseInt((h||'#4cd99b').replace('#',''),16);return[(n>>16)&255,(n>>8)&255,n&255]};
function fpsNado(spokoy){return !reducedCoreMotion?.matches&&coreCanAnimate()?(spokoy?30:45):0}
function getQueuedCount(){
 if(typeof eclipseOverride==='number'&&Number.isFinite(eclipseOverride))return Math.max(0,eclipseOverride);
 const p=typeof providerState!=='undefined'?providerState:null;
 const n=Math.max(Number(p?.queued)||0,Array.isArray(p?.queuedItems)?p.queuedItems.length:0);
 return Number.isFinite(n)?Math.max(0,n):0;
}
function syncLunarMode(q){
 const el=document.documentElement;if(!el)return;
 if(coreStyle==='sun'&&q>=FULL_ECLIPSE_QUEUE){if(el.dataset.eclipse!=='lunar')el.dataset.eclipse='lunar'}
 else if(el.dataset.eclipse)delete el.dataset.eclipse;
}
function drawCenterSymbol(c,X,Y,R,col,t){
 if(phase==='stalled'){
  const pulse=.55+.45*Math.sin(t*4.5),bh=R*.44,bw=Math.max(2,R*.09),gap=R*.14;
  c.fillStyle=col(.92*pulse);
  c.fillRect(X-gap-bw/2,Y-bh/2,bw,bh);
  c.fillRect(X+gap-bw/2,Y-bh/2,bw,bh);
 }else if(phase==='compact'){
  const tip=R*.10,tail=R*.33,head=R*.11;
  c.save();
  c.strokeStyle=col(.88);c.lineWidth=Math.max(1.5,R*.045);c.lineCap='round';c.lineJoin='round';
  c.beginPath();
  for(const direction of [-1,1]){
   c.moveTo(X+direction*tail,Y);c.lineTo(X+direction*tip,Y);
   c.moveTo(X+direction*(tip+head),Y-head);c.lineTo(X+direction*tip,Y);c.lineTo(X+direction*(tip+head),Y+head);
  }
  c.stroke();
  c.restore();
 }else if(phase==='ask'){
  const r1=R*(.28+.06*Math.sin(t*3.2));
  c.strokeStyle=col(.8);c.lineWidth=1.6;c.beginPath();c.arc(X,Y,r1,0,Math.PI*2);c.stroke();
  c.fillStyle=col(.85);c.beginPath();c.arc(X,Y,R*.1,0,Math.PI*2);c.fill();
 }
}
const sunRegions=[
 {lon:-1.28,lat:-.43,span:.43,height:.26,period:7.1,offset:.38},
 {lon:1.42,lat:.31,span:.38,height:.27,period:8.6,offset:.34},
 {lon:-.47,lat:.30,span:.44,height:.18,period:8.4,offset:.27},
 {lon:.34,lat:-.39,span:.33,height:.16,period:6.7,offset:.65},
 {lon:.76,lat:.61,span:.34,height:.18,period:9.3,offset:.56}
];
const sunColor=(color,alpha)=>`rgba(${color},${Math.max(0,Math.min(1,alpha)).toFixed(3)})`;
const sunPalettes=[
 [[233,141,88],[139,63,48],[55,29,35]],
 [[255,215,152],[221,135,68],[141,62,33]],
 [[255,189,114],[199,106,52],[119,48,30]]
];
const sunStatusColors={
 idle:['#42d99b',.65],think:['#e5b55c',.19],work:['#e5b55c',.24],ask:['#f6cd61',.58],
 speak:['#80cbff',.68],compact:['#78b9ff',.72],stalled:['#ff8c38',.62],stop:['#ff5a6e',.74]
};
const sunStatusRgb=hex(sunStatusColors.idle[0]);
let sunStatusWeight=sunStatusColors.idle[1];
const SUN_TILT=7.25*Math.PI/180, SUN_AXIS_COS=Math.cos(SUN_TILT), SUN_AXIS_SIN=Math.sin(SUN_TILT);
const SUN_SURFACE_SIZE=144,SUN_NOISE_SIZE=128;
let sunSurface;
function surfaceField(){
 const canvas=document.createElement('canvas');
 canvas.width=canvas.height=SUN_SURFACE_SIZE;
 const context=canvas.getContext('2d'),pixels=context.createImageData(canvas.width,canvas.height);
 const noise=Float32Array.from({length:SUN_NOISE_SIZE**2},(_,i)=>{
  const n=Math.sin((i+17)*127.1)*43758.5453;return n-Math.floor(n);
 });
 const points=[];
 const half=canvas.width/2;
 for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
  const u=(x+.5-half)/(half-1),v=(y+.5-half)/(half-1),r2=u*u+v*v;
  if(r2>1)continue;
  const east=u*SUN_AXIS_COS+v*SUN_AXIS_SIN,north=v*SUN_AXIS_COS-u*SUN_AXIS_SIN;
  points.push({offset:(y*canvas.width+x)*4,east,north,z:Math.sqrt(1-r2)});
 }
 return {canvas,context,pixels,noise,points,time:null,level:null};
}
function sunNoise(grid,x,y){
 const ix=Math.floor(x),iy=Math.floor(y),u=x-ix,v=y-iy,mask=SUN_NOISE_SIZE-1;
 const a=(iy&mask)*SUN_NOISE_SIZE,b=((iy+1)&mask)*SUN_NOISE_SIZE,l=ix&mask,r=(ix+1)&mask;
 return (grid[a+l]*(1-u)+grid[a+r]*u)*(1-v)+(grid[b+l]*(1-u)+grid[b+r]*u)*v;
}
function sunRotation(time,north){
 return time*.013*(1-.30*north*north);
}
function sunBurst(time){
 const interval=26,cycle=Math.floor(time/interval);
 const local=time-cycle*interval-(8+(cycle*11%13));
 const envelope=local>=0&&local<=3.6?Math.sin(Math.PI*local/3.6)**3:0;
 return {region:(cycle*3+2)%sunRegions.length,envelope};
}
function drawSunSurface(c,X,Y,R,time,level,signal){
 const s=sunSurface??=surfaceField(),step=Math.floor(time*24),lightLevel=Math.round(level*32)/32;
 const tint=signal?.rgb,weight=signal?.weight??0,style=tint?`${tint}:${weight}`:'';
 if(s.time!==step||s.level!==lightLevel||s.style!==style){
  const t=step/24;
  const pixels=s.pixels.data;
  for(const {offset,east,north,z} of s.points){
   const turn=sunRotation(t,north);
   const u=east*Math.cos(turn)-z*Math.sin(turn),depth=z*Math.cos(turn)+east*Math.sin(turn),v=north;
   const bend=sunNoise(s.noise,u*3+depth*2+t*.16,v*3-t*.11)-.5;
   const flow=sunNoise(s.noise,u*7+depth*3+t*.45+bend*2,v*7-t*.33+bend*2);
   const granules=sunNoise(s.noise,u*26-t*.31+bend*4,v*26+depth*5+t*.40+bend*5);
   const glow=sunNoise(s.noise,u*2.4-depth*1.4+t*.22,v*2.4+t*.16);
   const palette=Math.min(2,Math.max(0,glow*2.7-.34)),a=Math.floor(palette),q=palette-a;
   const light=Math.max(0,Math.min(1,.13+z*.23+flow*.37+granules*.30+lightLevel*.07));
   const shade=light<.5?2:1,blend=light<.5?light*2:(light-.5)*2;
   const first=sunPalettes[a],next=sunPalettes[Math.min(2,a+1)];
   for(let k=0;k<3;k++){
    const cool=first[shade][k]*(1-blend)+first[shade-1][k]*blend;
    const warm=next[shade][k]*(1-blend)+next[shade-1][k]*blend;
    const solar=cool+(warm-cool)*q;
    pixels[offset+k]=tint?solar+(tint[k]*(.20+.91*light)-solar)*weight:solar;
   }
   const limb=Math.min(1,z*3.1);
   pixels[offset+3]=255*limb*limb*(3-2*limb);
  }
  s.context.putImageData(s.pixels,0,0);s.time=step;s.level=lightLevel;s.style=style;
 }
 const radius=R*1.01;
 c.drawImage(s.canvas,X-radius,Y-radius,2*radius,2*radius);
}
function solarActivity(region,time){
 const p=(time/region.period+region.offset)%1;
 return Math.sin(Math.PI*p)**4;
}
function drawClassicCore(c,X,Y,R,col,t,lv,showWave){
 c.lineWidth=1;
 for(let i=0;i<22;i++){
  c.strokeStyle=col(.04+.06*(.5+.5*Math.sin(i*1.3+t*(.5+lv))));
  c.beginPath();c.arc(X,Y,R*(.16+i*.03),0,TAU);c.stroke();
 }
 for(let k=0;k<3;k++){
  c.strokeStyle=col(.25+.4*lv);c.lineWidth=k?1:2;
  const st=t*(.2+lv*1.3)*(k%2?-1:1)+k*2.1;
  c.beginPath();c.arc(X,Y,R*(.8-k*.08),st,st+Math.PI*(.35+.2*k));c.stroke();
 }
 c.save();c.translate(X,Y);c.rotate(t*.04);c.lineWidth=1;
 for(let i=0;i<120;i++){
  const a=i/120*TAU,lg=i%10===0;
  c.strokeStyle=col(lg?.55:.2);c.beginPath();
  c.moveTo(Math.cos(a)*R*1.22,Math.sin(a)*R*1.22);
  c.lineTo(Math.cos(a)*R*(lg?1.31:1.26),Math.sin(a)*R*(lg?1.31:1.26));
  c.stroke();
 }
 c.restore();
 c.save();c.lineWidth=R*.1;c.strokeStyle=col(.22+.15*lv);c.shadowColor=col(.85);c.shadowBlur=R*.22;
 c.beginPath();c.arc(X,Y,R,0,TAU);c.stroke();c.restore();
 c.save();c.globalCompositeOperation='lighter';
 for(let i=0;i<CLASSIC_RING_POINTS;i++){
  const p=classicRingPoints[i],a=p[0]*TAU+t*.03;
  const nz=Math.sin(a*3+t*.7)*.5+Math.sin(a*7-t*1.1)*.3+Math.sin(a*13+t*1.9)*.2;
  const sp=(p[1]-.5)*R*.16,rr=R+sp+Math.max(0,nz)*R*(.05+.14*lv)*p[2];
  const sz=p[2]<.85?1:1.8;
  c.fillStyle=col(.2+.65*p[2]*(1-Math.abs(sp)/(R*.1)));
  c.fillRect(X+Math.cos(a)*rr,Y+Math.sin(a)*rr,sz,sz);
 }
 c.restore();
 c.lineWidth=1.2;c.strokeStyle=col(.85);c.beginPath();c.arc(X,Y,R*.94,0,TAU);c.stroke();
 if(showWave&&lv>.4){
  c.beginPath();
  for(let i=0;i<=90;i++){
   const x=X-R*.55+i*(R*1.1/90);
   const y=Y+Math.sin(i*.45+t*7)*Math.sin(i/90*Math.PI)*R*.13*lv*Math.sin(t*2.7+i*.08);
   if(i)c.lineTo(x,y);else c.moveTo(x,y);
  }
  c.strokeStyle=col(.8);c.lineWidth=1.5;c.stroke();
 }
}
function drawSun(c,X,Y,R,time,heat,level,ec=0,signal=null){
 drawSunSurface(c,X,Y,R,time,level,signal);
 const activity=sunRegions.map(region=>solarActivity(region,time));
 const strongest=activity.indexOf(Math.max(...activity));
 const burst=sunBurst(time);
 c.save();
 c.lineWidth=Math.min(.43,R*.007);c.lineCap='round';
 c.globalAlpha=1-.68*Math.max(0,(ec-.76)/.24);
 sunRegions.forEach((region,index)=>{
  const response=index===strongest?heat:0;
  const strength=Math.min(1,activity[index]+response*.38);
  const event=index===burst.region?burst.envelope:0;
  const height=region.height*(.30+.78*strength+event*.42)*(phase==='stop'?.55:1);
  const lat=region.lat,lon=region.lon+sunRotation(time,Math.sin(lat))+.07*Math.sin(time*.43+index);
  const east=Math.cos(lat)*Math.sin(lon),north=Math.sin(lat);
  const centerX=X+(east*SUN_AXIS_COS-north*SUN_AXIS_SIN)*R,centerY=Y+(east*SUN_AXIS_SIN+north*SUN_AXIS_COS)*R;
  const glowSize=R*(.08+.16*strength);
  const glow=c.createRadialGradient(centerX,centerY,0,centerX,centerY,glowSize);
  const tint=signal?.rgb,weight=signal?.weight??0;
  const filamentColor=tint?[255,202,139].map((base,i)=>Math.round(base+(tint[i]-base)*weight)).join(','):'255,202,139';
  glow.addColorStop(0,sunColor(filamentColor,.07+.25*strength+.20*event));
  glow.addColorStop(1,sunColor(filamentColor,0));
  if(Math.cos(lon)>0){c.fillStyle=glow;c.fillRect(centerX-glowSize,centerY-glowSize,2*glowSize,2*glowSize)}
  c.strokeStyle=sunColor(filamentColor,.11+.48*strength+.13*response+.22*event);
  c.beginPath();
  for(let i=0;i<27;i++){
   const strand=i/26*2-1,spread=strand*.21;
   let visible=false;
   for(let j=0;j<=18;j++){
    const p=j/18,arch=Math.sin(Math.PI*p);
    const longitude=lon+region.span*(p-.5)+spread*.32+arch*.09*Math.sin(time*.58+strand*2+index);
    const latitude=lat+spread*.24+region.span*.49*(p-.5)+arch*(.15+spread*.47);
    const radius=1+arch*height*(.77+.19*Math.sin(strand*4+time*.72));
    const lx=radius*Math.cos(latitude)*Math.sin(longitude),ly=radius*Math.sin(latitude);
    const isVisible=Math.cos(longitude)>=0||lx*lx+ly*ly>=1;
    if(isVisible){
     const x=X+R*(lx*SUN_AXIS_COS-ly*SUN_AXIS_SIN),y=Y+R*(lx*SUN_AXIS_SIN+ly*SUN_AXIS_COS);
     if(visible)c.lineTo(x,y);else c.moveTo(x,y);
    }
    visible=isVisible;
   }
  }
  c.stroke();
 });
 c.restore();
}
function drawClockDial(c,X,Y,R,col,t,heat){
 c.save();c.translate(X,Y);c.rotate(t*.045);c.lineWidth=.8;
 for(let i=0;i<120;i++){
  const a=i/120*TAU,major=i%10===0,pulse=heat*(.5+.5*Math.cos(a*4-t*2));
  const outer=R*((major?1.30:1.25)+.07*pulse);
  c.strokeStyle=col((major?.58:.18)+.45*pulse);c.beginPath();
  c.moveTo(Math.cos(a)*R*1.18,Math.sin(a)*R*1.18);c.lineTo(Math.cos(a)*outer,Math.sin(a)*outer);c.stroke();
 }
 c.restore();
}
function drawLava(c,X,Y,R,col,time,heat){
 const paths=[[-.22,.22,.69,0],[.26,-.21,.64,2.8],[-.10,.08,.52,5.2]];
 c.save();c.beginPath();c.arc(X,Y,R*1.24,0,TAU);c.clip();
 for(const [offsetX,offsetY,radius,shift] of paths){
  const breath=Math.sin(time*.34+shift),drift=Math.cos(time*.42+shift);
  const bx=X+R*(offsetX+drift*(.17+.10*heat)),by=Y+R*(offsetY+breath*(.29+.16*heat));
  const size=R*(radius+.12*heat+.08*breath);
  const glow=c.createRadialGradient(bx-size*.26,by-size*.23,size*.08,bx,by,size*1.26);
  glow.addColorStop(0,col(.62+heat*.30));glow.addColorStop(.62,col(.36+heat*.25));glow.addColorStop(1,col(.06));
  c.beginPath();
  for(let i=0;i<=64;i++){
   const a=i/64*TAU;
   const rr=size*(1+.16*Math.cos(a*2+time*.56+shift)+.10*Math.sin(a*3-time*.38+shift));
   const px=bx+Math.cos(a)*rr,py=by+Math.sin(a)*rr;
   if(i===0)c.moveTo(px,py);else c.lineTo(px,py);
  }
  c.closePath();c.fillStyle=glow;c.fill();
 }
 c.restore();
}
function drawMoonEclipse(c,X,Y,R,ec,themeLight){
 if(ec<=.005)return;
 const moonR=R*1.03,moonY=Y+(1-ec)*(R*2.04);
 if(ec>.84){
  const strength=(ec-.84)/.16;
  c.save();
  for(const [angle,width,reach] of [[-2.8,.31,.39],[-1.15,.22,.29],[-.33,.34,.50],[1.14,.31,.36],[2.23,.24,.29]]){
   const gx=X+R*Math.cos(angle),gy=Y+R*Math.sin(angle);
   const glow=c.createRadialGradient(gx,gy,R*.02,gx,gy,R*(reach+.04));
   glow.addColorStop(0,sunColor('255,226,179',.33*strength));
   glow.addColorStop(.46,sunColor('251,207,155',.14*strength));
   glow.addColorStop(1,sunColor('245,194,139',0));
   c.strokeStyle=glow;c.lineWidth=.34;c.beginPath();
   for(let i=0;i<52;i++){
    const offset=i/51*2-1,a=angle+offset*width,b=a+offset*.19;
    const tip=R*(1+reach*(1-Math.abs(offset)**1.35)*(.72+.28*Math.sin(i*2.2)**2));
    const mid=(R+tip)/2;
    c.moveTo(X+R*Math.cos(a),Y+R*Math.sin(a));
    c.quadraticCurveTo(X+mid*Math.cos((a+b)/2),Y+mid*Math.sin((a+b)/2),X+tip*Math.cos(b),Y+tip*Math.sin(b));
   }
   c.stroke();
  }
  c.restore();
 }
 c.save();
 c.beginPath();c.arc(X,moonY,moonR,0,Math.PI*2);c.clip();
 const body=c.createRadialGradient(X-moonR*.28,moonY-moonR*.25,moonR*.1,X,moonY,moonR);
 if(themeLight){body.addColorStop(0,'rgb(44,49,64)');body.addColorStop(1,'rgb(24,28,38)')}
 else{body.addColorStop(0,'rgb(24,24,32)');body.addColorStop(1,'rgb(11,12,20)')}
 c.fillStyle=body;c.fillRect(X-moonR,moonY-moonR,moonR*2,moonR*2);
 c.fillStyle=sunColor(themeLight?'180,192,216':'170,190,224',.10*(1-ec));
 for(const[dx,dy,cr]of[[-.3,-.2,.16],[.26,-.32,.11],[.18,.24,.2],[-.24,.28,.12]]){
  c.beginPath();c.arc(X+moonR*dx,moonY+moonR*dy,moonR*cr,0,Math.PI*2);c.fill();
 }
 c.restore();
 c.save();
 c.strokeStyle=sunColor('216,228,255',.25-.14*ec);
 c.lineWidth=.65+ec*.45;
 c.beginPath();c.arc(X,moonY,moonR,0,Math.PI*2);c.stroke();
 c.restore();
}
function frame(ts){
 const qCount=getQueuedCount();
 syncLunarMode(qCount);
 const sig=phase+'|'+coreStyle+'|'+qCount+'|'+(document.documentElement?.dataset?.theme||'');
 const dirty=sig!==lastSig||forcePaint;
 const fps=fpsNado(phase==='idle'||phase==='stop'),w=cv.clientWidth,h=cv.clientHeight,d=Math.min(devicePixelRatio||1,2);
 const resized=Boolean(w&&h&&(cv.width!==Math.round(w*d)||cv.height!==Math.round(h*d)));
 if(!cv.offsetParent&&!dirty)return;
 if(!fps&&!dirty&&!resized)return;
 if(fps&&!dirty&&!resized&&ts-(frame.l||0)<1000/fps-2)return;
 frame.l=ts;lastSig=sig;forcePaint=false;
 const elapsed=lastCoreFrame===null?0:Math.min(.09,Math.max(0,(ts-lastCoreFrame)/1000));
 lastCoreFrame=ts;
 const snap=!fps,heat=snap?0:typingPulse.sample(ts);
 if(!snap){coreAnimationTime+=elapsed*(1+heat*1.25);lavaAnimationTime+=elapsed*(1+heat*.5);sunAnimationTime+=elapsed}
 const t=snap?0:coreAnimationTime;
 if(w&&h){
  if(resized){cv.width=Math.round(w*d);cv.height=Math.round(h*d)}
  const c=cx;c.setTransform(d,0,0,d,0,0);c.clearRect(0,0,w,h);
  const spec=(typeof PH!=='undefined'&&PH[phase])||['готова','#4cd99b'];
  const tg=hex(spec[1]),easeRgb=snap?1:.12;
  for(let i=0;i<3;i++)rgb[i]+=(tg[i]-rgb[i])*easeRgb;
  const[r,g,b]=rgb.map(Math.round),col=a=>`rgba(${r},${g},${b},${Math.max(0,Math.min(1,a)).toFixed(3)})`;
  const targetLv=({idle:.28,think:.68,work:.84,compact:.52,speak:1,ask:.62,stalled:.56,stop:.16})[phase]??.28;
  level+=(targetLv-level)*(snap?1:.08);
  const sunEclipse=coreStyle==='sun';
  const targetEc=sunEclipse?Math.min(1,qCount/FULL_ECLIPSE_QUEUE):0;
  eclipse=sunEclipse?eclipse+(targetEc-eclipse)*(snap?1:.1):0;
  if(Math.abs(targetEc-eclipse)<.002)eclipse=targetEc;
  const X=w/2,Y=h/2,R=Math.min(w,h)*(coreStyle==='sun'?.29:.335),glowMax=Math.min(w,h)*.49;
  if(sunEclipse){
   const [color,weight]=sunStatusColors[phase]??sunStatusColors.idle;
   const target=hex(color);
   for(let i=0;i<3;i++)sunStatusRgb[i]+=(target[i]-sunStatusRgb[i])*easeRgb;
   sunStatusWeight+=(weight-sunStatusWeight)*easeRgb;
   drawSun(c,X,Y,R,snap?0:sunAnimationTime,heat,level,eclipse,{rgb:sunStatusRgb.map(Math.round),weight:Math.round(sunStatusWeight*100)/100});
  }
  else{
   const gr=c.createRadialGradient(X,Y,R*.42,X,Y,glowMax);
   gr.addColorStop(0,col(.12+.14*level+.17*heat));gr.addColorStop(.55,col(.04+.05*level+.06*heat));gr.addColorStop(1,col(0));
   c.fillStyle=gr;c.fillRect(0,0,w,h);
  }
  if(coreStyle==='classic')drawClassicCore(c,X,Y,R,col,t,Math.min(1,level+heat*.45),phase!=='stalled'&&phase!=='stop');
  else if(coreStyle==='clock')drawClockDial(c,X,Y,R,col,t,heat);
  else if(coreStyle==='lava')drawLava(c,X,Y,R,col,snap?0:lavaAnimationTime,heat);
  if(phase==='stalled'){
   c.save();c.setLineDash([4,4]);c.lineDashOffset=-t*14;c.strokeStyle=col(.88);c.lineWidth=2.2;
   c.beginPath();c.arc(X,Y,R*1.04,0,Math.PI*2);c.stroke();c.restore();
  }
  if(coreStyle==='clock'||coreStyle==='lava'){
   c.lineWidth=1;
   c.strokeStyle=col((coreStyle==='lava'?.15:.43)+.12*level+.19*heat);
   c.beginPath();c.arc(X,Y,R*(coreStyle==='lava'?1.23:.96),0,TAU);c.stroke();
  }
  if(phase!=='compact')drawCenterSymbol(c,X,Y,R,col,t);
  if(coreStyle==='clock'&&(heat>.03||level>.4)&&phase!=='compact'&&phase!=='stalled'&&phase!=='stop'){
   const amplitude=R*(level*.055+heat*.11);
   c.beginPath();for(let i=0;i<=50;i++){const x=X-R*.55+i*(R*1.1/50),y=Y+Math.sin(i*.46+t*3.6)*Math.sin(i/50*Math.PI)*amplitude;i?c.lineTo(x,y):c.moveTo(x,y)}c.strokeStyle=col(.37+.47*heat);c.lineWidth=1;c.stroke();
  }
  if(sunEclipse)drawMoonEclipse(c,X,Y,R,eclipse,document.documentElement?.dataset?.theme==='light');
  if(phase==='compact')drawCenterSymbol(c,X,Y,R,col,t);
 }
}
const coreAnimation=oknoMotion.loop(frame,coreCanAnimate);
if(reducedCoreMotion?.matches)requestAnimationFrame(frame);else coreAnimation.start();
function triggerCoreRepaint(){forcePaint=true;if(typeof requestAnimationFrame==='function')requestAnimationFrame(ts=>frame(ts));else frame(performance.now())}
window.notifyCoreChanged=triggerCoreRepaint;
window.coreIndicator={
 getStyle:()=>coreStyle,
 setStyle:next=>{
  coreStyle=validCoreStyle(next);
  try{localStorage.setItem(CORE_STYLE_KEY,coreStyle)}catch{}
  triggerCoreRepaint();
  const btn=document.getElementById('eCoreStyle');
  if(btn)btn.textContent='Анимация: '+CORE_STYLES[coreStyle];
  return coreStyle;
 },
 setEclipseOverride:n=>{eclipseOverride=n==null?null:Math.max(0,Number(n)||0);triggerCoreRepaint()},
 notify:triggerCoreRepaint
};
let styleDialog=null,styleAnchor=null;
function placeCoreStyle(){
 if(!styleDialog?.matches(':popover-open')||!styleAnchor)return;
 const anchor=styleAnchor.getBoundingClientRect(),gap=6,edge=8;
 const {width,height}=styleDialog.getBoundingClientRect();
 const atOrb=styleAnchor.classList.contains('core-style-trigger');
 const left=Math.max(edge,Math.min(atOrb?anchor.right-width:anchor.left+anchor.width/2,innerWidth-width-edge));
 const above=anchor.top-height-gap,below=anchor.bottom+gap;
 const top=atOrb&&above>=edge?above:below+height<=innerHeight-edge?below:Math.max(edge,above);
 styleDialog.style.left=`${left}px`;styleDialog.style.top=`${top}px`;
}
function pickCoreStyle(anchor,keyboard=false){
 if(!styleDialog){
  styleDialog=document.createElement('div');styleDialog.className='core-style-dialog';styleDialog.id='core-style-picker';
  styleDialog.setAttribute('popover','auto');styleDialog.setAttribute('role','group');
  styleDialog.setAttribute('aria-label','Анимация значка');
  const heading=document.createElement('strong');heading.textContent='Анимация значка';styleDialog.append(heading);
  for(const[id,title] of Object.entries(CORE_STYLES)){
   const option=document.createElement('button');option.type='button';option.dataset.coreStyle=id;option.textContent=title;
   option.onclick=()=>{window.coreIndicator.setStyle(id);styleDialog.hidePopover()};styleDialog.append(option);
  }
  styleDialog.addEventListener('toggle',()=>styleAnchor?.setAttribute('aria-expanded',String(styleDialog.matches(':popover-open'))));
  window.addEventListener('resize',placeCoreStyle);
  document.body.append(styleDialog);
 }
 if(styleDialog.matches(':popover-open')){
  styleDialog.hidePopover();
  if(styleAnchor===anchor)return;
 }
 styleAnchor?.setAttribute('aria-expanded','false');styleAnchor=anchor;
 for(const option of styleDialog.querySelectorAll('[data-core-style]'))option.setAttribute('aria-pressed',String(option.dataset.coreStyle===coreStyle));
 styleDialog.showPopover({source:anchor});placeCoreStyle();
 if(keyboard)styleDialog.querySelector('[aria-pressed=true]')?.focus();
}
if(!clientCore)cv?.addEventListener('contextmenu',e=>{e.preventDefault();pickCoreStyle(cv.parentElement.querySelector('.core-style-trigger')||cv)});
document.addEventListener('dzhinni-theme-change',triggerCoreRepaint);
reducedCoreMotion?.addEventListener('change',()=>{
 if(reducedCoreMotion.matches)coreAnimation.stop();else coreAnimation.start();
 triggerCoreRepaint();
});
document.addEventListener('DOMContentLoaded',()=>{
 const text=$('#q');
 text?.addEventListener('input',event=>{
  if(event.isComposing||!['insertText','insertCompositionText','insertLineBreak'].includes(event.inputType))return;
  const count=event.inputType==='insertLineBreak'?1:[...(event.data||'')].length;
  if(count>0&&count<=6)typingPulse.type(performance.now(),count);
 });
 if(clientCore)return;
 const host=cv.parentElement;
 if(host){
  const trigger=document.createElement('button');trigger.type='button';trigger.className='core-style-trigger';
  trigger.setAttribute('aria-label','Выбрать анимацию значка');trigger.title='Выбрать анимацию значка';trigger.textContent='≋';
  trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls','core-style-picker');
  trigger.setAttribute('popovertarget','core-style-picker');
  trigger.onclick=event=>{event.preventDefault();pickCoreStyle(trigger,event.detail===0)};host.append(trigger);
 }
 const css=document.createElement('style');
 css.textContent=`
 .core-style-trigger{position:absolute;z-index:2;right:3px;bottom:3px;display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--dim);opacity:.56;font:15px system-ui;cursor:pointer}
 .core-style-trigger:is(:hover,:focus-visible,[aria-expanded=true]){color:var(--ink);opacity:1;background:var(--surface)}
 .core-style-dialog{position:fixed;inset:auto;margin:0;width:min(204px,calc(100vw - 16px));max-height:calc(100dvh - 16px);overflow:auto;padding:12px;box-sizing:border-box;border:1px solid var(--line);border-radius:12px;background:var(--surface);color:var(--ink);box-shadow:0 6px 22px #0004;font:13px system-ui}
 .core-style-dialog strong{display:block;margin:2px 7px 7px}
 .core-style-dialog button{display:block;width:100%;min-height:36px;padding:6px 9px;text-align:left;color:inherit;background:transparent;border:1px solid transparent;border-radius:7px;font:inherit;cursor:pointer}
 .core-style-dialog button:is(:hover,[aria-pressed=true]){background:var(--bg);border-color:var(--line)}`;
 document.head.append(css);
 const ed=$('#edbar');
 if(ed&&!$('#eCoreStyle')){
  const btn=document.createElement('button');btn.type='button';btn.className='hb';btn.id='eCoreStyle';
  btn.textContent='Анимация: '+CORE_STYLES[coreStyle];
  btn.title='Выбрать анимацию значка';
  btn.setAttribute('aria-expanded','false');btn.setAttribute('aria-controls','core-style-picker');
  btn.setAttribute('popovertarget','core-style-picker');
  btn.onclick=event=>{event.preventDefault();pickCoreStyle(btn,event.detail===0)};
  const colBtn=$('#eCol');if(colBtn)colBtn.before(btn);else ed.append(btn);
 }
});
