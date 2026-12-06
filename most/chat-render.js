// Incremental DOM patching preserves the fixed presence bar outside message history.
// Existing message nodes preserve text selection and loaded attachments across updates.
const CHAT_SPLIT_KEY='ally-chat-split-v1',CHAT_SPLIT_DEFAULT=264,CHAT_SPLIT_MIN=148,CHAT_SPLIT_RIGHT_MIN=280,CHAT_SPLIT_MAX_PX=520,CHAT_SPLIT_MAX_RATIO=.58;
function chatSplitClamp(panelWidth,desiredWidth,savedRatio){
 if(!(panelWidth>0))return CHAT_SPLIT_DEFAULT;
 const maxLeft=Math.max(CHAT_SPLIT_MIN,Math.min(Math.round(panelWidth*CHAT_SPLIT_MAX_RATIO),Math.round(panelWidth-CHAT_SPLIT_RIGHT_MIN),CHAT_SPLIT_MAX_PX));
 const target=desiredWidth!=null?desiredWidth:(savedRatio>0&&savedRatio<1?Math.round(panelWidth*savedRatio):CHAT_SPLIT_DEFAULT);
 return Math.round(Math.min(Math.max(target,CHAT_SPLIT_MIN),maxLeft));
}
function attachChatSplit(panel,bar,column){
 if(!panel||!bar||!column||typeof document==='undefined'||typeof panel.querySelector!=='function')return;
 let split=panel.querySelector('.chat-split');
 if(!split){
  split=document.createElement('div');
  split.className='chat-split';split.id='chatSplit';
  split.setAttribute('role','separator');split.setAttribute('aria-orientation','vertical');
  split.setAttribute('aria-label','Изменить соотношение левой и правой части переписки');
  split.tabIndex=0;split.title='Потяни, чтобы изменить размер · двойной клик — по умолчанию';
  panel.insertBefore(split,column);
 }else if(bar.nextElementSibling!==split||split.nextElementSibling!==column){
  panel.insertBefore(split,column);
 }
 if(split._bound)return;split._bound=true;
 const doc=panel.ownerDocument||document;
 let savedRatio=null;
 try{const raw=parseFloat(localStorage.getItem(CHAT_SPLIT_KEY));if(raw>.05&&raw<.85)savedRatio=raw}catch{}
 const innerWidth=()=>{
  const cw=panel.clientWidth||0;if(!cw)return 0;
  let pad=32;
  try{if(typeof getComputedStyle==='function'){const cs=getComputedStyle(panel);pad=(parseFloat(cs.paddingLeft)||0)+(parseFloat(cs.paddingRight)||0)}}catch{}
  return Math.max(0,cw-pad-(split.offsetWidth||12));
 };
 const applyWidth=(px,persist=false)=>{
  const inner=innerWidth(),w=chatSplitClamp(inner,px,savedRatio);
  const maxW=chatSplitClamp(inner,1e6,savedRatio);
  panel.style?.setProperty?.('--chat-left',w+'px');
  split.setAttribute?.('aria-valuemin',String(CHAT_SPLIT_MIN));
  split.setAttribute?.('aria-valuemax',String(maxW));
  split.setAttribute?.('aria-valuenow',String(w));
  if(persist&&inner>0){savedRatio=+(w/inner).toFixed(4);try{localStorage.setItem(CHAT_SPLIT_KEY,String(savedRatio))}catch{}}
  return w;
 };
 let curW=applyWidth(null,false),targetW=curW,rafId=0,persistPending=false,orbShift=0,actShift=0;
 const reducedMotion=()=>typeof window!=='undefined'&&!!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
 const setParallax=(orbPx,actPx,scale)=>{
  orbShift=orbPx;actShift=actPx;
  panel.style?.setProperty?.('--orb-shift',orbPx.toFixed(2)+'px');
  panel.style?.setProperty?.('--act-shift',actPx.toFixed(2)+'px');
  panel.style?.setProperty?.('--orb-scale',String(Number(scale.toFixed(4))));
 };
 const cancelAnim=()=>{if(rafId&&typeof cancelAnimationFrame==='function'){cancelAnimationFrame(rafId);rafId=0}};
 const stepAnim=()=>{
  rafId=0;
  const delta=targetW-curW;
  curW+=delta*0.24;
  const wantOrb=Math.max(-14,Math.min(14,delta*0.14));
  const wantAct=Math.max(-9,Math.min(9,delta*0.08));
  orbShift+=(wantOrb-orbShift)*0.32;
  actShift+=(wantAct-actShift)*0.26;
  const orbScale=1+Math.min(0.025,Math.abs(delta)*0.0006);
  if(Math.abs(targetW-curW)<0.35&&Math.abs(orbShift)<0.2&&Math.abs(actShift)<0.2){
   curW=applyWidth(targetW,persistPending);
   persistPending=false;
   setParallax(0,0,1);
   return;
  }
  panel.style?.setProperty?.('--chat-left',curW.toFixed(1)+'px');
  split.setAttribute?.('aria-valuenow',String(Math.round(curW)));
  setParallax(orbShift,actShift,orbScale);
  rafId=requestAnimationFrame(stepAnim);
 };
 const animateTo=(desiredPx,{persistOnDone=false}={})=>{
  const clamped=chatSplitClamp(innerWidth(),desiredPx,savedRatio);
  targetW=clamped;
  if(persistOnDone)persistPending=true;
  if(reducedMotion()||typeof requestAnimationFrame!=='function'){
   cancelAnim();
   const shouldPersist=persistPending||persistOnDone;
   persistPending=false;
   curW=applyWidth(clamped,shouldPersist);
   setParallax(0,0,1);
   return curW;
  }
  if(!rafId)rafId=requestAnimationFrame(stepAnim);
  return clamped;
 };
 const resetSplit=()=>{savedRatio=null;try{localStorage.removeItem(CHAT_SPLIT_KEY)}catch{};animateTo(null,{persistOnDone:false})};
 if(typeof window!=='undefined')window.resetChatSplit=resetSplit;
 split.addEventListener?.('dblclick',resetSplit);
 split.addEventListener?.('keydown',e=>{
  const step=e.shiftKey?40:16,cur=bar.getBoundingClientRect?.().width||curW||parseFloat(panel.style?.getPropertyValue?.('--chat-left'))||CHAT_SPLIT_DEFAULT;
  if(e.key==='ArrowLeft'){e.preventDefault();animateTo(cur-step,{persistOnDone:true})}
  else if(e.key==='ArrowRight'){e.preventDefault();animateTo(cur+step,{persistOnDone:true})}
  else if(e.key==='Home'){e.preventDefault();animateTo(CHAT_SPLIT_MIN,{persistOnDone:true})}
  else if(e.key==='End'){e.preventDefault();animateTo(CHAT_SPLIT_MAX_PX,{persistOnDone:true})}
  else if(e.key==='Enter'||e.key==='0'){e.preventDefault();resetSplit()}
 });
 split.addEventListener?.('pointerdown',e=>{
  if(e.button!==0||doc.body?.classList?.contains('edit'))return;
  e.preventDefault();
  const startX=e.clientX,startW=bar.getBoundingClientRect?.().width||curW||parseFloat(panel.style?.getPropertyValue?.('--chat-left'))||CHAT_SPLIT_DEFAULT;
  curW=startW;
  let lastTarget=startW;
  split.classList?.add('dragging');doc.body?.classList?.add('chat-splitting');
  split.setPointerCapture?.(e.pointerId);
  const mv=ev=>{lastTarget=animateTo(startW+(ev.clientX-startX),{persistOnDone:false})};
  const up=()=>{
   split.classList?.remove('dragging');doc.body?.classList?.remove('chat-splitting');
   split.removeEventListener?.('pointermove',mv);split.removeEventListener?.('pointerup',up);split.removeEventListener?.('pointercancel',up);
   animateTo(lastTarget,{persistOnDone:true});
  };
  split.addEventListener?.('pointermove',mv);split.addEventListener?.('pointerup',up);split.addEventListener?.('pointercancel',up);
 });
 if(typeof ResizeObserver!=='undefined'){new ResizeObserver(()=>{cancelAnim();persistPending=false;curW=applyWidth(null,false);targetW=curW;setParallax(0,0,1)}).observe(panel)}
}
function placeCoreFloat(container) {
 if (!container || container.id !== 'clog' || typeof document === 'undefined') return;
 const core = document.getElementById('coreFloat');
 if (!core) return;
 const panel = container.closest?.('.chatw');
 if (!panel) return;
 const column = panel.querySelector('.chat-column') || container;
 let bar = panel.querySelector('.chat-presence');
 if (!bar) {
  bar = document.createElement('div');bar.className = 'chat-presence';
  panel.insertBefore(bar, column);
 }
 if (core.parentElement !== bar) bar.prepend(core);
 if (!bar._lisScene && typeof document.createElement === 'function') {
  const scene = document.createElement('div');
  scene.id = 'lisScene'; scene.className = 'lis-scene';
  scene.setAttribute('aria-hidden', 'true');
  scene.innerHTML = '<svg viewBox="0 0 180 54" fill="none" xmlns="http://www.w3.org/2000/svg"><circle class="lis-star s1" cx="24" cy="14" r="1.4" fill="#f3ede0" opacity=".75"/><path class="lis-star s2" d="M150 9l1.2 3.2 3.2 1.2-3.2 1.2-1.2 3.2-1.2-3.2-3.2-1.2 3.2-1.2z" fill="#e5b55c" opacity=".85"/><circle class="lis-star s3" cx="122" cy="18" r="1.1" fill="#f3ede0" opacity=".6"/><path d="M18 52c24-11 49-16 72-16s48 5 72 16" stroke="rgba(229,181,92,.45)" stroke-width="1.3" stroke-linecap="round"/><g transform="translate(52,18)"><path d="M10 21c0-6.5 4.2-11.5 9.5-11.5S29 14.5 29 21z" stroke="rgba(243,237,224,.45)" stroke-width="1"/><path d="M19.5 19.5v-5.5" stroke="#7bc4a4" stroke-width="1.2" stroke-linecap="round"/><circle cx="19.5" cy="13" r="2.6" fill="#df828e"/></g><g transform="translate(106,15)"><path class="lis-tail" d="M18 22c6-1 11-5 10-9-1-2-4-1-6 2" stroke="#e5b55c" stroke-width="2" stroke-linecap="round"/><path d="M7 22l3-10 4-4 3 4 2 10z" fill="#e5b55c"/><polygon points="9.5,9 11,3 13.5,8" fill="#e5b55c"/><polygon points="14,8 16.5,3 17.5,9" fill="#f0c97a"/><circle cx="13" cy="10.2" r=".8" fill="#1a1308"/></g></svg>';
  bar._lisScene = scene;
  bar.append(scene);
 }
 const activity = panel.querySelector('.chat-activity');
 if (activity && activity.parentElement !== bar) bar.append(activity);
 if (bar._lisScene && activity && bar._lisScene.nextElementSibling !== activity) bar.insertBefore(bar._lisScene, activity);
 attachChatSplit(panel, bar, column);
}
function patchChatRows(container, rows) {
 const core = container.id === 'clog' && typeof document !== 'undefined' ? document.getElementById('coreFloat') : null;
 placeCoreFloat(container);
 // Remove initial placeholder markup on first render while preserving #coreFloat.
 if(!container._chatRows)for(const child of[...container.children])if(child.id!=='coreFloat')child.remove();
 const previous=container._chatRows||new Map(), next=new Map();let changed=false;
 for(let i=0;i<rows.length;i++) {
  const row=rows[i];let cached=previous.get(row.key);
  if(!cached||cached.signature!==row.signature) {
   const template=container.ownerDocument.createElement('template');template.innerHTML=row.html();
   const node=template.content.firstElementChild;
   if(node?.dataset)node.dataset.chatKey=row.key;
   if(cached)cached.node.replaceWith(node);
   cached={signature:row.signature,node};changed=true;
  }
  if(cached.node?.dataset&&!cached.node.dataset.chatKey)cached.node.dataset.chatKey=row.key;
  const at=[...container.children].filter(el=>el.id!=='coreFloat')[i];
  if(at!==cached.node){container.insertBefore(cached.node,at||null);changed=true}
  next.set(row.key,cached);
 }
 for(const[key,cached]of previous)if(!next.has(key)){cached.node.remove();changed=true}
 container._chatRows=next;
 placeCoreFloat(container);
 return changed;
}
function chatLocalFiles(text){
 const files=[];const body=String(text).replace(/^(?:Файл на компьютере \(без загрузки\): (.+) · (\d+) байт|Папка на компьютере \(без загрузки\): (.+))\r?\n`?([^`\r\n]+)`?(?=\r?\n|$)/gm,(_,file,bytes,directory,path)=>{files.push({name:directory||file,path,bytes:Number(bytes),directory:!!directory});return''});
 return{body:body.trim(),files};
}
function chatLocalFileTiles(files){return files.map(f=>`<div class="file-tile local-file" title="${esc(f.path)}" role="group" aria-label="${esc(f.name)}, ${f.directory?'папка':'файл'} на компьютере"><span class="file-type">${f.directory?'ПАПКА':esc((f.name.split('.').pop()||'ФАЙЛ').toUpperCase())}</span><span class="file-title">${esc(f.name)}</span><small>${f.directory?'На компьютере':`${Math.round(f.bytes/1048576)} МБ · На компьютере`}</small></div>`).join('')}
function chatInline(s){
 const zhir=[],raw=s.replace(/\*\*([^*\n]+)\*\*/g,(_,x)=>{zhir.push(x);return '\u0002'+(zhir.length-1)+'\u0002'})
 return sPutyami(raw).replace(/\u0002(\d+)\u0002/g,(_,n)=>'<b>'+esc(zhir[+n])+'</b>')
}
if(typeof document!=='undefined'&&document.head){
 const css=document.createElement('style');
 css.textContent='.chat-table-wrap{max-width:100%;overflow-x:auto;margin:8px 0;white-space:normal;overscroll-behavior-x:contain}'
  +'.chat-table-wrap:focus-visible{outline:2px solid var(--accent);outline-offset:2px}'
  +'.chat-table{width:100%;border-collapse:collapse;font:inherit}'
  +'.chat-table th,.chat-table td{min-width:7em;max-width:26em;padding:6px 9px;vertical-align:top;text-align:left;'
  +'border:1px solid var(--line,rgba(128,128,128,.35));white-space:normal;overflow-wrap:anywhere}'
  +'.chat-table th{background:var(--pane,rgba(128,128,128,.13))}';
 document.head.append(css);
}
function chatTableCells(line){
 if(!line||!line.includes('|')||/^(?: {4}|\t)/.test(line))return null;
 const source=line.trim(),cells=[];
 let start=0,ticks=0;
 for(const match of source.matchAll(/\\[\\|]|`+|\|/g)){
  const token=match[0];
  if(token.charCodeAt(0)===96){
   if(!ticks)ticks=token.length;
   else if(ticks===token.length)ticks=0;
  }else if(token==='|'&&!ticks){
   cells.push(source.slice(start,match.index));
   start=match.index+1;
  }
 }
 if(!cells.length)return null;
 if(source.startsWith('|'))cells.shift();
 if(start<source.length)cells.push(source.slice(start));
 return cells.length?cells.map(cell=>cell.trim().replace(/\\([\\|])/g,'$1')):null;
}
function chatTable(lines,index){
 const header=chatTableCells(lines[index]),rule=chatTableCells(lines[index+1]);
 if(!header||!rule||header.length!==rule.length||!rule.every(cell=>/^:?-{3,}:?$/.test(cell)))return null;
 const align=rule.map(mark=>mark.endsWith(':')?(mark.startsWith(':')?'center':'right'):'');
 const row=(cells,tag)=>'<tr>'+header.map((_,column)=>{
  const scope=tag==='th'?' scope="col"':'';
  const style=align[column]?' style="text-align:'+align[column]+'"':'';
  return '<'+tag+scope+style+'>'+chatInline(cells[column]??'')+'</'+tag+'>';
 }).join('')+'</tr>';
 const body=[];
 let end=index+2;
 for(;end<lines.length;end++){
  if(/^\s*(?:`{3,}|~{3,}|📎\s*|!\s+)/.test(lines[end]))break;
  const cells=chatTableCells(lines[end]);
  if(!cells||cells.length>header.length)break;
  body.push(row(cells,'td'));
 }
 return{end,html:'<div class="chat-table-wrap" tabindex="0" role="region" aria-label="Таблица сообщения"><table class="chat-table"><thead>'
  +row(header,'th')+'</thead><tbody>'+body.join('')+'</tbody></table></div>'};
}
function chatProse(ch){
 // Явные переносы нужны HTML-буферу: получатель может убрать CSS white-space.
 const lines=ch.split(/\r?\n/),html=[];
 let fence='';
 for(let i=0;i<lines.length;i++){
  const s=lines[i];
  const marker=/^\s*(`{3,}|~{3,})/.exec(s);
  if(marker&&!fence)fence=marker[1];
  else if(marker&&marker[1][0]===fence[0]&&marker[1].length>=fence.length)fence='';
  const table=!fence&&chatTable(lines,i);
  if(table){html.push('\u0000'+table.html+'\u0000');i=table.end-1}
  else html.push(chatLine(s));
 }
 return html.join('<br>');
}
function chatLine(s){
  if(/^\s*! \S/.test(s))return '\u0000'+kodBlok(s.trim())+'\u0000'
  if(/^\s*📎\s*\S/.test(s))return '\u0000'+fajlKartochka(s.replace(/^\s*📎\s*/,'').trim())+'\u0000'
  if(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(s))return '\u0000<hr class="chat-hr">\u0000'
  const hm=/^\s*(#{1,6})\s+(.+)$/.exec(s)
  if(hm)return '\u0000<div class="chat-h chat-h'+Math.min(hm[1].length,4)+'">'+chatInline(hm[2].trim())+'</div>\u0000'
  return chatInline(s)
}
function chatHtml(t){return String(t).split(/```[a-z]*\r?\n?([\s\S]*?)```/).map((ch,i)=>i%2?kodBlok(ch.replace(/\r?\n$/,'')):chatProse(ch))
 .join('\u0000').replace(/(?:<br>)?\u0000(?:<br>)?/g,'')}
let chatNeedsPaint=false;
if(typeof addEventListener==='function'){
 const resume=()=>{if(chatNeedsPaint)renderChat()};
 addEventListener('focus',resume);document.addEventListener('visibilitychange',resume);
}
const draftState={executor:'',target:'',shown:0,lastGrowAt:0,raf:0,paintedLen:-1,cursor:false};
function draftCommonPrefix(a,b){const n=Math.min(a.length,b.length);let i=0;while(i<n&&a[i]===b[i])i++;return i}
function draftSafeGoal(text,idleMs){
 if(!text)return 0;if(idleMs>=650)return text.length;
 if(!/[\p{L}\p{N}]/u.test(text[text.length-1]))return text.length;
 const floor=Math.max(0,text.length-28);
 for(let i=text.length-1;i>floor;i--)if(/[\s.,!?:;()[\]{}«»"'—–\-/]/.test(text[i-1]))return i;
 return text.length;
}
function paintSmoothDraft(force=false){
 if(typeof $!=='function')return;
 const boxes=[$('#log'),$('#clog')].map(el=>el?.querySelector?.('.m.ya.draft')).filter(Boolean);
 if(!boxes.length||!draftState.target)return;
 const idleMs=Math.max(0,Date.now()-draftState.lastGrowAt),goal=draftSafeGoal(draftState.target,idleMs);
 if(draftState.shown<goal){
  const behind=goal-draftState.shown;
  const step=behind<=24?Math.max(1,Math.ceil(behind/8)):behind<=120?Math.max(3,Math.floor(behind/10)):Math.min(28,Math.floor(behind/8));
  draftState.shown=Math.min(goal,draftState.shown+step);
  const code=draftState.target.charCodeAt(draftState.shown-1);
  if(code>=0xd800&&code<=0xdbff&&draftState.shown<draftState.target.length)draftState.shown++;
 }
 const wantCursor=draftState.shown<draftState.target.length||idleMs<700;
 if(force||draftState.shown!==draftState.paintedLen||wantCursor!==draftState.cursor){
  draftState.paintedLen=draftState.shown;draftState.cursor=wantCursor;
  const html=chatHtml(draftState.target.slice(0,draftState.shown))+(wantCursor?'<span class="kursor" aria-hidden="true"></span>':'');
  for(const box of boxes){
   const body=box.querySelector('.draft-body');if(!body)continue;
   const lg=box.closest?.('.log'),niz=lg&&vnizu(lg);
   body.innerHTML=html;
   if(niz)lg.scrollTop=lg.scrollHeight;
  }
 }
 if((draftState.shown<draftState.target.length||wantCursor)&&!draftState.raf){
  const sched=typeof requestAnimationFrame==='function'?requestAnimationFrame:fn=>setTimeout(fn,33);
  draftState.raf=sched(()=>{draftState.raf=0;paintSmoothDraft(false)});
 }
}
function syncSmoothDraft(executor,text){
 if(!text){
  if(draftState.raf){const cancel=typeof cancelAnimationFrame==='function'?cancelAnimationFrame:clearTimeout;cancel(draftState.raf);draftState.raf=0}
  draftState.target='';draftState.shown=0;draftState.paintedLen=-1;draftState.cursor=false;draftState.executor='';return;
 }
 draftState.executor=executor||'';
 if(text!==draftState.target){
  const keep=draftCommonPrefix(draftState.target,text);
  if(draftState.shown>keep)draftState.shown=keep;
  draftState.target=text;draftState.lastGrowAt=Date.now();
 }
}
function renderChat(){
 // Defer DOM updates only when the document is hidden; render immediately when visible even if unfocused.
 if(typeof document!=='undefined'&&document.hidden){chatNeedsPaint=true;return}
 chatNeedsPaint=false;
 window.syncComposerQueue?.(providerState,chat);
 const hiddenIds=new Set([
  ...(Array.isArray(providerState?.queuedItems)?providerState.queuedItems.map(x=>x?.id).filter(Boolean):[]),
  ...(Array.isArray(providerState?.hiddenChatIds)?providerState.hiddenChatIds:[])
 ]);
 const visibleChat=chat.filter(m=>!(m&&m.who==='ty'&&m.messageId&&hiddenIds.has(m.messageId)));
 const seen=new Map(),rows=visibleChat.map(m=>{
  const id=m.messageId||`${m.at}:${m.who}`,n=seen.get(id)||0;seen.set(id,n+1);
  const local=m.who==='ty'?chatLocalFiles(m.text):{body:m.text,files:[]};
  return {key:`message:${id}:${n}`,signature:JSON.stringify(m),html:()=>`<div class="m ${m.who==='ty'?'ty':'ya'}"><small>${esc(otKogo(m))} · ${hm(m.at)}</small>${chatHtml(local.body)}${chatLocalFileTiles(local.files)}${mFiles(m.files)}</div>`}
 });
 if(!rows.length)rows.push({key:'empty',signature:'empty',html:()=>'<div class="empty">Пока пусто.</div>'});
 const dr=providerState?.busy&&providerState?.task?.draft?.text;
 syncSmoothDraft(providerState?.executor,dr||'');
 if(dr)rows.push({key:'draft',signature:`live:${providerState?.executor||''}`,html:()=>`<div class="m ya draft"><small>${esc(providerState?.executor||'Джинни')} · пишет…</small><div class="draft-body"></div></div>`});
 for(const lg of[$('#log'),$('#clog')]){
  const bylo=+lg.dataset.len||0,pervyy=!lg.dataset.pokazan,niz=vnizu(lg);
  let anchorKey=null,anchorOffset=0;
  if(!pervyy&&!niz&&lg.children){
   for(const child of lg.children){
    if(child.id==='coreFloat'||!child.dataset?.chatKey)continue;
    if(!Number.isFinite(child.offsetTop)||!Number.isFinite(child.offsetHeight))break;
    if(child.offsetTop+child.offsetHeight>lg.scrollTop+2){anchorKey=child.dataset.chatKey;anchorOffset=child.offsetTop-lg.scrollTop;break}
   }
  }
  if(!patchChatRows(lg,rows)){placeCoreFloat(lg);continue}lg.dataset.len=visibleChat.length;
  if(pervyy||niz){if(lg.clientHeight)lg.dataset.pokazan=1;lg.scrollTop=lg.scrollHeight;
   for(const im of lg.querySelectorAll('img'))if(!im.complete&&!im._chatScrollBound){im._chatScrollBound=true;im.addEventListener('load',()=>{if(vnizu(lg))lg.scrollTop=lg.scrollHeight},{once:true})}}
  else if(anchorKey&&lg.children){
   const anchored=[...lg.children].find(c=>c.dataset?.chatKey===anchorKey);
   if(anchored&&Number.isFinite(anchored.offsetTop))lg.scrollTop=Math.max(0,anchored.offsetTop-anchorOffset);
  }
  strelka(lg,!niz&&!pervyy&&visibleChat.length>bylo?visibleChat.length-bylo:0)
 }
 if(dr)paintSmoothDraft(true);
 $('#bHist').innerHTML='История'+(unread?`<b>${unread}</b>`:'')
}
