/* отзывы разработчикам: только в клиентской сборке */
const VID={zapusk:'запуск',etap:'этап знакомства',navyk:'новый навык',oshibka:'ошибка',trudnost:'трудность',soglasie:'согласие'};
const vremya=t=>new Date(t).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
async function loadOtz(open){
 let o;try{o=await (await fetch('/api/otzyvy')).json()}catch{return}
 if(!o.vkl)return;$('#bOtz').hidden=false;renderOtz();otzAddThread();renderOtzThread(o);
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
const OTZ_THREAD_CSS='.otz-thread{display:flex;flex-direction:column;gap:8px;max-height:240px;overflow:auto;padding:2px 0}.otz-msg{padding:8px 10px;border:1px solid var(--line);border-radius:8px;font-size:13px;line-height:1.35;white-space:pre-wrap}.otz-msg.dev{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 7%,transparent)}.otz-msg small{display:block;color:var(--dim);font-size:11px;margin-bottom:3px}.otz-thread-empty{color:var(--dim);font-size:12px}';
function otzSentRead(){try{const a=JSON.parse(localStorage.getItem('ally-feedback-sent')||'[]');return Array.isArray(a)?a.filter(x=>x&&typeof x.text==='string').slice(-20):[]}catch{return[]}}
function otzSentAdd(text){const a=[...otzSentRead(),{at:Date.now(),text:String(text).slice(0,7000)}].slice(-20);try{localStorage.setItem('ally-feedback-sent',JSON.stringify(a))}catch{};return a}
function otzAddThread(){
 if($('#otzThread'))return;
 if(!$('#otzThreadStyle')){const st=document.createElement('style');st.id='otzThreadStyle';st.textContent=OTZ_THREAD_CSS;document.head.append(st)}
 const box=document.createElement('section');box.className='otz-card';
 box.innerHTML='<h4>Переписка с разработчиками</h4><div class="otz-thread" id="otzThread"></div>';
 $('#otzB').append(box);
}
function renderOtzThread(o){
 const box=$('#otzThread');if(!box)return;
 const msgs=[...otzSentRead().map(m=>({...m,dir:'me'})),...(o?.otvety||[]).map(m=>({at:m.at||0,text:m.text||'',dir:'dev'}))].sort((a,b)=>(a.at||0)-(b.at||0));
 box.innerHTML=msgs.length?msgs.map(m=>`<div class="otz-msg ${m.dir==='dev'?'dev':''}"><small>${m.dir==='dev'?'Разработчик':'Ты'} · ${esc(vremya(m.at))}</small>${esc(m.text)}</div>`).join(''):'<div class="otz-thread-empty">Здесь появится ответ разработчика. Можно закрыть окно — переписка сохранится.</div>';
 box.scrollTop=box.scrollHeight;
}
async function checkOtz(){
 let o;try{o=await (await fetch('/api/otzyvy/check')).json()}catch{return}
 renderOtzThread(o);
}
let otzTimer=null;
function otzPoll(on){
 if(otzTimer){clearInterval(otzTimer);otzTimer=null}
 if(on){checkOtz();otzTimer=setInterval(()=>{if($('#otz')?.classList.contains('open'))checkOtz()},15000)}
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
   status.textContent='Сообщение отправлено ✓ Ответ появится в переписке ниже.';
   otzSentAdd(text);await checkOtz();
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
$('#bOtz').onclick=()=>{loadOtz(true);otzPoll(true)};$('#bOtzX').onclick=()=>{$('#otz').classList.remove('open');otzPoll(false)};
loadOtz(false);

