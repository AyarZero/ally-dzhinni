const $=s=>document.querySelector(s);
const VIEW_LABELS={map:'Дом',team:'Нейрокоманда',ist:'История работы',spend:'Расход токенов'};
let currentView='map';
function updateComposerContextUI(){const el=$('#composerCtx');if(el)el.textContent=''}
window.getComposerViewContext=()=>currentView==='map'?null:{view:currentView,viewLabel:VIEW_LABELS[currentView]||currentView};



const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let phase='idle',golosPlaying=false;const PH={idle:['готова','#4cd99b'],think:['думает','#e5b55c'],work:['работает','#e5b55c'],compact:['Сжимаю контекст текущей сессии','#7ec8e3'],speak:['говорит','#7ec8e3'],ask:['ждёт да','#f5b841'],stalled:['зависание','#ff8c38'],stop:['стоп','#ff5a6e']};
let themeAccentRgb='0,229,255';
function syncThemeColors(){const css=getComputedStyle(document.documentElement),accent=css.getPropertyValue('--accent').trim(),green=css.getPropertyValue('--green').trim(),amber=css.getPropertyValue('--amber').trim();if(!/^#[0-9a-f]{6}$/i.test(accent))return;themeAccentRgb=css.getPropertyValue('--accent-rgb').trim()||themeAccentRgb;PH.idle[1]=/^#[0-9a-f]{6}$/i.test(green)?green:(document.documentElement.dataset.theme==='light'?'#2a8f63':'#4cd99b');PH.speak[1]=accent;PH.work[1]=/^#[0-9a-f]{6}$/i.test(amber)?amber:PH.work[1];PH.think[1]=PH.work[1];PH.ask[1]=document.documentElement.dataset.theme==='light'?'#b57410':'#f5b841';PH.stalled[1]='#ff8c38';PH.stop[1]='#ff5a6e';window.coreIndicator?.notify?.()}
document.addEventListener('dzhinni-theme-change',syncThemeColors);syncThemeColors();
const live={processes:{},asks:{},panels:{}};
let providerState={provider:'claude'};
let lastDraft='',lastQueuedSig='';function renderProvider(p){if(!p)return;providerState=p;window.renderEngine(p);window.syncComposerQueue?.(p,chat);renderZamer();renderSpendPage();faza();window.coreIndicator?.notify?.();const qSig=((p.queuedItems||[]).map(x=>x.id).join(',')+'|'+(p.hiddenChatIds||[]).join(','));const d=p.busy&&p.task?.draft?.text||'';if(d!==lastDraft||qSig!==lastQueuedSig){lastDraft=d;lastQueuedSig=qSig;try{renderChat()}catch{}}}
function renderSpendPage(){
 const page=$('#vSpend');
 if(!page||page.hidden)return;
 const spend=providerState.tokenSpend;
 $('#spendEmpty').hidden=Boolean(spend);
 $('#spendSummary').hidden=!spend;
 if(!spend)return;
 const format=value=>Number.isFinite(value)?value.toLocaleString('ru-RU'):'—';
 const total=row=>[row?.input,row?.output,row?.cached].some(Number.isFinite)
  ?`Вход ${format(row.input)} · выход ${format(row.output)} · из кэша ${format(row.cached)}`:'Замера пока нет';
 const background=row=>row?.calls
  ?`Вызовов: ${format(row.calls)} · ${total(row)}${row.measured<row.calls?' · данные частичные':''}`
  :'Запусков в журнале сегодня нет';
 const service=spend.lastTurn?.serviceChars;
 $('#spendLastTurn').textContent=total(spend.lastTurn);
 $('#spendService').textContent=Number.isFinite(service)?`≈ ${format(Math.ceil(service/3.5))} токенов · оценка`:'Замера пока нет';
 const before=spend.lastTurn?.serviceBeforeChars;
 if(Number.isFinite(before)&&Number.isFinite(service)&&before>service)$('#spendService').textContent+=` · ${format(before)} → ${format(service)} знаков`;
 $('#spendChronicle').textContent=background(spend.chronicle);
 $('#spendHelpers').textContent=background(spend.helpers);
}
async function codexAction(action){try{renderProvider(await post('/codex/'+action,{}))}catch{$('#codexError').hidden=false;$('#codexError').textContent='Не удалось проверить исполнителя.'}}
$('#codexLogin').onclick=()=>codexAction('login');$('#codexDevice').onclick=()=>codexAction('login-device');$('#codexCheck').onclick=()=>codexAction('status');$('#codexRetry').onclick=()=>codexAction('retry');
function setPhase(p,label){phase=p;$('#phase').textContent=label||PH[p][0];window.coreIndicator?.notify?.()}
// Skip unchanged HTML to preserve panel animations.
const setHTML=(el,h)=>{if(el._h===h)return false;el._h=h;el.innerHTML=h;return true};
// Derive the indicator phase from current executor state.
let sentAt=0;
function limitKonchilsya(){if(providerState.provider==='direct'){const row=(providerState.availability||[]).find(row=>row.executor===providerState.executor);return row?.observation?.quota?.state==='exhausted'?'Лимиты выбранной нейросети исчерпаны':''}const now=Date.now();for(const[l,o]of[['лимит 5 часов',zamer?.pyat],['недельный лимит',zamer?.nedelya]])
 if(o&&o.procent>=100&&o.sbros>now)return `${l} кончился, до ${new Date(o.sbros).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})}`;return ''}
function faza(){window.updateChatActivity?.();
 const compaction=providerState.contextCompaction;
 if(providerState.provider==='direct'&&compaction?.state==='running'){
  return setPhase('compact',providerState.waiting);
 }
 if(golosPlaying)return setPhase('speak');if(Object.keys(live.asks).length)return setPhase('ask');
 const h=hodL.at(-1),posle=h?h.at:0,lim=limitKonchilsya(),zhdyot=Date.now()-sentAt;
 // Expose the executor wait reason in the header.
 const zh=providerState?.provider==='direct'&&!busy()?String(providerState.waiting||''):'';
 if(h&&h.oshibka&&posle>=sentAt-1000&&(Date.now()-posle<30*60e3||lim))return setPhase('stop',h.oshibka);
 if(busy()||Object.values(live.processes).some(p=>p.progress<100&&!p.stoit)){
  const connected=document.getElementById('dLink')?.classList.contains('on');
  const startedMs=Date.parse(providerState?.task?.started_at)||0;
  const lastEvAt=(h&&!h.konec?h.at:0)||startedMs;
  const silentMs=busy()&&lastEvAt?Math.max(0,Date.now()-lastEvAt):0;
  if(busy()&&connected&&providerState?.task?.stalled)return setPhase('stalled','возможен затык');
  return setPhase('work',providerState?.provider==='direct'&&providerState.readOnly?'отвечает без записи':undefined);
 }
 if(zh)return setPhase('stop',zh.length>70?zh.slice(0,69)+'…':zh);
 if(sentAt>posle){if(lim)return setPhase('stop',lim);return zhdyot<180e3?setPhase('think'):setPhase('stop','молчит — сессия не отвечает')}
 setPhase('idle')}
async function post(path,data){const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json','x-dzhinni':'1'},body:JSON.stringify(data)});return r.json()}

/* отрисовка */
// «осталось ~N мин»: сколько ушло на сделанное, столько же в пропорции на остаток
const ostalos=p=>{if(!p.start||p.progress<=0||p.progress>=100||p.stoit)return'';const ms=(p.at-p.start)*(100-p.progress)/p.progress,m=Math.max(1,Math.round(ms/60000));
 return' · осталось ~'+(m<60?m+' мин':Math.floor(m/60)+' ч'+(m%60?' '+m%60+' мин':''))};
// готовое висит 10 минут и уходит
const svezhee=p=>p.progress<100||Date.now()-(p.at||0)<6e5;setInterval(()=>{if(oknoMotion.active())renderProcs()},60000);
// Hide completed entries by ID until they resume work.
const skryto=(()=>{try{return JSON.parse(localStorage.getItem('dzh-skryto')||'{}')}catch(e){return{}}})();
const neSkryto=p=>!(skryto[p.id]&&(p.progress>=100||p.stoit));
$('#procs')?.addEventListener('click',e=>{const b=e.target.closest('[data-skryt]');if(!b)return;const p=live.processes[b.dataset.skryt];if(!p)return;
 skryto[p.id]=Date.now();try{localStorage.setItem('dzh-skryto',JSON.stringify(skryto))}catch(e){}renderProcs()});
function renderProcs(){if(!$('#procs')){faza();return}const a=Object.values(live.processes).filter(svezhee).filter(neSkryto).sort((x,y)=>y.at-x.at).slice(0,6);$('#nProc').textContent=a.filter(p=>p.progress<100&&!p.stoit).length||'';
 setHTML($('#procs'),a.length?a.map(p=>`<div class="row"><div class="grow">${esc(p.name)}<div class="sub">${p.progress>=100?'готово':p.ag?(p.stoit?'⛔ молчит 15 мин':'работает'):p.stoit?'⛔ остановлено на '+Math.round(p.progress)+'%':Math.round(p.progress)+'%'+ostalos(p)}${p.note?' · '+esc(p.note):''}</div><div class="prog"><i style="width:${p.progress}%"></i></div></div>${p.progress>=100||p.stoit?`<button class="lnk" data-skryt="${esc(p.id)}" title="Убрать надпись" style="font-size:18px;padding:0 6px;align-self:center">✓</button>`:''}</div>`).join(''):hodL.length?'':'<div class="empty">Пока тихо. Здесь будет видно каждое моё действие.</div>');
 faza()}
/* лента хода: каждое действие сессии приходит от мода само */
let hodL=[];const tm=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
const tmRel=(at,start)=>{const d=Math.max(0,Math.floor(((Number(at)||0)-(Number(start)||0))/1000)),h=Math.floor(d/3600),m=Math.floor((d%3600)/60),s=d%60;return h>0?h+':'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0'):String(m).padStart(2,'0')+':'+String(s).padStart(2,'0')};
const busy=()=>{if(providerState.provider!=='claude'&&typeof providerState.busy==='boolean')return providerState.busy;const h=hodL.at(-1);return !!h&&!h.konec&&Date.now()-h.at<120000};
function renderHod(){if(!$('#hod')){faza();return}const a=hodL.slice(-7).reverse();
 let startAt=Date.parse(providerState?.task?.started_at);
 if(!Number.isFinite(startAt)){let prev=-1;for(let j=hodL.length-2;j>=0;j--){if(hodL[j]?.konec){prev=j;break}}const first=hodL.slice(prev+1).find(x=>!x.konec&&x.at);startAt=first?first.at:(a.at(-1)?.at||Date.now())}
 setHTML($('#hod'),a.map((h,i)=>h.konec?`<div class="hl done"><b title="${tm(h.at)}">${tmRel(h.at,startAt)}</b><span>${h.oshibka?'⛔ '+esc(h.oshibka):'✓ ответила, жду тебя'}</span></div>`:`<div class="hl${!i?' now':''}"><b title="${tm(h.at)}">${tmRel(h.at,startAt)}</b><span>${esc(h.text)}</span></div>`).join(''));
 if(!Object.keys(live.processes).length)setHTML($('#procs'),'');
 $('#nProc').textContent=a[0]&&!a[0].konec&&busy()?'работает':(Object.values(live.processes).filter(p=>p.progress<100&&!p.stoit).length||'');
 faza()}
setInterval(()=>{if(!oknoMotion.active())return;if(hodL.length&&!busy())renderHod();else faza()},15000);
// «Ждёт тебя»: сверху разрешения (ДА/НЕТ), ниже вопросы, ответа на которые я жду
function renderChoiceQuestions(questions){
 const host=$('#choiceQuestions');if(!host)return;
 const active=questions.filter(q=>!q.otvechen&&Array.isArray(q.options)&&q.options.length);
 host.hidden=!active.length;
 if(!setHTML(host,active.map(q=>`<div class="choice-question" data-choice-id="${esc(q.id)}"><strong>Нужен твой ответ</strong><div>${esc(q.text)}</div><div class="choice-options">${q.options.map((label,index)=>`<button type="button" data-option="${index}">${esc(label)}</button>`).join('')}</div><button type="button" class="choice-skip" data-skip>Пропустить</button><div role="status"></div></div>`).join('')))return;
 for(const card of host.children){
  const buttons=[...card.querySelectorAll('button')],status=card.querySelector('[role=status]');
  for(const button of buttons)button.onclick=async()=>{
   const id=card.dataset.choiceId,skip=button.hasAttribute('data-skip');
   buttons.forEach(item=>item.disabled=true);status.textContent=skip?'Закрываю вопрос…':'Отправляю ответ…';
   try{
    const result=await post('/say',skip?{questionDismiss:{id}}:{questionAnswer:{id,option:Number(button.dataset.option)}});
    if(!result.ok)throw new Error(result.error||'Не удалось отправить ответ');
    if(skip)live.voprosy=(live.voprosy||[]).filter(q=>q.id!==id);
    else {
     const question=(live.voprosy||[]).find(q=>q.id===id);
     if(question)question.otvechen=Date.now();
    }
    renderChoiceQuestions(live.voprosy||[]);
   }catch(error){status.textContent=error.message||'Нет связи. Можно повторить.';buttons.forEach(item=>item.disabled=false)}
  };
 }
}
function renderAsks(){const a=Object.values(live.asks),v=live.voprosy||[];$('#nAsk').textContent=(a.length+v.filter(q=>!q.otvechen).length)||'';
 renderChoiceQuestions(v);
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
const mFiles=chatAttachmentGallery;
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
function* linkTokens(source){
 // Index delimiters once so failed Markdown candidates never rescan a shared suffix.
 const delimiters=new Int32Array(source.length),parens=new Int32Array(source.length),stack=[];
 let bracket=-1,tick=-1;
 for(let i=source.length-1;i>=0;i--){
  const ch=source[i];
  if(ch==='\n'){bracket=-1;tick=-1}
  if(ch==='[')delimiters[i]=bracket;
  if(ch===']')bracket=i;
  if(ch==='`'){delimiters[i]=tick;tick=i}
  if(/[\s<>]/.test(ch))stack.length=0;
  else if(ch===')')stack.push(i);
  else if(ch==='('&&stack.length)parens[i]=stack.pop();
 }
 const schemeAt=i=>/^https?:\/\//i.exec(source.slice(i,i+8))?.[0].length||0;
 for(let i=0;i<source.length;){
  let end=delimiters[i];
  if(source[i]==='`'&&end>i+1){yield {index:i,end:end+1,code:source.slice(i+1,end)};i=end+1;continue}
  if(source[i]==='['&&end>i+1&&source[end+1]==='('){
   const start=end+2,scheme=schemeAt(start),close=parens[end+1];
   if(scheme&&close>start+scheme){
    yield {index:i,end:close+1,label:source.slice(i+1,end),url:source.slice(start,close)};i=close+1;continue;
   }
  }
  const scheme=schemeAt(i);
  if(scheme){
   end=i+scheme;
   while(end<source.length&&!/[\s<>`"]/.test(source[end]))end++;
   if(end>i+scheme){yield {index:i,end,url:source.slice(i,end)};i=end;continue}
  }
  i++;
 }
}
function sPutyami(t){
 const source=String(t);
 let html='',offset=0;
 for(const m of linkTokens(source)){
  html+=lokalnyePuti(source.slice(offset,m.index));offset=m.end;
  if(m.code!=null){html+=`<code>${esc(m.code)}</code>`;continue}
  let url=m.url,suffix='';
  if(m.label==null){
   const original=url;if(source.slice(Math.max(0,m.index-2),m.index)==='**'&&url.endsWith('**'))url=url.slice(0,-2);
   url=url.replace(/[.,;:!?…»'”]+$/g,'');
   const diff={')':0,']':0,'}':0},closes={'(':')','[':']','{':'}'};
   for(const ch of url){if(ch in closes)diff[closes[ch]]--;else if(ch in diff)diff[ch]++}
   let end=url.length;
   while(end&&diff[url[end-1]]>0){diff[url[end-1]]--;end--}
   url=url.slice(0,end);
   suffix=original.slice(url.length);
  }
  let valid=false;try{const parsed=new URL(url);valid=['http:','https:'].includes(parsed.protocol)&&!!parsed.hostname}catch{}
  html+=valid?`<a class="web-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(m.label||url)}</a>${esc(suffix)}`:esc(source.slice(m.index,m.end));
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
document.addEventListener('click',e=>{const i=e.target.closest('img[data-uvel]');if(!i)return;const path=i.dataset.uvel;
 showChatImage(path,i.src,urlF(path,1),path.split(/[\\/]/).pop())});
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
// карта стоит НАД полем ввода: поле остаётся во всю ширину
new ResizeObserver(()=>document.body.style.setProperty('--fh',$('footer').offsetHeight+'px')).observe($('footer'));
new ResizeObserver(()=>document.body.style.setProperty('--hh',$('header').offsetHeight+'px')).observe($('header'));
document.addEventListener('click',e=>{const menu=$('#codexMenu');if(menu.open&&!menu.contains(e.target))menu.open=false});
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('#codexMenu').open=false});

// своё окно (pywebview) глушит клавиши браузера — F5 и Ctrl+R делаем сами
document.addEventListener('keydown',e=>{if(e.key==='F5'||(e.ctrlKey&&(e.key==='r'||e.key==='к'))){e.preventDefault();location.reload()}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){toggleHist(false);$('#otz')?.classList.remove('open');$('#quickNotes')?.classList.remove('open');if($('footer').classList.contains('big'))bigMode(false)}});

// железо — своим блоком «Ноутбук»: градусы и нагрузка процессора и видеокарты, раз в 10 с
const gradC=(c,zh,kr)=>c==null?'#4da3ff':c<zh?'#5affc8':c<kr?'#ffb547':'#ff5a7a';
async function loadZhelezo(){let z;try{z=await (await fetch('/api/zhelezo')).json()}catch{return}const rows=[];
 rows.push({l:'Процессор',p:z.cpu.nagruzka??null,c:gradC(z.cpu.c,80,90),sub:z.cpu.c!=null?`${Math.round(z.cpu.c)}° · опасно с 90°`:'Датчик температуры недоступен'});
 if(z.ram){const g=b=>(b/2**30).toFixed(1);rows.push({l:'Оперативная память',p:z.ram.pc,c:z.ram.pc<75?'#5affc8':z.ram.pc<90?'#ffb547':'#ff5a7a',sub:`занято ${g(z.ram.zanyato)} из ${g(z.ram.vsego)} ГБ · свободно ${g(z.ram.vsego-z.ram.zanyato)} ГБ`})}
 if(z.gpu){
  const g=z.gpu,parts=[];
  if(Number.isFinite(g.pamyatMb)){
   const used=(g.pamyatMb/1024).toFixed(1);
   const total=g.pamyatVsego>0?` из ${(g.pamyatVsego/1024).toFixed(0)}`:'';
   parts.push(`Видеопамять занята: ${used}${total} ГБ`);
  }
  if(g.spit)parts.push('спит');else if(Number.isFinite(g.c))parts.push(`${Math.round(g.c)} °C`);
  rows.push({l:'Загрузка видеокарты',p:Number.isFinite(g.nagruzka)?g.nagruzka:null,c:gradC(g.c,75,85),sub:parts.join(' · ')||g.name||'Нет показаний'});
 }
 }
loadZhelezo();setInterval(()=>{if(oknoMotion.active())loadZhelezo()},10000);




 // не отправлять за человека






/* слух: окно само пишет микрофон (16 кГц), мост расшифровывает на этом компьютере (GigaAM); без модели — распознавание браузера */




// набранное руками во время диктовки не затирать — поле изменилось не нами → оно и есть новая основа



 // модель грузится заранее, чтобы первая запись не ждала



/* поле ввода: растёт по тексту, ⤢ — большое */
const composerDraftKey='dzh-composer-draft';
let storedComposerDraft;
try{
 storedComposerDraft=localStorage.getItem(composerDraftKey)||'';
 if(!$('#q').value)$('#q').value=storedComposerDraft;
}catch{}
const grow=()=>{
 const q=$('#q'),text=q.value;
 // Input, dictation and programmatic edits use grow(). Store the text before a reload can interrupt it.
 if(text!==storedComposerDraft){
  try{
   if(text)localStorage.setItem(composerDraftKey,text);
   else localStorage.removeItem(composerDraftKey);
   storedComposerDraft=text;
  }catch{}
 }
 if($('footer').classList.contains('big')){q.style.overflowY='';return;}
 q.style.height='auto';
 const maxH=parseFloat(getComputedStyle(q).maxHeight)||Infinity;
 const h=Math.ceil(q.scrollHeight);
 q.style.height=Math.min(h,maxH)+'px';
 q.style.overflowY=h>maxH+1?'auto':'hidden';
};
grow();
function bigMode(on){$('footer').classList.toggle('big',on);$('#bBig').textContent=on?'⤡':'⤢';$('#q').style.height='';$('#q').style.overflowY='';if(!on)grow();$('#q').focus();
 $('#hint').textContent=on?'Большое поле: Enter — новая строка, Ctrl+Enter — отправить, Esc — свернуть.':''}
$('#bBig').onclick=()=>bigMode(!$('footer').classList.contains('big'));
$('#q').addEventListener('input',grow);
$('#q').addEventListener('keydown',e=>{if(e.key!=='Enter')return;const big=$('footer').classList.contains('big');if(big?(e.ctrlKey||e.metaKey):!(e.shiftKey||e.ctrlKey)){e.preventDefault();$('#f').requestSubmit()}});

let sayT;function say(t){clearInterval(sayT);const el=$('#say');let i=0;faza();sayT=setInterval(()=>{i=oknoMotion.active()?i+2:t.length;el.textContent=t.slice(0,i);if(i>=t.length)clearInterval(sayT)},18)}


// правку вносит мост в задача.md, в Notion её увезёт синк задач




async function loadState(){
 const s=await (await fetch('/api/state')).json();
 // Restore chat before rendering other state so unrelated errors cannot hide history.
 if(s.live?.chat&&s.live.chat.length>=chat.length){chat=s.live.chat.slice(-300);try{renderChat()}catch{}}
 renderProvider(s.provider);
 if(s.workspace||s.provider?.workspace)window.updateWorkspaceUI?.(s.workspace||s.provider?.workspace,!!s.provider?.busy);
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
 es.addEventListener('chat',e=>{const m=JSON.parse(e.data);const idx=m.messageId?chat.findIndex(x=>x?.messageId===m.messageId):-1;if(idx>=0)chat.splice(idx,1);chat.push(m);if(idx>=0)chat.sort((a,b)=>(a?.at||0)-(b?.at||0));chat=chat.slice(-300);if(idx<0&&m.who==='ya'&&!$('#hist').classList.contains('open')&&!chatOnMap())unread++;renderChat()});
 es.addEventListener('zamer',e=>{zamer=JSON.parse(e.data);renderZamer()});
 es.addEventListener('hod',e=>{const h=JSON.parse(e.data);hodL.push(h);hodL=hodL.slice(-250);renderHod()});

}
/* вложения: Ctrl+V скриншота, 📎, перетаскивание; файл сразу уезжает на мост, в сессию уходит путь */
initializeChatComposer();

setInterval(()=>{if(oknoMotion.active())$('#clock').textContent=new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})},1000);
setInterval(()=>{if(oknoMotion.active())loadState().catch(()=>{})},60000);
// Мост мог перезапускаться в момент F5: повторить через 3 с, а не ждать минутного опроса с пустой перепиской.
const pervayaZagruzka=n=>loadState().catch(()=>{$('#hint').textContent='Мост не отвечает.';if(n<20)setTimeout(()=>pervayaZagruzka(n+1),3000)});
pervayaZagruzka(0);connect();



function setView(view) {
  if (![ 'map', 'team', 'ist', 'spend', 'none' ].includes(view) && !String(view).startsWith('p-')) view = 'map'
  if (typeof currentView !== 'undefined') currentView = view
  if (typeof updateComposerContextUI === 'function') updateComposerContextUI()
  const show = (id, on) => { const el = document.getElementById(id); if (el) el.hidden = !on }
  const tab = (id, on) => { document.getElementById(id)?.classList.toggle('on', on) }
  show('vMap', view === 'map')
  tab('tMap', view === 'map')

  show('vTeam', view === 'team')
  tab('tTeam', view === 'team')
  show('vIst', view === 'ist')
  tab('tIst', view === 'ist' || view === 'spend')
  show('vSpend', view === 'spend')
  if (view === 'ist') loadIst(istDen)
  if (view === 'spend') renderSpendPage()
  if (view === 'team') window.loadNeuroTeam?.()

  if (view !== 'map' && edit) setEdit(false)
  try { localStorage.setItem('dzh-view', view) } catch {}
  window.scrollTo(0, 0)
}














$('#legacyDiary')?.addEventListener('toggle',e=>{if(e.target.open)loadDnev()});









// Карточка задачи:
// статус меняется кнопками, свойства — область, проект, срок; картинки, файлы и ссылки видны отдельно; ниже — текст задачи.





$('#tMap').onclick=()=>setView('map');if($('#tTeam'))$('#tTeam').onclick=()=>setView('team');if($('#tIst'))$('#tIst').onclick=()=>setView('ist');$('#bIst').onclick=()=>setView('ist');
$('#iSpend')?.addEventListener('click',()=>{setView('spend');$('#spendTitle').focus()});
$('#spendBack')?.addEventListener('click',()=>{setView('ist');$('#iSpend').focus()});

/* история работы: переписка, действия и ★-решения летописца по дням */
let istDen='';
const dnya=t=>{const d=new Date(t),p=n=>String(n).padStart(2,'0');return`${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`};
const tmS=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
const plur=(n,a,b,c)=>{const m=n%10,k=n%100;return m===1&&k!==11?a:m>=2&&m<=4&&(k<12||k>14)?b:c};



function fillQ(t){const q=$('#q');q.value=t;grow();q.focus();q.setSelectionRange(t.length,t.length);$('#hint').textContent='Допиши, что нужно, и отправь.'}

/* окно закрыли — мост закрывается сам через 9 минут, если окно не открыть снова (okno-zhizn.mjs).
 Окно говорит «жива» раз в 20 с и «закрыта» при выгрузке; перезагрузка страницы тут же отменяет отсчёт. */
const oknoZhiva=()=>fetch('/api/okno/zhiva',{method:'POST',headers:{'x-dzhinni':'1'}}).catch(()=>{});
oknoZhiva();setInterval(oknoZhiva,20000);
// Window lifetime is reported by the desktop host rather than pagehide.
// Закрытие окна теперь сообщает сама программа (app/main.js, pulsMosta), она же шлёт «жива» без замедления в фоне.


