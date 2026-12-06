// Layout and controls for the main message composer and queued message tray.
function arrangeComposer(){
 const form=document.getElementById('f'),engine=document.getElementById('bEngine');
 if(!form||!engine||document.getElementById('composerTools'))return;
 const style=document.createElement('style');style.textContent=`
 footer{padding:10px 24px 12px}
 #queuedTray{margin-bottom:8px;padding:8px 10px;border-radius:12px;background:color-mix(in srgb,var(--surface) 94%,transparent);border:1px solid var(--line);font:13px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.38);backdrop-filter:blur(8px)}
 #queuedTray[hidden]{display:none!important}
 .w[data-w="chat"]>.panel{position:relative}
 .w[data-w="chat"]>.panel>#queuedTray{position:absolute;left:calc(var(--chat-left,264px) + 28px);right:12px;bottom:10px;z-index:6;margin:0}
 .chat-column>#queuedTray{flex:none;min-width:0;margin:0 12px 6px}
 @media(max-width:820px){.w[data-w="chat"]>.panel>#queuedTray{left:12px}}
 .qt-list{max-height:min(138px,20dvh);overflow-y:auto;padding-right:2px}
 .qt-head{display:flex;align-items:center;gap:8px;font-size:11.5px;color:var(--dim);margin-bottom:6px}
 .qt-head b{color:var(--ink);font-weight:600}
 .qt-count{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:rgba(var(--accent-rgb),.18);color:var(--accent);font:600 11px/1 'JetBrains Mono',monospace}
 .qt-row{display:flex;align-items:flex-start;gap:10px;padding:6px 8px;border-radius:10px;background:var(--surface);border:1px solid color-mix(in srgb,var(--line) 70%,transparent);margin-top:4px}
 .qt-message{flex:1;min-width:0}
 .qt-text{flex:1;min-width:0;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13.5px}
 .qt-actions{display:flex;align-items:center;gap:4px;flex:none}
 .qt-btn{all:unset;cursor:pointer;width:28px;height:28px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;color:var(--dim);font-size:14px;transition:background .15s,color .15s}
 .qt-btn:hover{color:var(--ink);background:rgba(var(--accent-rgb),.14)}
 .qt-btn[data-qact="delete"]:hover{color:#ff5a7a;background:rgba(255,90,122,.14)}
 footer #f{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:16px;background:var(--surface);border:1px solid var(--line);box-shadow:0 6px 24px rgba(0,0,0,.18);position:relative;transition:border-color .18s,box-shadow .18s}
 footer.big #f{align-items:flex-end}
 html:not(.window-unfocused) footer #f:has(#q:focus){border-color:var(--accent);box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 35%,transparent)}
 html.window-unfocused footer #f{border-color:var(--line);box-shadow:0 6px 24px rgba(0,0,0,.18)}
 footer #q{order:2;flex:1 1 auto;min-width:0;width:auto;box-sizing:border-box;font:15px/1.45 system-ui,sans-serif;min-height:24px;padding:6px 4px;max-height:28vh;overflow-y:hidden;scrollbar-width:none}
 footer #q::-webkit-scrollbar{display:none}
 footer.big #q{height:min(55vh,560px);max-height:none;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--faint) transparent}
 footer.big #q::-webkit-scrollbar{width:6px}
 footer.big #q::-webkit-scrollbar-button{display:none}
 footer.big #q::-webkit-scrollbar-thumb{background:var(--faint);border-radius:3px}
 footer #f .fb,footer #composerTools{box-sizing:border-box;font:500 13px/1.2 system-ui,sans-serif;letter-spacing:0;text-transform:none;border-radius:11px;height:36px;min-width:36px;padding:0 12px;box-shadow:none;cursor:pointer;flex:none;transition:background .15s,border-color .15s,color .15s}
 footer #composerTools{position:relative;order:1;width:36px;padding:0;display:inline-flex;align-items:center;justify-content:center;background:var(--surface-raised,rgba(255,255,255,.04));border:1px solid var(--line);color:var(--dim);font-size:21px;font-weight:400}
 footer #composerTools:hover,footer #composerTools[aria-expanded="true"],footer #composerTools.has-bag{color:var(--ink);border-color:color-mix(in srgb,var(--accent) 45%,var(--line));background:color-mix(in srgb,var(--accent) 8%,var(--surface))}
 #composerTools .bag-badge{position:absolute;right:-4px;top:-4px;min-width:16px;height:16px;padding:0 4px;border-radius:999px;background:var(--surface-raised,var(--surface));border:1px solid var(--line);color:var(--ink);font:600 10px/14px 'JetBrains Mono',monospace;text-align:center;box-sizing:border-box}
 #composerTools .bag-badge[hidden]{display:none!important}
 #attBag{position:fixed;z-index:80;display:grid;grid-template-columns:repeat(3,56px);gap:5px;padding:7px;border-radius:14px;background:color-mix(in srgb,var(--surface-raised,var(--surface)) 95%,transparent);border:1px solid var(--line);box-shadow:0 14px 36px rgba(0,0,0,.44);backdrop-filter:blur(10px)}
 #attBag[hidden]{display:none!important}
 .att-slot{position:relative;width:56px;height:56px;box-sizing:border-box;border-radius:10px;border:1px dashed color-mix(in srgb,var(--line) 95%,transparent);background:color-mix(in srgb,var(--ink) 3%,transparent);display:flex;align-items:center;justify-content:center;cursor:pointer;overflow:hidden;color:var(--dim);padding:0;transition:border-color .15s,background .15s}
 .att-slot:hover{border-color:color-mix(in srgb,var(--accent) 55%,var(--line));background:color-mix(in srgb,var(--accent) 7%,var(--surface))}
 .att-slot[data-slot="4"]:not(.filled){border-color:color-mix(in srgb,var(--accent) 42%,var(--line))}
 .att-slot.filled{border-style:solid;border-color:var(--line);background:var(--surface)}
 .att-slot img{width:100%;height:100%;object-fit:cover;display:block}
 .att-slot-plus{font:400 18px/1 system-ui,sans-serif;color:var(--dim)}
 .att-slot-num{position:absolute;left:4px;bottom:3px;font:600 9.5px/1 'JetBrains Mono',monospace;color:color-mix(in srgb,var(--dim) 85%,transparent);pointer-events:none}
 .att-slot.filled .att-slot-num{padding:1px 4px;border-radius:4px;background:rgba(15,18,24,.72);color:#e4e6eb}
 .att-slot-ic{padding:0 4px;font:600 10px/1.2 system-ui,sans-serif;text-transform:uppercase;color:var(--ink);text-align:center;word-break:break-all}
 .att-slot-rm{position:absolute;right:3px;top:3px;width:18px;height:18px;border:0;padding:0;border-radius:50%;background:rgba(15,18,24,.8);color:#fff;font:500 12px/18px system-ui,sans-serif;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
 .att-slot-rm:hover{background:#d9534f}
 .mf.mf-gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(44px,64px));justify-content:start;width:min(100%,204px);gap:6px;white-space:normal}
 .mf-file{overflow:hidden;box-sizing:border-box;width:100%;aspect-ratio:1;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);padding:0;cursor:pointer;font:500 10px/1.2 system-ui,sans-serif}
 .mf-file:hover,.mf-file:focus-visible{border-color:var(--accent)}
 .mf .mf-file img{width:100%;height:100%;border:0;border-radius:0;object-fit:cover}
 .mf-file b,.mf-file span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin:4px}
 .qt-message .mf.mf-gallery{grid-template-columns:repeat(auto-fit,minmax(36px,44px));width:min(100%,144px)}
 footer #f #bBig{order:3;width:32px;min-width:32px;height:32px;padding:0;display:inline-flex;align-items:center;justify-content:center;background:transparent;border:1px solid transparent;color:var(--dim);font-size:15px}
 footer #f #bBig:hover{color:var(--ink);border-color:var(--line);background:var(--surface-raised,rgba(255,255,255,.04))}
 footer #f #bEngine{order:4;max-width:min(46vw,420px);background:var(--surface-raised,var(--surface));color:var(--ink);font-weight:500;font-size:12.5px;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border:1px solid color-mix(in srgb,var(--net-color,var(--accent)) 28%,var(--line));padding:0 12px}
 footer #f #bEngine:hover{border-color:var(--net-color,var(--accent));background:color-mix(in srgb,var(--net-color,var(--accent)) 10%,var(--surface))}
 footer #f .send{order:6;background:var(--accent);color:var(--on-accent);border:0;font-size:18px;font-weight:600;padding:0;width:36px;display:inline-flex;align-items:center;justify-content:center}
 footer #f .send:hover{filter:brightness(1.08)}
 footer #f #bStopTurn{order:7;background:transparent;color:var(--dim);border:1px solid var(--line);border-radius:6px;padding:0;width:32px;min-width:32px;height:32px;display:inline-flex;align-items:center;justify-content:center}
 footer #f #bStopTurn:hover{background:var(--surface-raised);color:var(--ink)}
 .stop-icon{display:block;width:10px;height:10px;border-radius:1px;background:currentColor}
 footer #f #bStopTurn[hidden]{display:none!important}
 footer #f button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
 #composerActions{position:absolute;bottom:calc(100% + 8px);left:8px;min-width:236px;padding:6px;background:var(--surface-raised,var(--surface));border:1px solid var(--line);border-radius:14px;box-shadow:0 12px 36px rgba(0,0,0,.42);z-index:20}
 #composerActions[hidden]{display:none!important}
 footer #composerActions .fb{display:flex;align-items:center;width:100%;height:40px;color:var(--ink);background:transparent;border:0;text-align:left;justify-content:flex-start;max-width:none;border-radius:9px;padding:0 12px}
 footer #composerActions .fb:hover{background:rgba(var(--accent-rgb),.12)}
 header .st{margin-left:0;justify-content:flex-end;flex-shrink:0}header #tLink{display:inline-block;max-width:180px;overflow:hidden;text-overflow:ellipsis;vertical-align:middle;white-space:nowrap}header #providerName{display:none}
 @media(max-width:720px){footer{padding:8px 12px 10px}footer #f{padding:6px 8px;gap:6px}footer #f #bEngine{font-size:12px;max-width:44vw;padding:0 9px}footer #composerActions{left:6px}}
 `;document.head.append(style);
 const tray=document.createElement('div');tray.id='queuedTray';tray.hidden=true;tray.setAttribute('aria-live','polite');
 const chatPanel=document.querySelector('.w[data-w="chat"]>.panel');
 const questions=document.getElementById('choiceQuestions');
 if(questions)questions.before(tray);else if(chatPanel)chatPanel.append(tray);else form.before(tray);
 const bag=document.createElement('div');bag.id='attBag';bag.hidden=true;bag.setAttribute('role','dialog');bag.setAttribute('aria-label','Сумка вложений 3 на 3');document.body.append(bag);
 const toggle=document.createElement('button');toggle.type='button';toggle.id='composerTools';toggle.innerHTML='<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg><span class="bag-badge" id="attBagBadge" hidden></span>';toggle.title='Прикрепить файл (сумка 3×3)';toggle.setAttribute('aria-label',toggle.title);toggle.setAttribute('aria-expanded','false');
 toggle.onclick=()=>{if(window.toggleAttachmentBag)window.toggleAttachmentBag(toggle);else document.getElementById('fileIn')?.click()};
 for(const id of ['bFile','bReference','bHist']){const el=document.getElementById(id);if(el)el.hidden=true}
 const send=form.querySelector('.send');
 form.insertBefore(toggle,form.firstChild);

 const attachments=document.getElementById('att');if(attachments)form.prepend(attachments);
 const attachmentStyle=document.createElement('style');attachmentStyle.textContent='footer #f{flex-wrap:wrap}footer #f #att{order:0;flex:0 0 100%;margin:0 0 4px;display:flex;flex-wrap:nowrap;align-items:center;overflow-x:auto;gap:8px}footer #f #att:empty{display:none}#att .at:has(img){position:relative;width:56px;height:56px;padding:0;border-radius:10px;border:1px solid var(--line);overflow:hidden;flex:none;box-shadow:0 2px 8px rgba(0,0,0,.2)}#att .at img{width:56px;height:56px;object-fit:cover;cursor:zoom-in;display:block}#att .at:has(img)>span{display:none}#att .at:has(img)>button{position:absolute;right:3px;top:3px;width:20px;height:20px;background:rgba(15,18,24,.78);color:#fff;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:13px;line-height:1}#attOpenBag{all:unset;box-sizing:border-box;cursor:pointer;flex:none;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:8px;border:1px solid var(--line);background:color-mix(in srgb,var(--ink) 4%,var(--surface));color:var(--dim);font:500 15px/1 system-ui,sans-serif}#attOpenBag:hover{color:var(--ink);border-color:color-mix(in srgb,var(--accent) 45%,var(--line))}.mf img{width:64px;height:64px;border-radius:10px;object-fit:cover;cursor:zoom-in;border:1px solid var(--line)}';document.head.append(attachmentStyle);
 if(send)form.insertBefore(engine,send);
 const stopBtn=document.createElement('button');stopBtn.type='button';stopBtn.id='bStopTurn';stopBtn.className='fb';stopBtn.hidden=true;stopBtn.innerHTML='<span class="stop-icon" aria-hidden="true"></span>';stopBtn.title='Остановить текущий ход';stopBtn.setAttribute('aria-label',stopBtn.title);
 stopBtn.onclick=async()=>{stopBtn.disabled=true;try{const r=await post('/engine/stop',{});if(r&&r.ok===false)throw new Error(r.error||'не удалось остановить')}catch(e){const h=document.getElementById('hint');if(h)h.textContent='Не получилось остановить: '+(e?.message||'ошибка')}finally{stopBtn.disabled=false}};
 form.append(stopBtn);
 const windowFocus=()=>document.documentElement.classList.toggle('window-unfocused',!document.hasFocus());
 window.addEventListener('focus',windowFocus);window.addEventListener('blur',windowFocus);windowFocus();
 if(send){send.textContent='↑';send.title='Отправить сообщение';send.setAttribute('aria-label',send.title)}
 tray.addEventListener('click',async event=>{
  const btn=event.target.closest('button[data-qact]');if(!btn)return;
  const act=btn.dataset.qact,messageId=btn.dataset.id,text=btn.dataset.text||'';
  btn.disabled=true;
  try{
   if(act==='expedite'){
    const r=await post('/messages/expedite',{messageId,interrupt:true});
    if(r&&r.ok===false)throw new Error(r.error||'не удалось отправить вне очереди');
   }
   else if(act==='delete'){
    const r=await post('/messages/cancel',{messageId});
    if(r&&r.ok===false)throw new Error(r.error||'не удалось удалить из очереди');
   }
   else if(act==='edit'){
    const r=await post('/messages/cancel',{messageId});
    if(r?.ok!==false){const q=document.getElementById('q');if(q){q.value=q.value?q.value+'\n'+text:text;q.dispatchEvent(new Event('input'));q.focus()}}
   }
  }catch(e){const h=document.getElementById('hint');if(h)h.textContent=e?.message||'Действие с очередью не выполнено'}finally{btn.disabled=false}
 });
 let queueMarkup='';
 // The tray is an overlay at the panel bottom: reserve the same height inside the scrollable log,
 // otherwise it covers the last messages.
 const fitLog=()=>{
  if(questions)return;
  const log=document.getElementById('clog');if(!log)return;
  const atBottom=log.scrollHeight-log.scrollTop-log.clientHeight<80;
  log.style.paddingBottom=tray.hidden?'':(tray.offsetHeight+24)+'px';
  if(atBottom)log.scrollTop=log.scrollHeight;
 };
 window.addEventListener('resize',fitLog);
 window.syncComposerQueue=(state,history=[])=>{
  const stop=document.getElementById('bStopTurn');if(stop)stop.hidden=!state?.busy;
  const items=Array.isArray(state?.queuedItems)?state.queuedItems:[];
  if(!items.length){tray.hidden=true;if(queueMarkup){tray.innerHTML='';queueMarkup=''}fitLog();return}
  tray.hidden=false;
  const limits=state?.queueWaitReason==='limits';
  const detail=limits?'Лимит исчерпан. Очередь продолжится после сброса.':state?.busy?'Отправится после завершения текущего ответа':'Ожидает доступного исполнителя';
  const uploads=new Map(history.filter(message=>message.who==='ty'&&message.messageId).map(message=>[message.messageId,message.files]));
  const markup=`<div class="qt-head"><b>В очереди</b><span class="qt-count">${items.length}</span><span>${detail}</span></div><div class="qt-list">`+
   items.map(item=>`<div class="qt-row"><div class="qt-message"><div class="qt-text" title="${esc(item.text)}">${esc(item.text||'(вложение)')}</div>${chatAttachmentGallery(item.files??uploads.get(item.id))}</div><div class="qt-actions"><button type="button" class="qt-btn" data-qact="expedite" data-id="${esc(item.id||item.messageId||'')}" title="Отправить сейчас (в текущей задаче)">→</button><button type="button" class="qt-btn" data-qact="edit" data-id="${esc(item.id||item.messageId||'')}" data-text="${esc(item.text||'')}" title="Изменить сообщение">✎</button><button type="button" class="qt-btn" data-qact="delete" data-id="${esc(item.id||item.messageId||'')}" title="Удалить из очереди">🗑</button></div></div>`).join('')+'</div>';
  if(queueMarkup===markup){fitLog();return}
  const scroll=tray.querySelector('.qt-list')?.scrollTop||0;
  tray.innerHTML=queueMarkup=markup;
  const list=tray.querySelector('.qt-list');if(list)list.scrollTop=scroll;
  fitLog();
 };
}
const attachmentImage=/\.(png|jpe?g|gif|webp|bmp)$/i;
const attachmentTitle=name=>name.replace(/^\d{8}-\d{6}-\d+-/,'');
const attachmentUrl=name=>'/f/'+encodeURIComponent(name);
function showChatImage(title,src,downloadUrl,filename=title){
 const reader=document.getElementById('chtec'),body=document.getElementById('chtecTelo');
 const download=document.getElementById('chtecDownload');
 const image=document.createElement('img');
 image.src=src;image.alt=filename;
 document.getElementById('chtecPut').textContent=title;
 download.href=downloadUrl;download.download=filename;
 body.replaceChildren(image);body.scrollTop=0;reader.hidden=false;
}
function chatAttachmentGallery(files){
 if(!Array.isArray(files)||!files.length)return '';
 return `<div class="mf mf-gallery" aria-label="Вложения">${files.map(name=>{
  const title=attachmentTitle(name),type=title.includes('.')?title.split('.').pop().toUpperCase():'ФАЙЛ';
  const inside=attachmentImage.test(name)?`<img src="${attachmentUrl(name)}" alt="" loading="lazy">`:`<b>${esc(type)}</b><span>${esc(title)}</span>`;
  return `<button class="mf-file" type="button" data-attachment="${esc(name)}" title="${esc(title)}" aria-label="Открыть ${esc(title)}">${inside}</button>`;
 }).join('')}</div>`;
}
document.addEventListener('click',async event=>{
 const name=event.target.closest('[data-attachment]')?.dataset.attachment;
 if(!name)return;
 const reader=document.getElementById('chtec'),body=document.getElementById('chtecTelo');
 const title=attachmentTitle(name),url=attachmentUrl(name);
 if(attachmentImage.test(name)){showChatImage(title,url,url);return}
 reader.hidden=false;document.getElementById('chtecPut').textContent=title;
 body.scrollTop=0;
 if(/\.pdf$/i.test(name)){
  body.innerHTML=`<iframe src="${url}" title="${esc(title)}" style="width:100%;height:72dvh;border:0"></iframe>`;
 }else if(/\.(md|txt|csv|tsv|json|log)$/i.test(name)){
  const loading=document.createElement('p');loading.textContent='Открываю…';body.replaceChildren(loading);
  try{
   const response=await fetch(url);
   if(!response.ok)throw new Error('Файл недоступен');
   if(Number(response.headers.get('content-length'))>2*1024*1024)throw new Error('Файл слишком большой для просмотра');
   const text=await response.text();
   if(!loading.isConnected)return;
   if(/\.md$/i.test(name))body.innerHTML=mdHtml(text);
   else{const pre=document.createElement('pre');pre.style.whiteSpace='pre-wrap';pre.textContent=text;body.replaceChildren(pre)}
  }catch(error){if(loading.isConnected)loading.textContent=error.message}
  if(loading.isConnected)loading.insertAdjacentHTML('afterend',`<a class="lnk" href="${url}" download="${esc(title)}">Скачать файл</a>`);
 }else{
  body.innerHTML=`<p>Для этого формата доступно скачивание.</p><a class="lnk" href="${url}" download="${esc(title)}">Скачать файл</a>`;
 }
});
// Browser entry loaded before okno.js. Called once after the window's shared helpers exist.
function initializeChatComposer(){
const MAX_SLOTS=9;
let slots=new Array(MAX_SLOTS).fill(null),activeSlot=4,sendTail=Promise.resolve(),outgoing=0,locateTail=Promise.resolve();
const attList=()=>slots.filter(Boolean);
function placeFileInSlot(a,preferred){
 if(preferred!=null&&preferred>=0&&preferred<MAX_SLOTS){
  if(slots[preferred]?.thumb)URL.revokeObjectURL(slots[preferred].thumb);
  slots[preferred]=a;return preferred;
 }
 const empty=slots.findIndex(x=>!x);if(empty<0)return -1;
 slots[empty]=a;return empty;
}
function syncBagBadge(){
 const n=attList().length,badge=document.getElementById('attBagBadge'),btn=document.getElementById('composerTools');
 if(badge){badge.hidden=!n;badge.textContent=n?String(n):''}
 if(btn){btn.classList.toggle('has-bag',n>0);btn.setAttribute('aria-expanded',String(!document.getElementById('attBag')?.hidden))}
}
function renderBag(){
 const bag=document.getElementById('attBag');if(!bag)return;
 bag.innerHTML=slots.map((a,i)=>{
  if(a){
   const inner=a.thumb?`<img src="${a.thumb}" alt="${esc(a.orig)}">`:`<span class="att-slot-ic">${a.reference?'↗':esc((a.orig.split('.').pop()||'файл').slice(0,4))}</span>`;
   return `<div class="att-slot filled" role="button" tabindex="0" data-slot="${i}" title="${esc(a.orig)} — нажми, чтобы заменить">${inner}<span class="att-slot-num">${i+1}</span><button type="button" class="att-slot-rm" data-rm-slot="${i}" aria-label="Убрать из ячейки ${i+1}">×</button></div>`;
  }
  return `<div class="att-slot" role="button" tabindex="0" data-slot="${i}" title="Выбрать файл в ячейку ${i+1}"><span class="att-slot-plus">+</span><span class="att-slot-num">${i+1}</span></div>`;
 }).join('');
}
function closeBag(){const bag=document.getElementById('attBag');if(!bag||bag.hidden)return;bag.hidden=true;syncBagBadge()}
function positionBag(anchor){
 const bag=document.getElementById('attBag');if(!bag||!anchor)return;
 const rect=anchor.getBoundingClientRect(),gap=8;
 const width=bag.offsetWidth,height=bag.offsetHeight;
 const client=document.documentElement.dataset.client==='true';
 const left=client?rect.left:rect.left+(rect.width-width)/2;
 const above=rect.top-height-gap;
 const top=client?(above>=gap?above:rect.bottom+gap):rect.top+(rect.height-height)/2;
 bag.style.left=Math.max(gap,Math.min(window.innerWidth-width-gap,Math.round(left)))+'px';
 bag.style.top=Math.max(gap,Math.min(window.innerHeight-height-gap,Math.round(top)))+'px';
}
window.toggleAttachmentBag=(anchor)=>{
 const bag=document.getElementById('attBag');if(!bag)return document.getElementById('fileIn')?.click();
 if(!bag.hidden){closeBag();return}
 renderBag();bag.hidden=false;positionBag(anchor||document.getElementById('composerTools'));syncBagBadge();
};
document.addEventListener('click',e=>{
 const bag=document.getElementById('attBag');if(!bag||bag.hidden||!bag.contains(e.target))return;
 const rm=e.target.closest('[data-rm-slot]');
 if(rm){e.stopPropagation();const idx=+rm.dataset.rmSlot;if(slots[idx]?.thumb)URL.revokeObjectURL(slots[idx].thumb);slots[idx]=null;renderBag();renderAtt();return}
 const cell=e.target.closest('.att-slot');if(!cell)return;
 activeSlot=+cell.dataset.slot;closeBag();$('#fileIn')?.click();
});
document.addEventListener('pointerdown',e=>{
 const bag=document.getElementById('attBag');if(!bag||bag.hidden)return;
 if(bag.contains(e.target)||e.target.closest?.('#composerTools,#attOpenBag'))return;
 closeBag();
});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeBag()});
function renderAtt(){
 const items=slots.map((a,i)=>a?{a,i}:null).filter(Boolean);
 $('#att').innerHTML=items.map(({a,i})=>{
  const directory=a.directory||a.reference?.directory;
  const indicator=a.reference?'↗':directory?'▣':esc((a.orig.split('.').pop()||'файл').slice(0,4));
  const status={locating:'Определяю путь…',up:'загружаю…',ref:'Без загрузки · укажи расположение',err:esc(a.err??'')};
  const label=status[a.state]??(directory?'Папка на компьютере':(a.reference?'На компьютере · ':'')+Math.max(1,Math.round(a.size/1024)).toLocaleString('ru-RU')+' КБ');
  return `<div class="at ${a.state}">${a.thumb?`<img src="${a.thumb}" alt="">`:`<div class="ic">${indicator}</div>`}<span>${esc(a.orig)}<small class="sub">${label}</small>${a.reference?`<small class="sub" title="${esc(a.reference.path)}">${esc(a.reference.path)}</small>`:''}</span>${a.state==='ref'?`<button type="button" data-ref="${i}">Указать ${directory?'папку':'файл'}</button>`:''}<button type="button" data-i="${i}" title="Убрать">×</button></div>`;
 }).join('')+(items.length?'<button type="button" id="attOpenBag" title="Открыть сумку вложений 3×3" aria-label="Открыть сумку вложений 3×3">⊞</button>':'');
 document.querySelectorAll('#att button[data-i]').forEach(b=>b.onclick=()=>{const i=+b.dataset.i,a=slots[i];slots[i]=null;if(a?.thumb)URL.revokeObjectURL(a.thumb);renderAtt();renderBag()});
 document.querySelectorAll('#att button[data-ref]').forEach(b=>b.onclick=()=>{const a=slots[+b.dataset.ref];if(a)openReference(a)});
 document.querySelectorAll('#att img').forEach(img=>{img.alt='Прикреплённое изображение';img.onclick=()=>{const d=$('#chtec');d.hidden=false;$('#chtecPut').textContent='Прикреплённое изображение';const full=document.createElement('img');full.src=img.src;full.style.cssText='max-width:100%;display:block;margin:auto';$('#chtecTelo').replaceChildren(full);};});
 const openBtn=document.getElementById('attOpenBag');if(openBtn)openBtn.onclick=()=>window.toggleAttachmentBag?.(openBtn);
 syncBagBadge();if(!document.getElementById('attBag')?.hidden)renderBag();
}
let referenceTarget=null,referenceBusy=false,referenceEpoch=0;
function openReference(target=null){referenceEpoch++;referenceTarget=target;$('#refPath').value='';$('#refError').textContent='';$('#refBrowse').textContent=target?.directory?'Выбрать папку на компьютере':'Выбрать файл на компьютере';$('#refInfo').textContent=target?.directory?`«${target.orig}». Выбери эту папку на компьютере или вставь её полный путь.`:target?`«${target.orig}» · ${razmerFaila(target.size)}. Выбери этот файл на компьютере или вставь полный путь к нему.`:'Файл или папка останутся на компьютере. Джинни получит путь.';$('#refDialog').showModal();$('#refPath').focus()}
async function attachReference(pick){
 if(referenceBusy)return;referenceBusy=true;const target=referenceTarget,epoch=referenceEpoch;
 $('#refError').textContent=pick?(target?.directory?'Открыла окно выбора папки Windows…':'Открыла окно выбора файла Windows…'):'Проверяю расположение…';
 try{
  const r=await post('/attachments/reference',pick?{pick:true,directory:!!target?.directory}:{path:$('#refPath').value});
  if(!r.ok)throw new Error(r.error||'Не удалось прикрепить файл');if(r.cancelled){$('#refError').textContent='Выбор отменён. Можно вставить путь вручную.';return}
  if(!$('#refDialog').open||epoch!==referenceEpoch)return;
  if(target&&(r.reference.name!==target.orig||Boolean(r.reference.directory)!==Boolean(target.directory)||r.reference.size!==target.size))throw new Error('Расположение не совпадает с перетащенным. Выбери исходный файл или папку.');
  if(target&&!slots.includes(target))return;
  if(!target&&attList().length>=MAX_SLOTS)throw new Error('Можно отправить до 9 вложений за раз');
  const a=target||{};Object.assign(a,{orig:r.reference.name,size:r.reference.size,state:'ok',reference:r.reference});if(!target)placeFileInSlot(a,null);
  renderAtt();$('#refDialog').close();$('#hint').textContent=`Прикрепила ссылку ${r.reference.directory?'на папку':'на файл'}. Отправь сообщение, чтобы передать её Джинни.`;$('#q').focus();
 }catch(error){$('#refError').textContent=error.message||'Файл недоступен'}finally{referenceBusy=false}
}
$('#bReference').onclick=()=>openReference();
$('#refBrowse').onclick=()=>attachReference(true);
$('#refAdd').onclick=()=>attachReference(false);
$('#refClose').onclick=()=>$('#refDialog').close();
$('#refPath').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();attachReference(false)}};
const VLOZHENIE_MAX=50*1024*1024;
function razmerFaila(b){return b>=1024**3?(b/1024**3).toLocaleString('ru-RU',{maximumFractionDigits:1})+' ГБ':Math.round(b/1024**2).toLocaleString('ru-RU')+' МБ'}
async function attachDroppedFile(f,a){
 let reader
 try{
  const locate=async data=>{
   const url=new URL(location.href);url.port=String(Number(url.port)+1);url.pathname='/drop';url.search='';url.hash='';
   return(await fetch(url.href,{method:'POST',headers:{'content-type':'application/json','x-dzhinni':'1'},body:JSON.stringify(data),signal:AbortSignal.timeout(25000)})).json();
  };
  const start=await locate({drop:'begin',name:f.name,size:f.size});if(!start.ok)throw new Error(start.error||'Не удалось определить путь файла');
  reader=f.stream().getReader();await reader.read(); // Keep the source file handle open while the local bridge identifies it.
  const length=Math.min(65536,f.size),samples=new Uint8Array(length*3);let offset=0;
  for(const position of [0,Math.floor((f.size-length)/2),f.size-length]){samples.set(new Uint8Array(await f.slice(position,position+length).arrayBuffer()),offset);offset+=length}
  const digest=await crypto.subtle.digest('SHA-256',samples),sampleHash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  const found=await locate({drop:'finish',dropId:start.dropId,sampleHash});if(!found.ok)throw new Error(found.error||'Не удалось определить путь файла');
  const result=await post('/attachments/reference',{path:found.path});if(!result.ok)throw new Error(result.error||'Не удалось прикрепить файл');
  a.reference=result.reference;a.state='ok';
 }catch(error){a.state='err';a.err=/[а-яё]/i.test(error.message||'')?error.message:'Не удалось определить путь файла. Файл и текст сохранены.';}finally{if(reader)await reader.cancel().catch(()=>{});renderAtt()}
}
function addFiles(list,preferredSlot=null){let targetSlot=preferredSlot;for(const f of list){
 if(targetSlot==null&&attList().length>=MAX_SLOTS){$('#hint').textContent='В одном сообщении до 9 вложений. Остальные файлы приложи следующим сообщением.';break}
 // Server rejects >50 MB anyway; refuse before the browser streams gigabytes into a request that will be dropped.
 if(f.size>VLOZHENIE_MAX){const a={orig:f.name,size:f.size,state:'locating'};if(placeFileInSlot(a,targetSlot)<0){$('#hint').textContent='В одном сообщении до 9 вложений.';break}targetSlot=null;a.p=locateTail=locateTail.then(()=>attachDroppedFile(f,a));$('#hint').textContent=`Прикрепляю «${f.name}» по пути на компьютере…`;continue}
 const orig=f.name&&f.name!=='image.png'?f.name:`скрин-${new Date().toLocaleTimeString('ru-RU').replace(/:/g,'-')}.${(f.type.split('/')[1]||'png').replace('jpeg','jpg')}`;
 const a={orig,size:f.size,state:'up',thumb:/^image\//.test(f.type)?URL.createObjectURL(f):''};
 if(placeFileInSlot(a,targetSlot)<0){if(a.thumb)URL.revokeObjectURL(a.thumb);$('#hint').textContent='В одном сообщении до 9 вложений.';break}
 targetSlot=null;
 a.p=fetch('/upload',{method:'POST',headers:{'x-dzhinni':'1','x-name':encodeURIComponent(orig),'content-type':'application/octet-stream'},body:f})
  .then(r=>r.json()).then(r=>{if(!r.ok)throw new Error(r.error||'не принято');a.name=r.name;a.state='ok'}).catch(e=>{a.state='err';a.err=e.message||'не загрузилось'}).finally(renderAtt);
 }renderAtt();$('#q').focus()}
$('#bFile').onclick=()=>$('#fileIn').click();
$('#fileIn').onchange=e=>{const slot=activeSlot;activeSlot=4;addFiles([...e.target.files],slot);e.target.value=''};
document.addEventListener('paste',e=>{const cd=e.clipboardData;if(!cd||!cd.files.length)return;if(cd.getData('text/plain').trim())return;e.preventDefault();addFiles([...cd.files])});
let dragN=0;
document.addEventListener('dragenter',e=>{if(![...e.dataTransfer.types].includes('Files'))return;dragN++;document.body.classList.add('drag')});
document.addEventListener('dragleave',()=>{if(--dragN<=0){dragN=0;document.body.classList.remove('drag')}});
document.addEventListener('dragover',e=>{if([...e.dataTransfer.types].includes('Files'))e.preventDefault()});
document.addEventListener('drop',e=>{
 dragN=0;document.body.classList.remove('drag');if(!e.dataTransfer.files.length)return;e.preventDefault();
 const items=[...(e.dataTransfer.items||[])].filter(item=>item.kind==='file');
 const files=[...e.dataTransfer.files];
 for(let i=0;i<files.length;i++){
  const file=files[i],entry=items[i]?.webkitGetAsEntry?.();
  if(!entry?.isDirectory){addFiles([file]);continue}
  if(attList().length>=MAX_SLOTS){$('#hint').textContent='В одном сообщении до 9 вложений.';break}
  const a={orig:file.name,size:0,directory:true,state:'ref'};
  if(placeFileInSlot(a,null)<0)break;
  let path;
  try{path=window.allyDroppedPath?.(file)}catch{}
  if(path){
   a.state='locating';
   a.p=post('/attachments/reference',{path}).then(result=>{
    if(!result.ok||!result.reference?.directory)throw new Error(result.error||'Папка недоступна');
    a.reference=result.reference;a.state='ok';
   }).catch(()=>{a.state='ref'}).finally(renderAtt);
  }else $('#hint').textContent='Нажми «Указать папку», чтобы прикрепить ссылку.';
 }
 renderAtt();$('#q').focus();
});

$('#f').onsubmit=e=>{e.preventDefault();if(rec)rec.stop();if(zap){$('#hint').textContent='Сначала договори: нажми 🎙, текст встанет в поле.';return}const original=$('#q').value,t=original.trim(),cur=attList();if(!t&&!cur.length)return;
 if(cur.length>MAX_SLOTS){$('#hint').textContent='Можно отправить до 9 вложений за раз. Убери лишние ячейки — текст сохранён.';return}

 if(cur.some(a=>a.state==='ref')){$('#hint').textContent='Укажи расположение файла или папки. Текст сохранён.';return}

 const viewContext=window.getComposerViewContext?.()||null;
 const clientMessageId=undefined;
 const sentSlots=slots.slice(),sent=cur;slots=new Array(MAX_SLOTS).fill(null);activeSlot=4;closeBag();$('#q').value='';renderAtt();grow();bigMode(false);$('#q').focus({preventScroll:true});outgoing++;
 $('#hint').textContent='В очереди отправки: '+outgoing+'. Можно писать дальше.';
 // Snapshot before awaiting uploads/HTTP: later drafts and attachments belong to the next message.
 sendTail=sendTail.then(async()=>{
  let attempted=false;
  try{
   await Promise.all(sent.map(a=>a.p));
   if(sent.some(a=>a.directory&&a.state==='ref'))throw new Error('Укажи расположение папки');
   if(sent.some(a=>a.state!=='ok'))throw new Error('Вложение не загрузилось — убери его или приложи заново');
   const files=sent.filter(a=>!a.reference).map(a=>a.name),references=sent.filter(a=>a.reference).map(a=>a.reference.id);sentAt=Date.now();faza();$('#say').textContent='';attempted=true;
   window.jinnyChatDeliveryStarted?.();
   const r=await post('/say',{text:t,files,...(references.length?{references}:{}),...(clientMessageId?{clientMessageId}:{}),...(viewContext&&viewContext.view&&viewContext.view!=='map'?{viewContext}:{})});if(!r.ok){attempted=false;throw new Error(r.error||'сервер не принял сообщение')}
   
   sent.forEach(a=>a.thumb&&URL.revokeObjectURL(a.thumb));outgoing--;
   $('#hint').textContent=outgoing?'В очереди отправки: '+outgoing+'. Можно писать дальше.':'Принято. Новые сообщения передаются в текущий ход, если исполнитель это поддерживает; иначе — в очередь.';
  }catch(error){
   window.jinnyChatDeliveryFailed?.();
   const draft=$('#q').value;$('#q').value=original+(original&&draft?'\n\n':'')+draft;
   for(let i=0;i<MAX_SLOTS;i++)if(sentSlots[i])placeFileInSlot(sentSlots[i],slots[i]?null:i);
   outgoing--;
   renderAtt();grow();$('#hint').textContent=(attempted?'Подтверждение не получено — проверь историю перед повтором. ':'Сообщение не отправлено. ')+(error.message||'сервер не отвечает')+'. Текст и вложения сохранены в поле.';sentAt=0;faza();
  }
 });return sendTail;
};
const focusOnOpen=()=>{
 const active=document.activeElement;
 if(active&&active!==document.body&&active!==document.documentElement)return;
 if(document.querySelector('dialog[open],.modal.open,.phone-dialog[open]'))return;
 $('#q').focus({preventScroll:true});
};
if(typeof arrangeComposer==='function')arrangeComposer();
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',focusOnOpen,{once:true});else focusOnOpen();
}
