const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let phase='idle',golosPlaying=false;const PH={idle:['готова','#00e5ff'],think:['думает','#c77dff'],work:['работает','#ffb547'],speak:['говорит','#00e5ff'],ask:['ждёт да','#5affc8'],stop:['стоп','#ff5a7a']};
let themeAccentRgb='0,229,255';
function syncThemeColors(){const css=getComputedStyle(document.documentElement),accent=css.getPropertyValue('--accent').trim();if(!/^#[0-9a-f]{6}$/i.test(accent))return;themeAccentRgb=css.getPropertyValue('--accent-rgb').trim()||themeAccentRgb;PH.idle[1]=PH.speak[1]=accent;PH.work[1]=css.getPropertyValue('--amber').trim()||PH.work[1];PH.ask[1]=css.getPropertyValue('--green').trim()||PH.ask[1]}
document.addEventListener('dzhinni-theme-change',syncThemeColors);syncThemeColors();
const live={processes:{},asks:{},panels:{}};
let providerState={provider:'claude'};
let lastDraft='';function renderProvider(p){if(!p)return;providerState=p;window.renderEngine(p);window.syncComposerQueue?.(p);renderZamer();faza();const d=p.busy&&p.task?.draft?.text||'';if(d!==lastDraft){lastDraft=d;try{renderChat()}catch{}}}
async function codexAction(action){try{renderProvider(await post('/codex/'+action,{}))}catch{$('#codexError').hidden=false;$('#codexError').textContent='Не удалось проверить исполнителя.'}}
$('#codexLogin').onclick=()=>codexAction('login');$('#codexDevice').onclick=()=>codexAction('login-device');$('#codexCheck').onclick=()=>codexAction('status');$('#codexRetry').onclick=()=>codexAction('retry');
function setPhase(p,label){phase=p;$('#phase').textContent=label||PH[p][0]}
// перерисовка раз в минуту заново проигрывала анимацию появления сводок — «панель дёргается»; рисуем только изменившееся
const setHTML=(el,h)=>{if(el._h===h)return false;el._h=h;el.innerHTML=h;return true};
// фаза ядра — из фактов, а не из того, кто последним позвал setPhase: «думает» висело, когда кончился лимит
let sentAt=0;
function limitKonchilsya(){if(providerState.provider==='direct'){const row=(providerState.availability||[]).find(row=>row.executor===providerState.executor);return row?.observation?.quota?.state==='exhausted'?'Лимиты выбранной нейросети исчерпаны':''}const now=Date.now();for(const[l,o]of[['лимит 5 часов',zamer?.pyat],['недельный лимит',zamer?.nedelya]])
 if(o&&o.procent>=100&&o.sbros>now)return `${l} кончился, до ${new Date(o.sbros).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}`;return ''}
function faza(){window.updateChatActivity?.();if(golosPlaying)return setPhase('speak');if(Object.keys(live.asks).length)return setPhase('ask');
 const h=hodL.at(-1),posle=h?h.at:0,lim=limitKonchilsya(),zhdyot=Date.now()-sentAt;
 // Причина ожидания — в шапку, а не только в меню: «молчит» без причины пользователь уже видел.
 const zh=providerState?.provider==='direct'&&!busy()?String(providerState.waiting||''):'';
 if(h&&h.oshibka&&posle>=sentAt-1000&&(Date.now()-posle<30*60e3||lim))return setPhase('stop',h.oshibka);
 if(busy()||Object.values(live.processes).some(p=>p.progress<100&&!p.stoit))return setPhase('work',
   providerState?.provider==='direct'&&providerState.readOnly?'отвечает без записи':undefined);
 if(zh)return setPhase('stop',zh.length>70?zh.slice(0,69)+'…':zh);
 if(sentAt>posle){if(lim)return setPhase('stop',lim);return zhdyot<180e3?setPhase('think'):setPhase('stop','молчит — сессия не отвечает')}
 setPhase('idle')}
async function post(path,data){const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json','x-dzhinni':'1'},body:JSON.stringify(data)});return r.json()}

/* раскладка карты: колонки с блоками, как в Cursor. Ширины и высоты — flex-grow, раскладка в localStorage */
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
// полоса прокрутки у блока — только когда содержимое правда не влезает; пара пикселей запаса не в счёт
//
{const fit=el=>{el.style.overflowY=el.scrollHeight-el.clientHeight>8?'auto':'hidden'};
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
 markVoid();if(!edit)dropVoid();renderTray();toBottom()}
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
function setEdit(on){edit=on;document.body.classList.toggle('edit',on);$('#edbar').hidden=!on;$('#bEdit').classList.toggle('on',on);
 if(on){setView('map');renderTray()}else{dropVoid();saveLayout()}}
$('#bEdit').onclick=()=>setEdit(!edit);$('#eDone').onclick=()=>setEdit(false);
$('#eReset').onclick=()=>{applyLayout(DEF);saveLayout();window.resetChatSplit?.()};
$('#eCol').onclick=()=>{if(main.children.length<5){main.append(mkCol(1));markVoid()}};
main.addEventListener('click',e=>{const b=e.target.closest('[data-hide]');if(!b||!edit)return;pool.append(b.closest('.w'));tidyRows();markVoid();renderTray();saveLayout()});
main.addEventListener('pointerdown',e=>{if(!edit||e.button!==0||e.target.closest('[data-hide],[data-izm]'))return;
 const r=e.target.closest('.ry,.rx,.rxw');if(r)return split(e,r,r.classList.contains('ry'));
 const w=e.target.closest('.w');if(w)drag(e,w)});
// умные направляющие, как в Canva: граница липнет к краю соседнего блока, а размер — к размеру соседа
// той же породы (колонка к колонке, блок к блоку); с чем совпало — показывают линия или пунктир с подписью
const LIP=6,guide=document.createElement('div'),gtip=document.createElement('div');guide.className='guide';gtip.className='gtip';document.body.append(guide,gtip);
function lipkie(a,b,vert,sum){const A=a.getBoundingClientRect(),B=b.getBoundingClientRect(),st=vert?A.top:A.left,gap=(vert?B.top:B.left)-(vert?A.bottom:A.right),out=[];
 const kol=a.classList.contains('lcol');
 for(const el of main.querySelectorAll('.lcol,.lrow,.lst,.w')){if(el===a||el===b||a.contains(el)||b.contains(el)||el.contains(a))continue;
  const q=el.getBoundingClientRect(),s=vert?q.top:q.left,en=vert?q.bottom:q.right;
  out.push({na:en-st,line:en},{na:s-gap-st,line:s}); // край к краю: конец «a» или начало «b» на линии соседа
  if(kol===el.classList.contains('lcol'))out.push({na:en-s,el,who:a},{na:sum-(en-s),el,who:b})} // размер как у соседа
 return out}
function guidesOff(){guide.className='guide';gtip.style.display='none';document.querySelectorAll('.gmatch').forEach(x=>x.classList.remove('gmatch'))}
function pokazatGuide(c,a,b,vert,ev){guidesOff();if(!c)return;const M=main.getBoundingClientRect();
 if(c.line!=null){Object.assign(guide.style,vert?{top:c.line-1+'px',left:M.left+'px',width:M.width+'px',height:'2px'}:{left:c.line-1+'px',top:M.top+'px',height:M.height+'px',width:'2px'});guide.className='guide on';return}
 c.el.classList.add('gmatch');c.who.classList.add('gmatch');
 const imya=c.el.dataset.t?`«${c.el.dataset.t}»`:c.el.classList.contains('lcol')?'соседней колонки':'соседнего ряда';
 gtip.textContent=`${vert?'высота':'ширина'} как у ${imya}`;Object.assign(gtip.style,{display:'block',left:ev.clientX+14+'px',top:ev.clientY+14+'px'})}
// граница: меняются только два соседа, сумма их долей не меняется — остальные блоки стоят на месте
function split(e,h,vert){let a=h.parentElement;
 if(vert){const p=a.parentElement;if(p.classList.contains('lst')&&!a.nextElementSibling)a=p.parentElement; // нижний блок стопки меняет высоту всего ряда
  else if(p.classList.contains('lrow'))a=p} // высоту блока в ряду меняет весь ряд
 const b=a.nextElementSibling;if(!b||b.classList.contains('wph'))return;e.preventDefault();
 const sz=el=>vert?el.getBoundingClientRect().height:el.getBoundingClientRect().width,MIN=vert?64:a.parentElement.classList.contains('lrow')?120:240; // 240 = min-width колонки в CSS
 // доли соседей — в пикселях: колонка, упёртая в min-width, иначе сдвигает чужие, и «ширина как у соседа» выходила неравной
 {const sib=[...a.parentElement.children].filter(x=>x.matches('.lcol,.lrow,.lst,.w')),px=sib.map(sz),sr=px.reduce((s,v)=>s+v,0)/px.length;
  sib.forEach((x,i)=>x.style.flexGrow=+(px[i]/sr).toFixed(4))} // ~1, как в раскладке по умолчанию
 const sa=sz(a),sb=sz(b),G=(+a.style.flexGrow)+(+b.style.flexGrow),p0=vert?e.clientY:e.clientX;
 h.classList.add('on');h.setPointerCapture(e.pointerId);const cands=lipkie(a,b,vert,sa+sb);
 const mv=ev=>{let na=Math.min(Math.max(sa+(vert?ev.clientY:ev.clientX)-p0,MIN),sa+sb-MIN),best=null;
  for(const c of cands){const d=Math.abs(c.na-na);if(d<=LIP&&c.na>=MIN&&c.na<=sa+sb-MIN&&(!best||d<best.d))best={...c,d}}
  if(best)na=best.na;a.style.flexGrow=G*na/(sa+sb);b.style.flexGrow=G*(sa+sb-na)/(sa+sb);pokazatGuide(best,a,b,vert,ev)};
 const up=()=>{guidesOff();h.classList.remove('on');h.removeEventListener('pointermove',mv);h.removeEventListener('pointerup',up);h.removeEventListener('pointercancel',up);saveLayout()};
 h.addEventListener('pointermove',mv);h.addEventListener('pointerup',up);h.addEventListener('pointercancel',up)}
// блок: едет за мышью, на его месте рамка-заглушка; отпустил — встаёт туда, где заглушка.
// Поднёс к левому или правому краю другого блока (четверть ширины) — встают рядом, в один ряд.
function drag(e,w){e.preventDefault();const r=w.getBoundingClientRect(),dx=e.clientX-r.left,dy=e.clientY-r.top;
 const ph=document.createElement('div');ph.className='wph';ph.style.flexGrow=w.style.flexGrow||1;w.before(ph);
 Object.assign(w.style,{width:r.width+'px',height:r.height+'px',left:r.left+'px',top:r.top+'px'});w.classList.add('drag');document.body.append(w);
 let inRow=ph.parentElement.classList.contains('lrow');
 // заглушка сменила ряд на колонку или обратно — доля «высота/ширина» уже не та, начинаем с ровной
 const place=fn=>{fn();const now=ph.parentElement.classList.contains('lrow');if(now!==inRow){ph.style.flexGrow=1;inRow=now}ph.classList.toggle('side',now);tidyRows();markVoid()};
 const beside=(t,left)=>place(()=>{if(!t.parentElement.classList.contains('lrow')){const row=mkRow(t.style.flexGrow||1);t.before(row);t.style.flexGrow=1;row.append(t)}left?t.before(ph):t.after(ph)});
 // Объединение двух соседних колонок в общий ряд стопок с размещением блока на всю ширину под ними.
 const pod=(cL,cR)=>{if([cL,cR].some(c=>c.querySelector(':scope>.lrow')))return false;
  place(()=>{const gL=+cL.style.flexGrow||1,gR=+cR.style.flexGrow||1,row=mkRow(2);
   for(const[c,g]of[[cL,gL],[cR,gR]]){const s=mkStack(g);s.append(...[...c.children].filter(k=>k.matches('.w')));row.append(s)}
   cL.style.flexGrow=+(gL+gR).toFixed(4);ph.style.flexGrow=1;cL.append(row,ph);cR.remove()});return true};
 const mv=ev=>{w.style.left=ev.clientX-dx+'px';w.style.top=ev.clientY-dy+'px';const x=ev.clientX,y=ev.clientY,cols=[...main.children];
  {const M=main.getBoundingClientRect();if(y>M.bottom-M.height*.15)for(let i=0;i<cols.length-1;i++){const L=cols[i].getBoundingClientRect(),R=cols[i+1].getBoundingClientRect();
   if(x>L.right-30&&x<R.left+30&&pod(cols[i],cols[i+1]))return}}
  const col=cols.find(c=>{const q=c.getBoundingClientRect();return x>=q.left-12&&x<=q.right+12})||(x<cols[0].getBoundingClientRect().left?cols[0]:cols.at(-1));
  const t=kids(col).find(s=>{const q=s.getBoundingClientRect();return y>=q.top-7&&y<=q.bottom+7});
  if(!t){const sib=kids(col).find(s=>y<s.getBoundingClientRect().top);if(sib){if(sib.previousElementSibling!==ph)place(()=>sib.before(ph))}else if(col.lastElementChild!==ph)place(()=>col.append(ph));return}
  const q=t.getBoundingClientRect(),top=y<q.top+q.height*.25,bot=y>q.bottom-q.height*.25;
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
 const up=()=>{removeEventListener('pointermove',mv);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);
  w.classList.remove('drag');for(const k of['width','height','left','top'])w.style[k]='';w.style.flexGrow=ph.style.flexGrow;ph.replaceWith(w);tidyRows();markVoid();saveLayout();if(w===W.chat)toBottom()};
 addEventListener('pointermove',mv);addEventListener('pointerup',up);addEventListener('pointercancel',up)}

/* отрисовка */
// «осталось ~N мин»: сколько ушло на сделанное, столько же в пропорции на остаток
const ostalos=p=>{if(!p.start||p.progress<=0||p.progress>=100||p.stoit)return'';const ms=(p.at-p.start)*(100-p.progress)/p.progress,m=Math.max(1,Math.round(ms/60000));
 return' · осталось ~'+(m<60?m+' мин':Math.floor(m/60)+' ч'+(m%60?' '+m%60+' мин':''))};
// готовое висит 10 минут и уходит
const svezhee=p=>p.progress<100||Date.now()-(p.at||0)<6e5;setInterval(()=>{if(oknoMotion.active())renderProcs()},60000);
// Готовое и остановленное убирается ✓ сразу;
// Помним id: пока дело готово или стоит, оно скрыто; пошло заново — снова видно. (Время не годится: мост его
// обновляет при каждой отправке, и галочка «не закрывала» — пользователь .)
const skryto=(()=>{try{return JSON.parse(localStorage.getItem('dzh-skryto')||'{}')}catch(e){return{}}})();
const neSkryto=p=>!(skryto[p.id]&&(p.progress>=100||p.stoit));
$('#procs')?.addEventListener('click',e=>{const b=e.target.closest('[data-skryt]');if(!b)return;const p=live.processes[b.dataset.skryt];if(!p)return;
 skryto[p.id]=Date.now();try{localStorage.setItem('dzh-skryto',JSON.stringify(skryto))}catch(e){}renderProcs()});
function renderProcs(){if(!$('#procs')){faza();return}const a=Object.values(live.processes).filter(svezhee).filter(neSkryto).sort((x,y)=>y.at-x.at).slice(0,6);$('#nProc').textContent=a.filter(p=>p.progress<100&&!p.stoit).length||'';
 setHTML($('#procs'),a.length?a.map(p=>`<div class="row"><div class="grow">${esc(p.name)}<div class="sub">${p.progress>=100?'готово':p.ag?(p.stoit?'⛔ молчит 15 мин':'работает'):p.stoit?'⛔ остановлено на '+Math.round(p.progress)+'%':Math.round(p.progress)+'%'+ostalos(p)}${p.note?' · '+esc(p.note):''}</div><div class="prog"><i style="width:${p.progress}%"></i></div></div>${p.progress>=100||p.stoit?`<button class="lnk" data-skryt="${esc(p.id)}" title="Убрать надпись" style="font-size:18px;padding:0 6px;align-self:center">✓</button>`:''}</div>`).join(''):hodL.length?'':'<div class="empty">Пока тихо. Здесь будет видно каждое моё действие.</div>');
 faza()}
/* лента хода: каждое действие сессии приходит от мода само */
let hodL=[];const tm=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
const busy=()=>{if(providerState.provider!=='claude'&&typeof providerState.busy==='boolean')return providerState.busy;const h=hodL.at(-1);return !!h&&!h.konec&&Date.now()-h.at<120000};
function renderHod(){if(!$('#hod')){faza();return}const a=hodL.slice(-7).reverse();
 setHTML($('#hod'),a.map((h,i)=>h.konec?`<div class="hl done"><b>${tm(h.at)}</b><span>${h.oshibka?'⛔ '+esc(h.oshibka):'✓ ответила, жду тебя'}</span></div>`:`<div class="hl${!i?' now':''}"><b>${tm(h.at)}</b><span>${esc(h.text)}</span></div>`).join(''));
 if(!Object.keys(live.processes).length)setHTML($('#procs'),'');
 $('#nProc').textContent=a[0]&&!a[0].konec&&busy()?'работает':(Object.values(live.processes).filter(p=>p.progress<100&&!p.stoit).length||'');
 faza()}
setInterval(()=>{if(!oknoMotion.active())return;if(hodL.length&&!busy())renderHod();else faza()},15000);
// «Ждёт тебя»: сверху разрешения (ДА/НЕТ), ниже вопросы, ответа на которые я жду
function renderAsks(){const a=Object.values(live.asks),v=live.voprosy||[];$('#nAsk').textContent=(a.length+v.filter(q=>!q.otvechen).length)||'';
 setHTML($('#asks'),a.length||v.length?a.map(k=>`<div class="row" style="align-items:flex-start"><div class="grow">${esc(k.tool)}<div class="sub">${esc(k.what)}</div>${k.preview?`<pre class="pv">${esc(k.preview)}</pre>`:''}</div><button class="yes" data-id="${esc(k.id)}" data-v="1">ДА</button><button class="no" data-id="${esc(k.id)}" data-v="0">НЕТ</button></div>`).join('')
  +v.map(q=>`<div class="row" style="align-items:flex-start${q.otvechen?';opacity:.55':''}"><div class="grow">${q.otvechen?'✓':'❓'} ${esc(q.text)}<div class="sub">${q.otvechen?'ответ получен '+tm(q.otvechen)+', Джинни разбирает':'жду с '+new Date(q.at).toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit'})}</div></div><button class="yes" data-q="${esc(q.id)}" data-v="otv">ОТВЕТИТЬ</button><button class="no" data-q="${esc(q.id)}" data-v="snyat" title="Убрать: вопрос отпал">✕</button></div>`).join('')
  :'<div class="empty">Ничего не ждёт.</div>');
 document.querySelectorAll('#asks button[data-id]').forEach(b=>b.onclick=async()=>{b.disabled=true;await post('/verdict',{id:b.dataset.id,allow:b.dataset.v==='1'});delete live.asks[b.dataset.id];renderAsks()});
 document.querySelectorAll('#asks button[data-q]').forEach(b=>b.onclick=async()=>{const q=v.find(x=>x.id===b.dataset.q);if(!q)return;
  if(b.dataset.v==='otv')return fillQ(`Ответ на твой вопрос «${q.text}»: `);
  b.disabled=true;await post('/vopros-snyat',{id:q.id});live.voprosy=v.filter(x=>x.id!==q.id);renderAsks()});
 if(a.length)setPhase('ask');else renderProcs()}
// убранная сводка не возвращается после F5; новая версия той же сводки (другое содержимое) — покажется снова
const pSled=p=>JSON.stringify([p.title,p.rows]);
let pUbrano={};try{pUbrano=JSON.parse(localStorage.getItem('dzh-panels-ubrano')||'{}')}catch{}
function ubratPanel(id){const p=live.panels[id];if(!p)return;pUbrano[id]=pSled(p);try{localStorage.setItem('dzh-panels-ubrano',JSON.stringify(pUbrano))}catch{}renderPanels()}
function renderPanels(){$('#panels').onclick=e=>{const b=e.target.closest('[data-ub]');if(b)ubratPanel(b.dataset.ub)};setHTML($('#panels'),Object.values(live.panels).filter(p=>pUbrano[p.id]!==pSled(p)).map(p=>`<div class="panel" style="${p.color?'--pc:'+esc(p.color):''}"><div class="ph">${esc(p.title)}<small>от Джинни · <button class="lnk" data-ub="${esc(p.id)}" title="Убрать эту сводку из окна">убрать ×</button></small></div>${p.rows.map(r=>`<div class="row"><div class="grow">${esc(r.text)}${r.sub?`<div class="sub">${esc(r.sub)}</div>`:''}</div></div>`).join('')}</div>`).join(''))}
/* история переписки */
let chat=[],unread=0;const hm=t=>new Date(t).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
// Кто ответил на самом деле: подпись «Джинни» остаётся, исполнитель виден рядом.
const OTVETCHIK={codex:'Codex',qoder:'Qoder',claude:'Claude',deepseek:'DeepSeek',opencode:'OpenCode',support:'разработчики'};
const otKogo=m=>m.who==='ty'?'ты':'Джинни'+(m.engine?` · ${OTVETCHIK[m.engine]||m.engine}`:'');
const IMG=/\.(png|jpe?g|gif|webp|bmp)$/i;
const mFiles=fs=>fs&&fs.length?`<div class="mf">${fs.map(n=>{const u='/f/'+encodeURIComponent(n),short=n.replace(/^\d{8}-\d{6}-\d+-/,'');return IMG.test(n)?`<a href="${u}" target="_blank" title="${esc(short)}" style="padding:0;border:0"><img src="${u}" alt="${esc(short)}"></a>`:`<a href="${u}" target="_blank">📎 ${esc(short)}</a>`}).join('')}</div>`:'';
const vnizu=l=>l.scrollHeight-l.scrollTop-l.clientHeight<40;
// кнопка ↓ по центру внизу переписки: видна, пока ты выше конца; нажал — плавно к последнему сообщению
function strelka(l,n){const p=l.parentElement;let b=p.querySelector(':scope>.vniz');
 if(!b){b=document.createElement('button');b.className='vniz';b.title='К последнему сообщению';b.hidden=true;b.dataset.n=0;
  b.onclick=()=>l.scrollTo({top:l.scrollHeight,behavior:'smooth'});p.appendChild(b);
  l.addEventListener('scroll',()=>{const v=vnizu(l);if(v){b.dataset.n=0}b.hidden=v;b.innerHTML='↓'+(+b.dataset.n?`<b>${b.dataset.n}</b>`:'')})}
 if(n){b.dataset.n=(+b.dataset.n||0)+n}if(!vnizu(l)){b.hidden=false;b.innerHTML='↓'+(+b.dataset.n?`<b>${b.dataset.n}</b>`:'')}}
// путь к отчёту в ответе — ссылка; нажал — полный текст открывается прямо в окне (чтец поверх всего).
const PUT_RX=/(?:[A-Za-z]:[\\/](?:[^\\/\n<>"]+[\\/])*?)?(?:[\wА-Яа-яЁё.\-]+[\\/])+[\wА-Яа-яЁё.\-]+\.(?:md|txt)\b/g;
// Строка «📎 путь» —
// карточка файла (картинка видна сразу, у всего есть «скачать»); путь к картинке/документу в тексте — ссылка «скачать».
const FAJL_RX=/(?:[A-Za-z]:[\\/](?:[^\\/\n<>"]+[\\/])*?)?(?:[\wА-Яа-яЁё.\-]+[\\/])+[\wА-Яа-яЁё.\-]+\.(?:jpe?g|png|webp|gif|pdf|mp3|wav|ogg|m4a|mp4|webm|mov|docx|xlsx|pptx|csv|zip)\b/gi;
const KARTINKA=/\.(jpe?g|png|webp|gif)$/i,ZVUK=/\.(mp3|wav|ogg|m4a)$/i;
const urlF=(p,dl)=>'/api/skachat?put='+encodeURIComponent(p)+(dl?'&dl=1':'');
const kindF=p=>/\.apk$/i.test(p)?'apk':/\.pdf$/i.test(p)?'pdf':KARTINKA.test(p)?'image':ZVUK.test(p)?'audio':/\.(mp4|webm|mov)$/i.test(p)?'video':/\.(xlsx?|csv|tsv)$/i.test(p)?'table':/\.(zip|7z|rar)$/i.test(p)?'archive':'document';
function fajlKartochka(p){const imya=p.split(/[\\/]/).pop(),skach=`<a class="lnk" href="${urlF(p,1)}" download="${esc(imya)}">скачать</a>`;
 if(!KARTINKA.test(p)&&!ZVUK.test(p))return `<a class="file-tile" data-kind="${kindF(p)}" href="${urlF(p,1)}" download="${esc(imya)}" title="Скачать ${esc(imya)}" aria-label="Скачать файл ${esc(imya)}"><span class="file-type">${esc(imya.includes('.')?imya.split('.').pop().toUpperCase():'ФАЙЛ')}</span><span class="file-title">${esc(imya.replace(/\.[^.]+$/,''))}</span></a>`;
 const vid=KARTINKA.test(p)?`<img src="${urlF(p)}" alt="" loading="lazy" data-uvel="${esc(p)}">`:ZVUK.test(p)?`<audio controls preload="none" src="${urlF(p)}"></audio>`:'';
 const otkr=/\.(md|txt)$/i.test(p)?` · <a class="put lnk" data-put="${esc(p)}">открыть</a>`:'';
 return `<div class="fajl" data-kind="${kindF(p)}"><span class="file-type">${esc(imya.split('.').pop().toUpperCase())}</span>${vid}<div class="fajlNiz"><span>📎 ${esc(imya)}</span> ${skach}${otkr}</div></div>`}
const lokalnyePuti=t=>esc(t).replace(PUT_RX,p=>`<a class="put" data-put="${p}" title="Открыть полный текст">${p}</a>`)
 .replace(FAJL_RX,p=>p.includes('class=')?p:`<a class="put-f" href="${urlF(p.replace(/&amp;/g,'&'),1)}" download title="Скачать">${p}</a>`).replace(/`([^`\n]+)`/g,'<code>$1</code>');
// Parse web links before local paths/HTML escaping so a remote PDF is never a local file.
function sPutyami(t){
 const source=String(t),tokens=/`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/(?:[^\s<>()]+|\([^\s<>()]*\))+)\)|(https?:\/\/[^\s<>`"]+)/gi;
 let html='',offset=0;
 for(const m of source.matchAll(tokens)){
  html+=lokalnyePuti(source.slice(offset,m.index));offset=m.index+m[0].length;
  if(m[1]!=null){html+=`<code>${esc(m[1])}</code>`;continue}
  let url=m[3]||m[4],suffix='';
  if(!m[3]){
   const original=url;if(source.slice(0,m.index).endsWith('**')&&url.endsWith('**'))url=url.slice(0,-2);
   url=url.replace(/[.,;:!?…»'”]+$/g,'');
   for(const[open,close]of[['(',')'],['[',']'],['{','}']])while(url.endsWith(close)&&url.split(close).length>url.split(open).length)url=url.slice(0,-1);
   suffix=original.slice(url.length);
  }
  let valid=false;try{const parsed=new URL(url);valid=['http:','https:'].includes(parsed.protocol)&&!!parsed.hostname}catch{}
  html+=valid?`<a class="web-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(m[2]||url)}</a>${esc(suffix)}`:esc(m[0]);
 }
 return html+lokalnyePuti(source.slice(offset));
}
// Команда = строка с «! »
// в начале или блок в ```; рисуем тёмным блоком моноширинным, кнопка кладёт текст в буфер.
const kodBlok=k=>`<div class="kod"><pre>${esc(k)}</pre><button class="lnk kop" title="Скопировать в буфер">копировать</button></div>`;
function tekstHtml(t){return String(t).split(/```[a-z]*\n?([\s\S]*?)```/).map((ch,i)=>i%2?kodBlok(ch.replace(/\n$/,'')):
 ch.split('\n').map(s=>/^\s*! \S/.test(s)?'\u0000'+kodBlok(s.trim())+'\u0000':/^\s*📎\s*\S/.test(s)?'\u0000'+fajlKartochka(s.replace(/^\s*📎\s*/,'').trim())+'\u0000':sPutyami(s)).join('\n')).join('\u0000')
 .replace(/\n?\u0000\n?/g,'')}
document.addEventListener('click',async e=>{const b=e.target.closest('.kop');if(!b)return;const t=b.previousElementSibling.textContent;
 try{await navigator.clipboard.writeText(t)}catch{const a=document.createElement('textarea');a.value=t;document.body.append(a);a.select();document.execCommand('copy');a.remove()}
 b.textContent='скопировано ✓';setTimeout(()=>b.textContent='копировать',1500)});
function mdHtml(src){const e=s=>esc(s).replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>').replace(/`([^`]+)`/g,'<code>$1</code>');
 const L=src.replace(/\r/g,'').replace(/^---\n[\s\S]*?\n---\n/,'').split('\n');let o='',spisok=false,tab=false,abz=[];
 // строки одного абзаца склеиваем: жирный и цитата, разбитые переносом, не рвутся
 const zakryt=()=>{if(abz.length){o+='<p>'+e(abz.join(' '))+'</p>';abz=[]}if(spisok){o+='</'+spisok+'>';spisok=false}if(tab){o+='</table>';tab=false}};
 for(const s of L){let m;
  if(/^\|/.test(s)){if(/^\|[\s|:-]+\|$/.test(s))continue;if(abz.length||spisok){const t=tab;tab=false;zakryt();tab=t}if(!tab){o+='<table>';tab=true}o+='<tr>'+s.replace(/^\||\|$/g,'').split('|').map(c=>'<td>'+e(c.trim())+'</td>').join('')+'</tr>';continue}
  // /«1)» — нумерованный список, а не абзац; spisok хранит вид списка: 'ul' | 'ol'
  if((m=s.match(/^\s*[-*] (.*)/))||(m=s.match(/^\s*(\d{1,3})[.)] (.*)/))){const vid=m.length>2?'ol':'ul',txt=m[m.length-1];
   if(spisok!==vid)zakryt();   // абзац, таблица или список другого вида закрываются; свой вид продолжается
   if(!spisok){o+=vid==='ol'?`<ol${+m[1]>1?` start="${+m[1]}"`:''}>`:'<ul>';spisok=vid}o+='<li>'+e(txt)+'</li>';continue}
  if(spisok&&/^\s{2,}\S/.test(s)){o=o.replace(/<\/li>$/,' '+e(s.trim())+'</li>');continue}   // продолжение пункта
  if((m=s.match(/^(#{1,4}) (.*)/))){zakryt();o+=`<h${m[1].length+1}>${e(m[2])}</h${m[1].length+1}>`}
  else if((m=s.match(/^> ?(.*)/))){zakryt();o+='<blockquote>'+e(m[1])+'</blockquote>'}
  else if(s.trim()){if(spisok||tab){const a=abz;abz=[];zakryt();abz=a}abz.push(s.trim())}
  else zakryt()}
 zakryt();return o}
async function otkrytFajl(put){const d=$('#chtec');d.hidden=false;$('#chtecPut').textContent=put;$('#chtecTelo').innerHTML='<div class="empty">Открываю…</div>';
 try{const r=await fetch('/api/fajl?put='+encodeURIComponent(put)),j=await r.json();
  $('#chtecTelo').innerHTML=r.ok?mdHtml(j.tekst):`<div class="empty">${esc(j.oshibka||'не открылся')}${r.status===404&&!j.oshibka?'':''}</div>`}
 catch{$('#chtecTelo').innerHTML='<div class="empty">Мост не отдал файл: старый мост? Переподключи его (/mcp → dzhinni).</div>'}
 $('#chtecTelo').scrollTop=0}
document.addEventListener('click',e=>{const a=e.target.closest('a.put');if(a){e.preventDefault();otkrytFajl(a.dataset.put)}});
// картинка в карточке → крупно в чтеце
document.addEventListener('click',e=>{const i=e.target.closest('img[data-uvel]');if(!i)return;const d=$('#chtec');d.hidden=false;
 $('#chtecPut').textContent=i.dataset.uvel;$('#chtecTelo').innerHTML=`<img src="${i.src}" alt="" style="max-width:100%;display:block;margin:0 auto">`});
// Документы: всё, на что Джинни сослалась, — здесь; «в архив» убирает с глаз, в архиве — «вернуть»
let doki=[],dokArh=false;
const dnMes=t=>{const d=new Date(t);return d.toLocaleDateString('ru',{day:'numeric',month:'short'})+' '+hm(t)};
function renderDoki(){const v=doki.filter(d=>!!d.arhiv===dokArh),na=doki.filter(d=>d.arhiv).length;
 $('#nDok').textContent=dokArh?'':(doki.length-na||'');$('#bDokArh').textContent=dokArh?'← назад':'архив'+(na?' '+na:'');
 setHTML($('#doki'),v.length?v.map(d=>`<div class="row dok"><div class="grow"><a class="put" data-put="${esc(d.put)}" title="${esc(d.put)}">${esc(d.nazv)}</a><div class="sub">${dnMes(d.posl)}${d.raz>1?' · упоминала '+d.raz+' раз':''} · ${esc(d.put.split('/').slice(-2,-1)[0]||'')}</div></div><button class="lnk" data-dok="${esc(d.put)}" data-arh="${dokArh?0:1}" title="${dokArh?'Вернуть в список':'Убрать в архив — можно вернуть'}">${dokArh?'вернуть':'в архив'}</button></div>`).join(''):`<div class="empty">${dokArh?'Архив пуст.':'Здесь соберутся отчёты и разборы, на которые я ссылаюсь в ответах.'}</div>`)}
async function loadDoki(){try{doki=await (await fetch('/api/dokumenty')).json();renderDoki();if(clientInterface&&!dokArh&&!doki.length)$('#doki .empty').textContent='Здесь появятся распознанные ссылки на файлы .md и .txt из ответов.'}catch{}}
$('#bDokArh').onclick=()=>{dokArh=!dokArh;renderDoki()};
$('#doki').addEventListener('click',async e=>{const b=e.target.closest('[data-dok]');if(!b)return;b.disabled=true;
 try{await post('/dokument',{put:b.dataset.dok,arhiv:b.dataset.arh==='1'})}catch{}
 loadDoki()});
loadDoki();
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#chtec').hidden)$('#chtec').hidden=true});
// Переписка показывает разметку ответов: без неё `**` и `##` видны как мусор.
// Форматирование и обновление только изменившихся сообщений — chat-render.js.
const chatOnMap=()=>!main.hidden&&main.contains(W.chat);
function toggleHist(open){$('#hist').classList.toggle('open',open);$('#bHist').classList.toggle('on',open);if(open){unread=0;renderChat()}}
// переписка на карте — «История» листает её вниз и подсвечивает; нет на карте — выезжает шторка
$('#bHist').onclick=()=>{if(chatOnMap()&&!$('#hist').classList.contains('open')){unread=0;renderChat();W.chat.classList.remove('flash');void W.chat.offsetWidth;W.chat.classList.add('flash');return}
 toggleHist(!$('#hist').classList.contains('open'))};
$('#bHistX').onclick=()=>toggleHist(false);
$('#bPin').onclick=()=>{if(!main.contains(W.chat)){const c=main.children[Math.min(1,main.children.length-1)];W.chat.style.flexGrow=2;c.append(W.chat);markVoid();renderTray();saveLayout()}toggleHist(false);setView('map');toBottom()};
{let L=null;try{L=JSON.parse(localStorage.getItem('dzh-layout')||'null');if(L&&L.cols&&!localStorage.getItem('dzh-layout-v1-clean')){L.cols=L.cols.map(c=>({...c,items:(c.items||[]).filter(it=>it[0]!=='focus')}));L.hidden=[...new Set([...(L.hidden||[]),'focus'])];localStorage.setItem('dzh-layout',JSON.stringify(L));localStorage.setItem('dzh-layout-v1-clean','1')}}catch{}applyLayout(L&&L.cols?L:DEF)}
// карта стоит НАД полем ввода: поле остаётся во всю ширину
new ResizeObserver(()=>document.body.style.setProperty('--fh',$('footer').offsetHeight+'px')).observe($('footer'));
new ResizeObserver(()=>document.body.style.setProperty('--hh',$('header').offsetHeight+'px')).observe($('header'));
document.addEventListener('click',e=>{const menu=$('#codexMenu');if(menu.open&&!menu.contains(e.target))menu.open=false});
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('#codexMenu').open=false});
new ResizeObserver(()=>document.body.style.setProperty('--eh',$('#edbar').offsetHeight+'px')).observe($('#edbar'));
// своё окно (pywebview) глушит клавиши браузера — F5 и Ctrl+R делаем сами
document.addEventListener('keydown',e=>{if(e.key==='F5'||(e.ctrlKey&&(e.key==='r'||e.key==='к'))){e.preventDefault();location.reload()}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(edit)setEdit(false);toggleHist(false);$('#otz')?.classList.remove('open');$('#quickNotes')?.classList.remove('open');if($('footer').classList.contains('big'))bigMode(false)}});

// железо — своим блоком «Ноутбук»: градусы и нагрузка процессора и видеокарты, раз в 10 с
const gradC=(c,zh,kr)=>c==null?'#4da3ff':c<zh?'#5affc8':c<kr?'#ffb547':'#ff5a7a';
async function loadZhelezo(){let z;try{z=await (await fetch('/api/zhelezo')).json()}catch{return}const rows=[];
 rows.push({l:'Процессор',p:z.cpu.nagruzka??null,c:gradC(z.cpu.c,80,90),sub:z.cpu.c!=null?`${Math.round(z.cpu.c)}° · опасно с 90°`:'Датчик температуры недоступен'});
 if(z.ram){const g=b=>(b/2**30).toFixed(1);rows.push({l:'Оперативная память',p:z.ram.pc,c:z.ram.pc<75?'#5affc8':z.ram.pc<90?'#ffb547':'#ff5a7a',sub:`занято ${g(z.ram.zanyato)} из ${g(z.ram.vsego)} ГБ · свободно ${g(z.ram.vsego-z.ram.zanyato)} ГБ`})}
 if(z.gpu){const g=z.gpu,parts=[];if(g.spit)parts.push('спит');else if(Number.isFinite(g.c))parts.push(Math.round(g.c)+'°');if(Number.isFinite(g.pamyat)&&g.pamyatVsego>0)parts.push(`память ${g.pamyat}% (${(g.pamyatMb/1024).toFixed(1)} из ${(g.pamyatVsego/1024).toFixed(0)} ГБ)`);else if(Number.isFinite(g.pamyatMb)&&g.pamyatMb>0)parts.push(`видеопамять ${(g.pamyatMb/1024).toFixed(1)} ГБ`);else if(g.name)parts.push(g.name);rows.push({l:'Видеокарта',p:Number.isFinite(g.nagruzka)?g.nagruzka:null,c:gradC(g.c,75,85),sub:parts.join(' · ')||(g.name||'Активна')})}
 }
loadZhelezo();setInterval(()=>{if(oknoMotion.active())loadZhelezo()},10000);




 // не отправлять за человека






/* слух: окно само пишет микрофон (16 кГц), мост расшифровывает на этом компьютере (GigaAM); без модели — распознавание браузера */




// набранное руками во время диктовки не затирать — поле изменилось не нами → оно и есть новая основа



 // модель грузится заранее, чтобы первая запись не ждала



/* поле ввода: растёт по тексту, ⤢ — большое */
const grow=()=>{const q=$('#q');if($('footer').classList.contains('big'))return;q.style.height='auto';q.style.height=q.scrollHeight+'px'};
function bigMode(on){$('footer').classList.toggle('big',on);$('#bBig').textContent=on?'⤡':'⤢';$('#q').style.height='';if(!on)grow();$('#q').focus();
 $('#hint').textContent=on?'Большое поле: Enter — новая строка, Ctrl+Enter — отправить, Esc — свернуть.':''}
$('#bBig').onclick=()=>bigMode(!$('footer').classList.contains('big'));
$('#q').addEventListener('input',grow);
$('#q').addEventListener('keydown',e=>{if(e.key!=='Enter')return;const big=$('footer').classList.contains('big');if(big?(e.ctrlKey||e.metaKey):!(e.shiftKey||e.ctrlKey)){e.preventDefault();$('#f').requestSubmit()}});

let sayT;function say(t){clearInterval(sayT);const el=$('#say');let i=0;faza();sayT=setInterval(()=>{i=oknoMotion.active()?i+2:t.length;el.textContent=t.slice(0,i);if(i>=t.length)clearInterval(sayT)},18)}


// правку вносит мост в задача.md, в Notion её увезёт синк задач




async function loadState(){
 const s=await (await fetch('/api/state')).json();
 // «нажал F5 и всё пропало». История — первой: ошибка ниже в этой функции больше не оставляет окно без переписки.
 if(s.live?.chat&&s.live.chat.length>=chat.length){chat=s.live.chat.slice(-300);try{renderChat()}catch{}}
 renderProvider(s.provider);
 $('#tRepo').textContent=s.repo.split(/[\\/]/).slice(-1)[0];
  // пока правишь — минутное обновление поле не сбивает
 
 
 const c=s.counts;$('#kv').innerHTML=[['живых задач',c.tasksLive],['навыков',c.skills],['механик',c.mech],['модулей механик',c.mechModules]].map(([a,b])=>`<div><label>${a}</label><span class="big">${b==null?'—':Number(b).toLocaleString('ru-RU')}</span></div>`).join('');
 s.live.processes.forEach(p=>live.processes[p.id]=p);s.live.asks.forEach(k=>live.asks[k.id]=k);live.voprosy=s.live.voprosy||[];s.live.panels.forEach(p=>live.panels[p.id]=p);
 renderProcs();renderAsks();renderPanels();if(s.live.said&&!$('#say').textContent)$('#say').textContent=s.live.said.text;
 if(s.live.zamer){zamer=s.live.zamer;renderZamer()}
 if(s.live.hod&&s.live.hod.length>=hodL.length){hodL=s.live.hod;renderHod()}
}
function connect(){
 const es=window.dzhEs=new EventSource('/events');   // один поток на окно — виджеты (vidzhety_okno.js) слушают его же
 es.addEventListener('provider',e=>renderProvider(JSON.parse(e.data)));
 es.onopen=()=>{$('#dLink').classList.add('on');$('#tLink').textContent='';$('#tLink').hidden=true;fetch('/api/provider').then(r=>r.json()).then(renderProvider).catch(()=>{})};
 es.onerror=()=>{$('#dLink').classList.remove('on');$('#tLink').textContent='нет связи — сессия Джинни закрыта?'};
 es.addEventListener('say',e=>say(JSON.parse(e.data).text));
 es.addEventListener('process',e=>{const p=JSON.parse(e.data);if(p.ubrat)delete live.processes[p.id];else live.processes[p.id]=p;renderProcs()});
 es.addEventListener('panel',e=>{const p=JSON.parse(e.data);if(p.ubrat)delete live.panels[p.id];else live.panels[p.id]=p;renderPanels()});
 es.addEventListener('ask',e=>{const k=JSON.parse(e.data);live.asks[k.id]=k;renderAsks()});
 es.addEventListener('voprosy',e=>{live.voprosy=JSON.parse(e.data);renderAsks()});
 es.addEventListener('doki',e=>{doki=JSON.parse(e.data);renderDoki()});
 es.addEventListener('asked',e=>{delete live.asks[JSON.parse(e.data).id];renderAsks()});
 es.addEventListener('chat',e=>{const m=JSON.parse(e.data);chat.push(m);chat=chat.slice(-300);if(m.who==='ya'&&!$('#hist').classList.contains('open')&&!chatOnMap())unread++;renderChat()});
 es.addEventListener('zamer',e=>{zamer=JSON.parse(e.data);renderZamer()});
 es.addEventListener('hod',e=>{const h=JSON.parse(e.data);hodL.push(h);hodL=hodL.slice(-40);renderHod()});
 
}
/* вложения: Ctrl+V скриншота, 📎, перетаскивание; файл сразу уезжает на мост, в сессию уходит путь */
initializeChatComposer();

setInterval(()=>{if(oknoMotion.active())$('#clock').textContent=new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})},1000);
setInterval(()=>{if(oknoMotion.active())loadState().catch(()=>{})},60000);
// Мост мог перезапускаться в момент F5: повторить через 3 с, а не ждать минутного опроса с пустой перепиской.
const pervayaZagruzka=n=>loadState().catch(()=>{$('#hint').textContent='Мост не отвечает.';if(n<20)setTimeout(()=>pervayaZagruzka(n+1),3000)});
pervayaZagruzka(0);connect();



function setView(view) {
  if (![ 'map', 'none' ].includes(view) && !String(view).startsWith('p-')) view = 'map'
  $('#vMap').hidden = view !== 'map'
  $('#tMap').classList.toggle('on', view === 'map')

  if (view !== 'map' && edit) setEdit(false)
  try { localStorage.setItem('dzh-view', view) } catch {}
  window.scrollTo(0, 0)
}






















// Карточка задачи:
// статус меняется кнопками, свойства — область, проект, срок; картинки, файлы и ссылки видны отдельно; ниже — текст задачи.





$('#tMap').onclick=()=>setView('map');$('#tMap').onclick=()=>setView('map');

/* история работы: переписка, действия и ★-решения летописца по дням */
let istDen='';
const dnya=t=>{const d=new Date(t),p=n=>String(n).padStart(2,'0');return`${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`};
const tmS=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
const plur=(n,a,b,c)=>{const m=n%10,k=n%100;return m===1&&k!==11?a:m>=2&&m<=4&&(k<12||k>14)?b:c};









const grp=(arr,key,last)=>{const m=new Map();for(const x of arr){const k=x[key]||last;if(!m.has(k))m.set(k,[]);m.get(k).push(x)}return[...m].sort((a,b)=>(a[0]===last)-(b[0]===last))};
const lo=(...a)=>esc(a.filter(Boolean).join(' ').toLowerCase());


// «Стройка навыков»: 12 сфер × 5 слоёв, маршрут сводной задачи, сырьё, ещё не разобранное на механики





document.querySelectorAll('.chipf').forEach(b=>b.onclick=()=>{wf=b.dataset.f;document.querySelectorAll('.chipf').forEach(x=>x.classList.toggle('on',x===b));filterWiki()});
function fillQ(t){const q=$('#q');q.value=t;grow();q.focus();q.setSelectionRange(t.length,t.length);$('#hint').textContent='Допиши, что нужно, и отправь.'}

try{const v=localStorage.getItem('dzh-view');if(v==='proiz'||v==='obuch'||v==='wiki'||v==='ist'||v==='ostr'||v==='zdor')setView(v)}catch{}

/* отзывы разработчикам: только в клиентской сборке */
const VID={zapusk:'запуск',etap:'этап знакомства',navyk:'новый навык',oshibka:'ошибка',trudnost:'трудность',soglasie:'согласие'};
const vremya=t=>new Date(t).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
async function loadOtz(open){
 let o;try{o=await (await fetch('/api/otzyvy')).json()}catch{return}
 if(!o.vkl)return;$('#bOtz').hidden=false;renderOtz();
 if(open)$('#otz').classList.add('open');
}
const OTZ_EXT={'.txt':2*1024*1024,'.md':2*1024*1024,'.png':10*1024*1024,'.jpg':10*1024*1024,'.jpeg':10*1024*1024,'.webp':10*1024*1024,'.gif':10*1024*1024,'.mp4':25*1024*1024,'.webm':25*1024*1024,'.mov':25*1024*1024};
let otzFiles=[];
const otzExt=n=>((/\.[^.]+$/.exec(String(n||''))||[''])[0]).toLowerCase();
const otzFmtSize=b=>b>=1048576?(b/1048576).toFixed(1)+' МБ':Math.max(1,Math.round(b/1024))+' КБ';
function renderOtzFiles(){
 const box=$('#otzFilesList');if(!box)return;
 box.innerHTML=otzFiles.map((f,i)=>`<div class="otz-file-chip"><span title="${esc(f.name)}">${esc(f.name)}</span><small>${esc(otzFmtSize(f.size))}</small><button type="button" class="otz-file-rm" data-otz-rm="${i}" aria-label="Удалить вложение">×</button></div>`).join('');
}
function renderOtz(){
 otzFiles=[];
 $('#otzB').innerHTML='<section class="otz-card"><h4>Написать разработчикам</h4>'
  +'<input type="hidden" id="otzKind" value="idea">'
  +'<div class="otz-kinds" role="radiogroup" aria-label="Тип сообщения">'
  +'<button type="button" class="otz-kind-btn on" data-otz-kind="idea">Пожелание</button>'
  +'<button type="button" class="otz-kind-btn" data-otz-kind="bug">Ошибка</button>'
  +'<button type="button" class="otz-kind-btn" data-otz-kind="improvement">Идея / доработка</button>'
  +'</div>'
  +'<textarea id="otzText" maxlength="7000" placeholder="Опиши идею, проблему или что ты доработал…"></textarea>'
  +'<input type="file" id="otzFileInput" hidden multiple accept=".txt,.md,image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime">'
  +'<div class="otz-attach-row"><button type="button" class="otz-btn sm" id="otzAttachBtn">📎 Прикрепить файл</button><span class="otz-limits">.txt / .md до 2 МБ · фото до 10 МБ · видео до 25 МБ (до 3 файлов, всего 30 МБ)</span></div>'
  +'<div class="otz-files" id="otzFilesList"></div>'
  +'<p class="otz-note">Уйдут только этот текст и выбранные файлы. Ответ придёт в переписку.</p>'
  +'<button type="button" class="otz-btn solid" id="otzManualSend">Отправить сообщение</button>'
  +'<p class="otz-note" id="otzManualStatus" role="status"></p></section>';
 const input=$('#otzText'),fileIn=$('#otzFileInput'),status=$('#otzManualStatus');
 try{input.value=localStorage.getItem('ally-feedback-draft')||''}catch{}
 input.oninput=()=>{try{localStorage.setItem('ally-feedback-draft',input.value)}catch{}};
 $('#otzAttachBtn').onclick=()=>fileIn.click();
 fileIn.onchange=()=>{
  let err='';
  for(const file of [...(fileIn.files||[])]){
   if(otzFiles.length>=3){err='Можно прикрепить не более 3 файлов.';break}
   const limit=OTZ_EXT[otzExt(file.name)];
   if(!limit){err=`Формат «${file.name}» не поддержан (.txt, .md, фото, видео).`;continue}
   if(file.size<=0){err=`Файл «${file.name}» пустой.`;continue}
   if(file.size>limit){err=`Файл «${file.name}» превышает лимит ${Math.round(limit/1048576)} МБ.`;continue}
   const total=otzFiles.reduce((a,x)=>a+x.size,0)+file.size;
   if(total>30*1024*1024){err='Суммарный размер вложений больше 30 МБ.';continue}
   otzFiles.push(file);
  }
  fileIn.value='';renderOtzFiles();if(err)status.textContent=err;
 };
 $('#otzManualSend').onclick=async()=>{
  const button=$('#otzManualSend'),text=input.value.trim();if(!text||button.disabled)return;
  button.disabled=true;status.textContent=otzFiles.length?'Загружаю вложения…':'Отправляю…';
  try{
   const uploaded=[];
   for(const f of otzFiles){
    const upRes=await fetch('/otzyvy/upload',{method:'POST',headers:{'x-dzhinni':'1','x-name':encodeURIComponent(f.name),'content-type':'application/octet-stream'},body:f});
    const upJson=await upRes.json().catch(()=>({}));
    if(!upRes.ok||!upJson.ok)throw Error(upJson.error||'Не удалось загрузить файл '+f.name);
    uploaded.push({id:upJson.id,name:upJson.name});
   }
   status.textContent='Отправляю…';
   const r=await post('/otzyvy/report',{kind:$('#otzKind').value,text,files:uploaded});if(!r.ok)throw Error(r.error||'Исход отправки неизвестен');
   status.textContent='Сообщение отправлено ✓ Ответ придёт в переписку.';
   if(input.value.trim()===text){input.value='';try{localStorage.removeItem('ally-feedback-draft')}catch{}}
   otzFiles=[];renderOtzFiles();button.disabled=false;
  }
  catch(error){status.textContent=error.message+' Текст сохранён; перед повтором проверь переписку.';button.disabled=false}
 };
}
$('#otzB').addEventListener('click',e=>{
 const rmBtn=e.target.closest('[data-otz-rm]');
 if(rmBtn){otzFiles.splice(Number(rmBtn.dataset.otzRm),1);renderOtzFiles();return}
 const kindBtn=e.target.closest('[data-otz-kind]');
 if(!kindBtn)return;
 const hidden=$('#otzKind');if(hidden)hidden.value=kindBtn.dataset.otzKind;
 $('#otzB').querySelectorAll('[data-otz-kind]').forEach(btn=>btn.classList.toggle('on',btn===kindBtn));
});
$('#bOtz').onclick=()=>loadOtz(true);$('#bOtzX').onclick=()=>$('#otz').classList.remove('open');
loadOtz(false);

/* окно закрыли — мост закрывается сам через 9 минут, если окно не открыть снова (okno-zhizn.mjs).
 Окно говорит «жива» раз в 20 с и «закрыта» при выгрузке; перезагрузка страницы тут же отменяет отсчёт. */
const oknoZhiva=()=>fetch('/api/okno/zhiva',{method:'POST',headers:{'x-dzhinni':'1'}}).catch(()=>{});
oknoZhiva();setInterval(oknoZhiva,20000);
// по pagehide убрано — 01:58 страница так «закрыла» живое окно и мост ушёл на ночь.
// Закрытие окна теперь сообщает сама программа (app/main.js, pulsMosta), она же шлёт «жива» без замедления в фоне.


