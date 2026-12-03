// Local appearance changes never call a provider or rebuild the conversation.
(() => {
  const key='dzhinni-desktop-theme', themes=['teal','graphite','midnight','noir','light','lis']
  function apply(value,persist=false) {
    const theme=themes.includes(value)?value:'graphite'
    document.documentElement.dataset.theme=theme
    if(persist) { try { localStorage.setItem(key,theme) } catch {} }
    const choice=document.getElementById('desktopTheme'); if(choice) choice.value=theme
    const meta=document.querySelector('meta[name="theme-color"]')
    if(meta) meta.content=getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    document.dispatchEvent(new Event('dzhinni-theme-change'))
  }
  document.addEventListener('DOMContentLoaded',()=>{
    apply(document.documentElement.dataset.theme)
    document.getElementById('desktopTheme')?.addEventListener('change',event=>apply(event.target.value,true))
  })
  window.addEventListener('storage',event=>{if(event.key===key)apply(event.newValue)})
})();

// One live activity block inside each chat view; never invent progress percentages or ETA.
(() => {
 let pendingAt=0,firstBusyAt=0,taskId=''
 const duration=ms=>{const seconds=Math.max(0,Math.floor(ms/1000));return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')}
 const fmtElapsed=(at,start)=>{const diff=Math.max(0,Math.floor(((Number(at)||0)-(Number(start)||0))/1000)),h=Math.floor(diff/3600),m=Math.floor((diff%3600)/60),s=diff%60;return h>0?h+':'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0'):String(m).padStart(2,'0')+':'+String(s).padStart(2,'0')}
 function paint(){
  if(typeof providerState==='undefined'||typeof hodL==='undefined')return
  const p=providerState,now=Date.now(),task=p.task||{},connected=document.getElementById('dLink')?.classList.contains('on')
  const plan=connected?p.workMap:null
  if(p.busy){const key=task.attempt_id||task.task_id;if(taskId!==key||!firstBusyAt){taskId=key;firstBusyAt=Date.parse(task.started_at)||now}pendingAt=0}
  if(pendingAt&&typeof chat!=='undefined'&&chat.some(m=>m.who==='ya'&&m.at>=pendingAt))pendingAt=0
  const active=p.busy||p.queued>0||pendingAt>0
  const since=p.busy?firstBusyAt:pendingAt||Date.parse(task.started_at)||now
  const latest=[...hodL].reverse().find(h=>!h.konec&&h.at>=since)
  let title=p.busy?'Думаю…':p.queued?'Сообщение в очереди':'Отправляю сообщение…'
  let step=p.busy?(latest?.text||'Исполнитель получил задачу и работает.'):p.waiting||'Передаю сообщение на ноутбук.'
  if(p.busy&&['starting','continuing'].includes(task.inputPhase)){title='Запускаю исполнителя…';step='Сообщение на компьютере. Жду подтверждения приёма исполнителем.'}
  if(step.length>=175)step=step.slice(0,170).replace(/\s+\S*$/,'')+'…'
  let clock=duration(now-since)
  const lastEventAt=latest?latest.at:since
  const silentMs=p.busy?Math.max(0,now-lastEventAt):0
  const stalled=Boolean(p.busy&&connected&&task.stalled)
  const bgHint=!stalled&&Boolean(p.busy&&connected&&task.activity&&silentMs>=60000)
  if(!connected&&active){title='Связь прервалась';step='Проверяю соединение. Состояние работы временно неизвестно.'}
  else if(stalled){const silentMin=Math.max(1,Math.floor((task.stalled?.seconds?task.stalled.seconds*1000:silentMs)/60000));title='Возможен затык';step='⚠ '+(task.stalled?.summary||('Нет новых событий '+silentMin+' мин — возможно, команда зависла'))+(silentMs>=480000?' · можно нажать Стоп':'')}
  else if(bgHint){const names=Array.isArray(task.activity.names)&&task.activity.names.length?' ('+task.activity.names.join(', ')+')':'';step=task.activity.kind==='network'?'Ждёт ответа от модели…':'Работает в фоне'+names}
  else if(p.queued&&!p.busy){step=p.waiting||'Жду доступную нейросеть.';clock='В очереди: '+p.queued+'.'}
  let rawItems
  if(p.busy)rawItems=hodL.filter(h=>!h.konec&&h.text&&h.at>=since)
  else {
   let lastIdx=-1;for(let j=hodL.length-1;j>=0;j--){if(!hodL[j].konec&&hodL[j].text){lastIdx=j;break}}
   let prevDone=-1;for(let j=lastIdx-1;j>=0;j--){if(hodL[j]?.konec){prevDone=j;break}}
   rawItems=lastIdx>=0?hodL.slice(prevDone+1,lastIdx+1).filter(h=>!h.konec&&h.text):[]
  }
  const collapsed=[];let lastRaw=null
  for(const h of rawItems){
   const curText=String(h.text||'').trim()
   if(lastRaw&&curText===String(lastRaw.text||'').trim()&&Math.abs((Number(h.at)||0)-(Number(lastRaw.at)||0))<=15000){lastRaw=h;continue}
   collapsed.push(h);lastRaw=h
  }
  const feedItems=collapsed.slice(-250).reverse()
  const turnStart=p.busy?since:(collapsed[0]?.at||now)
  const fmtTime=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'})
  for(const node of document.querySelectorAll('.chat-activity')){
   const inRail=Boolean(node.closest('.chat-presence'))
   const showIdle=inRail&&!active&&feedItems.length>0
   const showIdleHint=inRail&&!active&&!feedItems.length
   node.hidden=!(active||inRail)
   node.dataset.state=!connected&&active?'stopped':stalled?'stalled':active?'active':'idle'
   let top=node.querySelector('.activity-top')
   if(inRail&&!top){
    top=document.createElement('div');top.className='activity-top'
    const heading=node.querySelector('.activity-heading'),clk=node.querySelector('.activity-clock')
    if(heading)top.append(heading)
    if(clk)top.append(clk)
    node.prepend(top)
   }
   if(top)top.hidden=showIdleHint
   const label=node.querySelector('[data-activity-title]');if(label.textContent!==title)label.textContent=title
   const stepEl=node.querySelector('.activity-step')
   stepEl.textContent=String(step).slice(0,500)
   stepEl.title=step
   stepEl.hidden=inRail&&!stalled&&!bgHint&&(showIdleHint||showIdle||(p.busy&&feedItems.length>0&&connected))
   node.querySelector('.activity-clock').textContent=clock
   let stop=node.querySelector('.activity-stop')
   if(!stop){
    stop=document.createElement('button')
    stop.type='button';stop.className='activity-stop';stop.innerHTML='<span class="stop-icon" aria-hidden="true"></span>';stop.setAttribute('aria-label','Остановить текущий ход')
    stop.title='Прервать текущий ход и передать накопленные сообщения. Прерванный запрос не повторяется.'
    ;(top||node).append(stop)
    stop.onclick=async()=>{
     if(stop.disabled)return
     stop.disabled=true;stop.setAttribute('aria-label','Останавливаю текущий ход')
     try{
      const response=await fetch('/engine/stop',{method:'POST',headers:{'content-type':'application/json','x-dzhinni':'1'},body:'{}'})
      const value=await response.json().catch(()=>({}))
      if(!response.ok)throw new Error(value.error||'действие не выполнено')
      stop.disabled=false;stop.setAttribute('aria-label','Остановить текущий ход')
      paint()
     }catch(error){
      stop.disabled=false;stop.setAttribute('aria-label','Остановить текущий ход')
      const line=node.querySelector('.activity-step');if(line){line.hidden=false;line.textContent='Не получилось остановить: '+error.message}
     }
    }
   }else if(top&&stop.parentElement!==top){top.append(stop)}
   stop.hidden=!p.busy
   if(!p.busy){stop.disabled=false;stop.setAttribute('aria-label','Остановить текущий ход')}
   if(inRail){
    let map=node.querySelector('.activity-map')
    if(!map){
     map=document.createElement('details');map.className='activity-map'
     const summary=document.createElement('summary'), rows=document.createElement('div')
     map.append(summary,rows);node.insertBefore(map,node.querySelector('.activity-feed'))
    }
    map.hidden=!plan
    if(plan){
     const signature=JSON.stringify(plan)
     if(map.dataset.sig!==signature){
      map.dataset.sig=signature
      map.firstElementChild.textContent=plan.next
      map.lastElementChild.replaceChildren(...plan.items.map(item=>{
       const row=document.createElement('p')
       row.textContent=item.goal+' · '+item.execution+' · Проверка '+item.verification
       return row
      }))
     }
    }
    let feed=node.querySelector('.activity-feed')
    if(!feed){feed=document.createElement('div');feed.className='activity-feed';node.append(feed)}
    const sig=showIdleHint?'__idle_hint__':turnStart+'|'+feedItems.map(h=>h.at+':'+h.text).join('|')
    if(feed.dataset.sig!==sig){
     let anchorKey,anchorOffset=0
     if(feed.scrollTop>4){
      const anchor=Array.from(feed.children).find(child=>child.classList.contains('activity-feed-item')&&child.offsetTop+child.offsetHeight>feed.scrollTop)
      if(anchor){anchorKey=anchor.dataset.stepKey;anchorOffset=feed.scrollTop-anchor.offsetTop}
     }
     feed.dataset.sig=sig
     if(showIdleHint){
      feed.innerHTML='<div class="activity-idle-hint">Шаги работы появятся здесь во время ответа</div>'
     }else{
      const seenKeys=new Map()
      feed.innerHTML=feedItems.map((h,i)=>{
       const text=String(h.text||''), base=String(h.at||0)+':'+text
       const n=(seenKeys.get(base)||0)+1; seenKeys.set(base,n)
       const keyAttr=(base+'#'+n).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
       const cls='activity-feed-item'+(i===0?' latest':'')+(/^(Поручила помощнику|Ответ .+ получен|Помощник )/.test(text)?' helper':'')
       return `<div class="${cls}" data-step-key="${keyAttr}"><b title="${fmtTime(h.at)}">${fmtElapsed(h.at,turnStart)}</b>${text.replace(/[<>&]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]))}</div>`
      }).join('')
     }
     if(anchorKey){
      const match=Array.from(feed.children).find(child=>child.dataset?.stepKey===anchorKey)
      if(match)feed.scrollTop=Math.max(0,match.offsetTop+anchorOffset)
     }
    }
    feed.hidden=!feedItems.length&&!showIdleHint
   }
  }
 }
 window.updateChatActivity=paint
 window.jinnyChatDeliveryStarted=()=>{pendingAt=Date.now();paint()}
 window.jinnyChatDeliveryFailed=()=>{pendingAt=0;paint()}
 document.addEventListener('DOMContentLoaded',()=>{
  paint();setInterval(()=>{if(!document.hidden&&document.hasFocus?.()!==false)paint()},1000)
 })
})();
