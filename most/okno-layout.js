/* Map layout uses flex-grow proportions persisted in localStorage. */
const main=$('#vMap'),pool=$('#wpool'),W={};let edit=false;
const clientInterface=document.documentElement.dataset.client==='true';
const clientWidgets=new Set(['chat','zamer','zhel','hod','doki']);
if(clientInterface){
 const queue=pool.querySelector('[data-w="hod"]');if(queue){queue.dataset.t='Очередь работы';queue.querySelector('.ph').firstChild.textContent='Очередь работы';queue.querySelector('.task-help').textContent='Сообщения, ожидающие ответа. Меняй порядок ожидания перетаскиванием карточек.'}
 const docs=pool.querySelector('[data-w="doki"]');if(docs){docs.dataset.t='Текстовые документы';docs.querySelector('.ph').firstChild.textContent='Текстовые документы';docs.querySelector('.empty').textContent='Здесь появятся распознанные ссылки на файлы .md и .txt из ответов.'}
}
pool.querySelectorAll('.w').forEach(w=>{W[w.dataset.w]=w;
 w.insertAdjacentHTML('afterbegin',`<div class="wh"><span>⠿ ${esc(w.dataset.t)}</span><button type="button" data-hide title="Убрать блок с карты; вернуть — кнопкой сверху">скрыть</button></div>`);
 w.insertAdjacentHTML('beforeend','<div class="ry" title="Потяни, чтобы поменять высоту"></div><div class="rxw" title="Потяни, чтобы поменять ширину"></div>')});
const DEF=clientInterface?{cols:[{w:2.45,items:[['chat',1]]},{w:1,items:[['zamer',.28],['zhel',1]]}],hidden:['focus','hod','asks','doki','panels','sys','say']}:{cols:[{w:1.85,items:[['chat',1]]},{w:1,items:[['zhel',.75],['zamer',1.25]]}],hidden:['focus','hod','asks','doki','panels','sys','say']};
const kids=c=>[...c.querySelectorAll(':scope>.w,:scope>.lrow')];
function mkCol(g){const c=document.createElement('div');c.className='lcol';c.style.flexGrow=g;c.innerHTML='<div class="rx" title="Потяни, чтобы поменять ширину"></div>';return c}
function mkRow(g){const r=document.createElement('div');r.className='lrow';r.style.flexGrow=g;return r}
function mkStack(g){const s=document.createElement('div');s.className='lst';s.style.flexGrow=g;s.innerHTML='<div class="rxw" title="Потяни, чтобы поменять ширину"></div>';return s}
// стопка из одного блока распускается: блок забирает её ширину; стопка, оказавшаяся прямо в колонке, высыпается в неё,
// и её блоки делят высоту стопки в прежней пропорции
function tidyStacks(){main.querySelectorAll('.lst').forEach(s=>{const k=[...s.children].filter(x=>x.matches('.w,.wph')),g=+s.style.flexGrow||1;
 if(s.parentElement.classList.contains('lrow')){if(k.length>1)return;if(k[0])k[0].style.flexGrow=g;s.replaceWith(...k);return}
 const sum=k.reduce((a,x)=>a+(+x.style.flexGrow||1),0)||1;k.forEach(x=>x.style.flexGrow=+(g*(+x.style.flexGrow||1)/sum).toFixed(4));s.replaceWith(...k)})}
// ряд, в котором осталась одна ячейка, распускается: она забирает высоту ряда
function tidyRows(){tidyStacks();main.querySelectorAll('.lrow').forEach(r=>{const k=[...r.children].filter(x=>x.matches('.w,.wph,.lst'));
 if(k.length>1)return;if(k[0]){k[0].style.flexGrow=r.style.flexGrow||1;r.replaceWith(k[0])}else r.remove()});tidyStacks()}
function fillLayout(){for(const box of [main,...main.querySelectorAll('.lcol,.lrow,.lst')]){
 const items=[...box.children].filter(el=>el.matches('.lcol,.w,.wph,.lrow,.lst')),sum=items.reduce((n,el)=>n+(+el.style.flexGrow||1),0);
 // Flex-grow totals below one leave part of the container empty instead of filling it proportionally.
 if(sum>0&&sum<1)items.forEach(el=>el.style.flexGrow=(+el.style.flexGrow||1)/sum)}}
function markVoid(){fillLayout();main.querySelectorAll('.lcol').forEach(c=>c.classList.toggle('void',!c.querySelector(':scope>.w,:scope>.wph,:scope>.lrow')))}
function dropVoid(){main.querySelectorAll('.lcol.void').forEach(c=>{if(main.children.length>1)c.remove()})}
const toBottom=()=>{const l=$('#clog');l.scrollTop=l.scrollHeight};
// переписка, прокрученная до низа, остаётся внизу и когда блок меняет размер
{const l=$('#clog');let stick=true;l.addEventListener('scroll',()=>{stick=l.scrollHeight-l.scrollTop-l.clientHeight<40});new ResizeObserver(()=>{if(stick)toBottom()}).observe(l)}
// Allow a small overflow tolerance before showing widget scrollbars.
{const fit=el=>{if(el.closest('.w[data-w=zamer]')||el.classList.contains('chatw'))return;el.style.overflowY=el.scrollHeight-el.clientHeight>8?'auto':'hidden'};
 const ro=new ResizeObserver(es=>es.forEach(e=>fit(e.target)));
 const watch=()=>document.querySelectorAll('.w>.panel,.w>.stack').forEach(el=>{if(!el._fit){el._fit=1;ro.observe(el);
  new MutationObserver(()=>fit(el)).observe(el,{childList:true,subtree:true,characterData:true})}fit(el)});
 watch();setInterval(()=>{if(oknoMotion.active())watch()},3000)}
function applyLayout(L){Object.values(W).forEach(w=>pool.append(w));main.innerHTML='';const used=new Set(L.hidden||[]);
 if(clientInterface)for(const id in W)if(!clientWidgets.has(id))used.add(id);
 const put=(box,id,g)=>{const w=W[id];if(!w||used.has(id))return;used.add(id);w.style.flexGrow=g||1;box.append(w)};
 let cols=(L.cols||[]).map(c=>({w:c.w||1,items:c.items||[]}));
 if(!W.core){let coreW=0;cols.forEach(c=>{if(c.items.length===1&&c.items[0][0]==='core')coreW+=+c.w||1});
  if(coreW>0){const chatCol=cols.find(c=>c.items.some(it=>it[0]==='chat'));if(chatCol)chatCol.w=+(+chatCol.w+coreW).toFixed(3)}}
 for(const col of cols){const c=mkCol(col.w||1);for(const[id,h,row]of col.items||[]){
   if(id==='row'){const r=mkRow(h||1);for(const[i,g,st]of row||[]){if(i==='st'){const s=mkStack(g||1);for(const[j,hj]of st||[])put(s,j,hj);r.append(s)}else put(r,i,g)}c.append(r)}else put(c,id,h)}main.append(c)}
 if(!main.children.length)main.append(mkCol(1));tidyRows();
 for(const id in W)if(!used.has(id)){W[id].style.flexGrow=1;main.lastElementChild.append(W[id])} // блок, которого не было в сохранённой раскладке
 markVoid();if(!edit)dropVoid();renderTray();const cg=$('#clog');if(cg&&(!cg.dataset.pokazan||vnizu(cg)))toBottom()}
const gr=el=>+(+el.style.flexGrow||1).toFixed(3);
const readLayout=()=>({cols:[...main.children].map(c=>({w:gr(c),items:kids(c).map(w=>w.classList.contains('lrow')?['row',gr(w),[...w.children].filter(x=>x.matches('.w,.lst')).map(x=>x.classList.contains('lst')?['st',gr(x),[...x.children].filter(y=>y.matches('.w')).map(y=>[y.dataset.w,gr(y)])]:[x.dataset.w,gr(x)])]:[w.dataset.w,gr(w)])})),hidden:[...pool.children].map(w=>w.dataset.w)});
function saveLayout(){fillLayout();try{localStorage.setItem('dzh-layout',JSON.stringify(readLayout()))}catch{}}
// спрятанные блоки двумя списками: наши (обновляем мы) и твои
function renderTray(){const b=w=>`<button class="hb" data-add="${esc(w.dataset.w)}" title="Вернуть блок на карту">+ ${esc(w.dataset.t)}</button>`,all=[...pool.children].filter(w=>!clientInterface||clientWidgets.has(w.dataset.w)),
  nashi=all.filter(w=>!w.dataset.v),tvoi=all.filter(w=>w.dataset.v);
 $('#tray').innerHTML=(nashi.length?`<span class="trg">вернуть:</span>${nashi.map(b).join('')}`:'')+(tvoi.length?`<span class="trg">мои:</span>${tvoi.map(b).join('')}`:'')}
$('#tray').onclick=e=>{const b=e.target.closest('[data-add]');if(!b)return;const w=W[b.dataset.add],cols=[...main.children];
 if(clientInterface&&!clientWidgets.has(b.dataset.add))return;
 const c=cols.find(c=>c.classList.contains('void'))||cols.reduce((a,b)=>kids(a).length<=kids(b).length?a:b);
 w.style.flexGrow=1;c.append(w);markVoid();renderTray();saveLayout();toBottom()};
const editBrush=$('#bEdit'),layoutTools=$('#bLayoutTools'),editPanel=$('#edbar');
const layoutAnchor=document.documentElement.dataset.client==='true'?editBrush:layoutTools;
let activeGestureCancel=null;
function setEdit(on){
 if(edit===on)return;
 if(!on&&activeGestureCancel){activeGestureCancel(true);activeGestureCancel=null}
 edit=on;
 document.body.classList.toggle('edit',on);
 editBrush.classList.toggle('on',on);
 editBrush.setAttribute('aria-pressed',String(on));
 if(on){
  if($('#vMap').hidden)setView('map');
  renderTray();
 }else{
  if(editPanel.matches(':popover-open'))editPanel.hidePopover();
  dropVoid();
  saveLayout();
 }
}
editBrush.onclick=()=>{
 setEdit(!edit);
 if(edit&&layoutAnchor===editBrush)editPanel.showPopover({source:editBrush});
};
$('#eDone').onclick=()=>{setEdit(false);editBrush.focus()};
layoutTools.addEventListener('click',()=>{if(!edit)setEdit(true)});
editPanel.addEventListener('toggle',()=>{
 const open=editPanel.matches(':popover-open');
 layoutAnchor.setAttribute('aria-expanded',String(open));
 if(!open)return;
 const rect=layoutAnchor.getBoundingClientRect();
 editPanel.style.left=Math.max(8,Math.min(rect.right-editPanel.offsetWidth,innerWidth-editPanel.offsetWidth-8))+'px';
 editPanel.style.top=Math.max(8,Math.min(rect.bottom+6,innerHeight-editPanel.offsetHeight-8))+'px';
});
document.addEventListener('keydown',event=>{
 if(event.key!=='Escape'||event.defaultPrevented||!edit||activeGestureCancel||document.querySelector('[popover]:popover-open,#vdlg.open'))return;
 setEdit(false);
 editBrush.focus();
});
$('#eReset').onclick=()=>{applyLayout(DEF);saveLayout();window.resetChatSplit?.()};
$('#eCol').onclick=()=>{if(main.children.length<5){main.append(mkCol(1));markVoid()}};
main.addEventListener('click',e=>{const b=e.target.closest('[data-hide]');if(!b||!edit)return;pool.append(b.closest('.w'));tidyRows();markVoid();renderTray();saveLayout()});
main.addEventListener('pointerdown',e=>{if(!edit||e.button!==0||activeGestureCancel||e.target.closest('[data-hide],[data-izm]'))return;
 const r=e.target.closest('.ry,.rx,.rxw');if(r)return split(e,r,r.classList.contains('ry'));
 const handle=e.target.closest('.wh');if(handle)drag(e,handle.closest('.w'))});
// Snap boundaries and dimensions to matching neighboring layout elements.
const LIP=6,guide=document.createElement('div'),gtip=document.createElement('div');guide.className='guide';gtip.className='gtip';document.body.append(guide,gtip);
const isVisibleBox=el=>Boolean(el)&&getComputedStyle(el).display!=='none';
const layoutKids=box=>[...box.children].filter(x=>x.matches('.lcol,.lrow,.lst,.w')&&isVisibleBox(x));
function minBoxSize(el,vert){
 const cs=getComputedStyle(el);
 let floor=parseFloat(vert?cs.minHeight:cs.minWidth)||0;
 if(el.matches('.lcol,.lst')){
  const ch=layoutKids(el),gap=parseFloat(cs.rowGap||cs.gap)||0;
  if(vert&&ch.length)floor=Math.max(floor,ch.reduce((s,c)=>s+minBoxSize(c,true),0)+gap*(ch.length-1));
  else if(!vert&&ch.length)floor=Math.max(floor,...ch.map(c=>minBoxSize(c,false)));
 }else if(el.matches('.lrow')){
  const ch=layoutKids(el),gap=parseFloat(cs.columnGap||cs.gap)||0;
  if(vert&&ch.length)floor=Math.max(floor,...ch.map(c=>minBoxSize(c,true)));
  else if(!vert&&ch.length)floor=Math.max(floor,ch.reduce((s,c)=>s+minBoxSize(c,false),0)+gap*(ch.length-1));
 }
 return Math.max(floor,vert?64:(el.classList.contains('lcol')?160:120));
}
function lipkie(a,b,vert,sum){const A=a.getBoundingClientRect(),B=b.getBoundingClientRect(),st=vert?A.top:A.left,gap=(vert?B.top:B.left)-(vert?A.bottom:A.right),out=[];
 const kol=a.classList.contains('lcol');
 for(const el of main.querySelectorAll('.lcol,.lrow,.lst,.w')){if(el===a||el===b||a.contains(el)||b.contains(el)||el.contains(a)||!isVisibleBox(el))continue;
  const q=el.getBoundingClientRect();if(!q.width&&!q.height)continue;
  const s=vert?q.top:q.left,en=vert?q.bottom:q.right;
  out.push({na:en-st,line:en},{na:s-gap-st,line:s}); // край к краю: конец «a» или начало «b» на линии соседа
  if(kol===el.classList.contains('lcol'))out.push({na:en-s,el,who:a},{na:sum-(en-s),el,who:b})} // размер как у соседа
 return out}
function guidesOff(){guide.className='guide';gtip.style.display='none';document.querySelectorAll('.gmatch').forEach(x=>x.classList.remove('gmatch'))}
function pokazatGuide(c,a,b,vert,ev){guidesOff();if(!c)return;const M=main.getBoundingClientRect();
 if(c.line!=null){Object.assign(guide.style,vert?{top:c.line-1+'px',left:M.left+'px',width:M.width+'px',height:'2px'}:{left:c.line-1+'px',top:M.top+'px',height:M.height+'px',width:'2px'});guide.className='guide on';return}
 c.el.classList.add('gmatch');c.who.classList.add('gmatch');
 const imya=c.el.dataset.t?`«${c.el.dataset.t}»`:c.el.classList.contains('lcol')?'соседней колонки':'соседнего ряда';
 gtip.textContent=`${vert?'высота':'ширина'} как у ${imya}`;gtip.style.display='block';
 gtip.style.left=Math.max(8,Math.min(ev.clientX+14,innerWidth-gtip.offsetWidth-8))+'px';
 gtip.style.top=Math.max(8,Math.min(ev.clientY+14,innerHeight-gtip.offsetHeight-8))+'px'}
// граница: меняются только два соседа, сумма их долей не меняется — остальные блоки стоят на месте
function split(e,h,vert){let a=h.parentElement;
 if(vert){const p=a.parentElement;if(p.classList.contains('lst')){const list=layoutKids(p),idx=list.indexOf(a);if(idx<0||idx===list.length-1)a=p.parentElement}
  else if(p.classList.contains('lrow'))a=p}
 const parentSibs=layoutKids(a.parentElement),idx=parentSibs.indexOf(a);
 const b=idx>=0?parentSibs[idx+1]:null;if(!b||b.classList.contains('wph'))return;e.preventDefault();
 const sz=el=>vert?el.getBoundingClientRect().height:el.getBoundingClientRect().width;
 // доли соседей — в пикселях: колонка, упёртая в min-width, иначе сдвигает чужие, и «ширина как у соседа» выходила неравной
 {const px=parentSibs.map(sz),sr=px.reduce((s,v)=>s+v,0)/px.length;
  if(!(sr>0))return;
  parentSibs.forEach((x,i)=>x.style.flexGrow=Math.max(0.01,+(px[i]/sr).toFixed(4)))}
 const sa=sz(a),sb=sz(b),total=sa+sb;if(!(total>0))return;
 const minA=minBoxSize(a,vert),minB=minBoxSize(b,vert);
 const lo=Math.min(minA,total/2),hi=Math.max(lo,total-minB);
 const origA=+a.style.flexGrow,origB=+b.style.flexGrow,G=origA+origB,p0=vert?e.clientY:e.clientX;
 h.classList.add('on');document.body.classList.add('resizing');
 try{h.setPointerCapture(e.pointerId)}catch{}
 const cands=lipkie(a,b,vert,total);let done=false;
 const mv=ev=>{let na=Math.min(Math.max(sa+(vert?ev.clientY:ev.clientX)-p0,lo),hi),best=null;
  for(const c of cands){const d=Math.abs(c.na-na);if(d<=LIP&&c.na>=lo&&c.na<=hi&&(!best||d<best.d))best={...c,d}}
  if(best)na=best.na;
  a.style.flexGrow=Math.max(0.01,+(G*na/total).toFixed(4));
  b.style.flexGrow=Math.max(0.01,+(G*(total-na)/total).toFixed(4));
  pokazatGuide(best,a,b,vert,ev)};
 const finish=(canceled=false)=>{if(done)return;done=true;if(activeGestureCancel===finish)activeGestureCancel=null;
  guidesOff();h.classList.remove('on');document.body.classList.remove('resizing');
  try{if(h.hasPointerCapture?.(e.pointerId))h.releasePointerCapture(e.pointerId)}catch{}
  h.removeEventListener('pointermove',mv);h.removeEventListener('pointerup',onUp);h.removeEventListener('pointercancel',onCancel);h.removeEventListener('lostpointercapture',onUp);
  window.removeEventListener('blur',onCancel);document.removeEventListener('keydown',onKey,true);
  if(canceled){a.style.flexGrow=origA;b.style.flexGrow=origB}else saveLayout()};
 const onUp=()=>finish(false),onCancel=()=>finish(true);
 const onKey=ev=>{if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();finish(true)}};
 activeGestureCancel=finish;
 h.addEventListener('pointermove',mv);h.addEventListener('pointerup',onUp);h.addEventListener('pointercancel',onCancel);h.addEventListener('lostpointercapture',onUp);
 window.addEventListener('blur',onCancel);document.addEventListener('keydown',onKey,true)}
// блок: едет за мышью, на его месте рамка-заглушка; отпустил — встаёт туда, где заглушка.
// Поднёс к левому или правому краю другого блока (четверть ширины) — встают рядом, в один ряд.
function drag(e,w){e.preventDefault();const r=w.getBoundingClientRect(),dx=e.clientX-r.left,dy=e.clientY-r.top;
 const originParent=w.parentElement,originNext=w.nextSibling,originGrow=w.style.flexGrow||1;
 const ph=document.createElement('div');ph.className='wph';ph.style.flexGrow=originGrow;w.before(ph);
 Object.assign(w.style,{width:r.width+'px',height:r.height+'px',left:r.left+'px',top:r.top+'px'});w.classList.add('drag');document.body.classList.add('resizing');document.body.append(w);
 let inRow=ph.parentElement.classList.contains('lrow'),done=false;
 // заглушка сменила ряд на колонку или обратно — доля «высота/ширина» уже не та, начинаем с ровной
 const place=fn=>{fn();const now=ph.parentElement.classList.contains('lrow');if(now!==inRow){ph.style.flexGrow=1;inRow=now}ph.classList.toggle('side',now);tidyRows();markVoid()};
 const beside=(t,left)=>place(()=>{if(!t.parentElement.classList.contains('lrow')){const row=mkRow(t.style.flexGrow||1);t.before(row);t.style.flexGrow=1;row.append(t)}left?t.before(ph):t.after(ph)});
 // Объединение двух соседних колонок в общий ряд стопок с размещением блока на всю ширину под ними.
 const pod=(cL,cR)=>{if([cL,cR].some(c=>c.querySelector(':scope>.lrow')||!c.querySelector(':scope>.w')))return false;
  place(()=>{const gL=+cL.style.flexGrow||1,gR=+cR.style.flexGrow||1,row=mkRow(2);
   for(const[c,g]of[[cL,gL],[cR,gR]]){const s=mkStack(g);s.append(...[...c.children].filter(k=>k.matches('.w')));row.append(s)}
   cL.style.flexGrow=+(gL+gR).toFixed(4);ph.style.flexGrow=1;cL.append(row,ph);cR.remove()});return true};
 const mv=ev=>{w.style.left=ev.clientX-dx+'px';w.style.top=ev.clientY-dy+'px';const x=ev.clientX,y=ev.clientY,cols=[...main.children];
  {const M=main.getBoundingClientRect();if(y>M.bottom-M.height*.15)for(let i=0;i<cols.length-1;i++){const L=cols[i].getBoundingClientRect(),R=cols[i+1].getBoundingClientRect();
   if(x>L.right-30&&x<R.left+30&&pod(cols[i],cols[i+1]))return}}
  const col=cols.find(c=>{const q=c.getBoundingClientRect();return x>=q.left-12&&x<=q.right+12})||(x<cols[0].getBoundingClientRect().left?cols[0]:cols.at(-1));
  const t=kids(col).find(s=>{const q=s.getBoundingClientRect();return y>=q.top-7&&y<=q.bottom+7});
  if(!t){const sib=kids(col).find(s=>y<s.getBoundingClientRect().top);if(sib){if(sib.previousElementSibling!==ph)place(()=>sib.before(ph))}else if(col.lastElementChild!==ph)place(()=>col.append(ph));return}
  const q=t.getBoundingClientRect();
  if(t.classList.contains('lrow')){ // в ряду: самый верх/низ — из ряда в колонку, середина ячейки — стопкой в ней, бока ячейки — место в ряду
   const kr=q.height*.12,cell=[...t.children].find(c=>c!==ph&&c.matches('.w,.lst')&&(r=>x>=r.left+r.width*.25&&x<=r.right-r.width*.25)(c.getBoundingClientRect()));
   if(y<q.top+kr){if(t.previousElementSibling!==ph)place(()=>t.before(ph))}else if(y>q.bottom-kr){if(t.nextElementSibling!==ph)place(()=>t.after(ph))}
   else if(cell){const st=cell.classList.contains('lst')?cell:null,bl=st?[...st.children].filter(c=>c!==ph&&c.matches('.w')):[cell];
    const nx=bl.find(c=>(r=>y<r.top+r.height/2)(c.getBoundingClientRect()));
    if(st&&ph.parentElement===st&&(nx?ph.nextElementSibling===nx:st.lastElementChild===ph))return;
    place(()=>{let s=st;if(!s){s=mkStack(cell.style.flexGrow||1);cell.before(s);cell.style.flexGrow=1;s.append(cell)}nx?nx.before(ph):s.append(ph)})}
   else{const s=[...t.children].find(c=>c!==ph&&c.matches('.w,.lst')&&x<c.getBoundingClientRect().left+c.getBoundingClientRect().width/2);
    if(s){if(s.previousElementSibling!==ph)place(()=>s.before(ph))}else if(t.lastElementChild!==ph)place(()=>t.append(ph))}return}
  const edge=q.width*.25;
  if(x<q.left+edge)return beside(t,true);if(x>q.right-edge)return beside(t,false);
  if(y<q.top+q.height/2){if(t.previousElementSibling!==ph)place(()=>t.before(ph))}else if(t.nextElementSibling!==ph)place(()=>t.after(ph))};
 const finish=(canceled=false)=>{if(done)return;done=true;if(activeGestureCancel===finish)activeGestureCancel=null;
  removeEventListener('pointermove',mv);removeEventListener('pointerup',onUp);removeEventListener('pointercancel',onCancel);
  window.removeEventListener('blur',onUp);document.removeEventListener('keydown',onKey,true);
  w.classList.remove('drag');document.body.classList.remove('resizing');
  for(const k of['width','height','left','top'])w.style[k]='';
  if(canceled&&originParent.isConnected){ph.remove();w.style.flexGrow=originGrow;originParent.insertBefore(w,originNext?.parentNode===originParent?originNext:null)}
  else{w.style.flexGrow=ph.style.flexGrow;ph.replaceWith(w)}
  tidyRows();markVoid();if(!canceled)saveLayout();if(w===W.chat)toBottom()};
 const onUp=()=>finish(false),onCancel=()=>finish(true);
 const onKey=ev=>{if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();finish(true)}};
 activeGestureCancel=finish;
 addEventListener('pointermove',mv);addEventListener('pointerup',onUp);addEventListener('pointercancel',onCancel);
 window.addEventListener('blur',onUp);document.addEventListener('keydown',onKey,true)}

// Restore persisted layout after shared window state has initialized.
{let L=null;try{L=JSON.parse(localStorage.getItem('dzh-layout')||'null');if(L&&L.cols&&!localStorage.getItem('dzh-layout-v1-clean')){L.cols=L.cols.map(c=>({...c,items:(c.items||[]).filter(it=>it[0]!=='focus')}));L.hidden=[...new Set([...(L.hidden||[]),'focus'])];localStorage.setItem('dzh-layout',JSON.stringify(L));localStorage.setItem('dzh-layout-v1-clean','1')}}catch{}applyLayout(L&&L.cols?L:DEF)}
