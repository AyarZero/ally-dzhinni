// Executor controls live inside the window; starting Dzhinni needs no provider dialog.
(() => {
  const get = id => document.getElementById(id)
  const names = { direct: 'Джинни', codex: 'Codex', claude: 'Claude Code', deepseek: 'DeepSeek Harness', antigravity: 'Antigravity', tokenator: 'Агрегатор · помощница' }
  let current, initialized = false, timer, saving = false, catalog = []
  let chromeOrigin = null, chromeProfile = false, chromeConnected = false, chromeCode = '', chromeNote = '', chromeOpen = false
  let chromeRequest = false
  const request = async (path, data) => {
    const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dzhinni': '1' }, body: JSON.stringify(data) })
    const value = await response.json()
    if (!response.ok) throw new Error(value.error || 'Действие не выполнено')
    return value
  }
  const showError = error => { get('codexError').hidden = false; get('codexError').textContent = error.message }
  const esc = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
  // Model and reasoning depth per network; the server owns the lists and validation.
  function renderExecutorModels(p) {
    catalog = Array.isArray(p.executorCatalog) ? p.executorCatalog : []
    const box = get('executorModels')
    if (!catalog.length) { box.hidden = true; return }
    box.hidden = false
    const signature = JSON.stringify(catalog.map(row => [row.id, row.reasoningOptions]))
    if (box.dataset.signature !== signature) {
      box.dataset.signature = signature
      // A full select, not input+datalist: datalist hides every model except the one already typed.
      box.innerHTML = '<hr><b>Модель и глубина рассуждений</b>' + catalog.map(row => `<div class="executor-pick" data-executor="${esc(row.id)}">
        <label>${esc(names[row.id] || row.id)}
          <select id="model-${esc(row.id)}" style="width:100%"></select>
        </label>
        <label>глубина рассуждений
          <select id="reasoning-${esc(row.id)}" style="width:100%"></select>
        </label>
      </div>`).join('') + '<div class="controls"><button class="hb" id="modelsSave">Сохранить модели</button></div><small id="modelsStatus" role="status" aria-live="polite">Применяется к следующей задаче этой нейросети.</small>'
      for (const row of catalog) get('model-' + row.id).onchange = () => fillLevels(row, get('reasoning-' + row.id).value)
      get('modelsSave').onclick = async () => {
        if (saving) return
        saving = true; get('modelsSave').disabled = true
        try {
          const executorSettings = Object.fromEntries(catalog.map(row => [row.id, {
            model: get('model-' + row.id).value || null, reasoning: get('reasoning-' + row.id).value || null }]))
          const value = await request('/engine/settings', { executorSettings })
          get('modelsStatus').textContent = 'Сохранено. Применится к следующей задаче.'
          window.renderEngine(value.status || value)
        } catch (error) { showError(error); get('modelsStatus').textContent = 'Не сохранено: ' + error.message }
        finally { saving = false; get('modelsSave').disabled = false }
      }
    }
    if (box.contains(document.activeElement) || saving) return
    for (const row of catalog) {
      const model = get('model-' + row.id), models = row.models || []
      // A saved name outside the known list stays selectable instead of silently turning into default.
      const extra = row.model && !models.some(item => item.value === row.model) ? [{ value: row.model, label: row.model + ' · своя' }] : []
      const options = [...models, ...extra]
      const listHtml = options.map(item => `<option value="${esc(item.value)}">${esc(item.label || item.value)}</option>`).join('')
      if (model.dataset.filled !== listHtml) { model.dataset.filled = listHtml; model.innerHTML = listHtml }
      model.value = effectiveModel(row.id, row.model, options)
      fillLevels(row, row.reasoning || '')
    }
  }
  // Levels depend on the chosen model (e.g. Codex Luna has no ultra); the server repeats this check.
  function fillLevels(row, wanted) {
    const chosen = get('model-' + row.id).value, select = get('reasoning-' + row.id)
    const levels = (row.models || []).find(item => item.value === chosen)?.reasoning || row.reasoningOptions || []
    if (select.dataset.filled !== levels.join(',')) {
      select.dataset.filled = levels.join(',')
      select.innerHTML = levels.length
        ? levels.map(level => `<option value="${esc(level)}">${esc(level)}</option>`).join('')
        : '<option value="">—</option>'
    }
    select.disabled = !levels.length
    select.value = effectiveDepth(levels, wanted)
  }
  function initialize() {
    if (initialized) return
    initialized = true
    const controls = document.createElement('div')
    controls.id = 'legacyEngineControls'
    controls.innerHTML = `<hr><div class="controls"><label>Исполнитель <select id="engineChoice"><option value="codex">Codex напрямую</option><option value="claude">Claude Code напрямую</option></select></label><button class="hb" id="engineOpen">Открыть</button></div>
      <div class="controls"><a id="enginePhone" target="_blank" rel="noopener noreferrer" hidden>Та же сессия на телефоне</a></div>
      <div id="engineConnections"></div><div class="controls"><button class="hb" id="engineClaudeLogin">Войти в Claude</button></div><pre id="engineLogin" hidden></pre><a id="engineAuthLink" target="_blank" rel="noopener noreferrer" hidden>Продолжить вход в браузере</a>`
    get('codexBar').append(controls)
    const selector = document.createElement('div')
    selector.id = 'directEngineControls'
    selector.hidden = true
    selector.innerHTML = `<hr><div class="controls"><label>Главная нейросеть <select id="executorChoice"><option value="codex">Codex · без автозамены</option><option value="claude">Claude Code · без автозамены</option><option value="antigravity">Antigravity · без автозамены</option><option value="deepseek">DeepSeek Harness · без автозамены</option><option value="auto">Авто · по доступности</option></select></label><button class="hb" id="executorApply">Назначить главной</button></div><small id="executorSelection" role="status" aria-live="polite"></small><small>«Авто»: берёт первую доступную нейросеть по указанному порядку. Если все недоступны, сообщение остаётся в очереди. Ручной выбор сохраняется для следующих задач; если выбранная недоступна, очередь ждёт. Разовое назначение: «claude: …», «codex: …», «deepseek: …» или «agy: …».</small><div id="executorModels" hidden></div><small id="engineShift" role="status" aria-live="polite"></small><div class="controls"><button class="hb" id="shiftRelease">Снять чужую смену</button></div>`
    get('codexBar').append(selector)
    const agyOption=document.createElement('option');agyOption.value='antigravity';agyOption.textContent='Antigravity · без автозамены';get('executorChoice').append(agyOption)
    get('executorApply').onclick = async () => {
      if (saving) return
      saving = true; get('executorApply').disabled = true
      try {
        const value = await request('/engine/settings', { mode: get('executorChoice').value })
        window.renderEngine(value.status || value)
      } catch (error) { showError(error) }
      finally { saving = false; get('executorApply').disabled = false }
    }
    get('shiftRelease').onclick = async () => {
      if (saving) return
      saving = true; get('shiftRelease').disabled = true
      try {
        const state = await request('/engine/shift', {})
        if (state.status === 'free') { get('engineShift').textContent = 'Смена свободна: папку никто не держит.'; return }
        if (state.ours) { get('engineShift').textContent = 'Папку держит сама Джинни: снимать нечего.'; return }
        const w = state.writer || {}
        const since = w.acquired_at ? new Date(w.acquired_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
        const freed = await request('/engine/shift/release', {})
        get('engineShift').textContent = freed.released
          ? 'Сняла смену ' + (w.agent || '') + (since ? ' от ' + since : '') + '. Следующее сообщение сможет писать.'
          : 'Не получилось снять: ' + (freed.error || 'неизвестно')
        if (freed.provider) window.renderEngine(freed.provider)
      } catch (error) { showError(error) }
      finally { saving = false; get('shiftRelease').disabled = false }
    }
    
    const taskControls = document.createElement('div')
    taskControls.innerHTML = '<hr><div id="engineTask"></div><div class="controls"><button class="hb" id="taskAccepted" hidden>Результат устраивает</button><button class="hb" id="taskRework" hidden>Нужна переделка</button><a href="/performance?days=7" target="_blank" rel="noopener">Неделя системы</a></div><small id="taskFeedbackStatus"></small>'
    get('codexBar').append(taskControls)
    for (const [id, feedback] of [['taskAccepted', 'accepted'], ['taskRework', 'rework']]) get(id).onclick = async () => {
      try { await request('/task/feedback', { taskId: current.task?.task_id, feedback }); get('taskFeedbackStatus').textContent = 'Оценка сохранена в летописи' } catch (error) { showError(error) }
    }
    get('engineOpen').onclick = () => request('/engine/open', { engine: get('engineChoice').value }).catch(showError)
    for (const engine of ['claude']) get('engineClaudeLogin').onclick = async () => {
      try {
        const update = value => {
          get('engineLogin').hidden = false; get('engineLogin').textContent = value.error || value.text || 'Открываю вход…'
          const link = value.text?.match(/https:\/\/[^\s<>"\x1b]+/g)?.find(url => /(?:claude|anthropic)\./i.test(url))
          get('engineAuthLink').hidden = !link
          if (link) get('engineAuthLink').href = link
        }
        update(await request('/engine/login', { engine }))
        clearInterval(timer)
        timer = setInterval(async () => {
          try { const value = await request('/engine/login-status', { engine }); update(value); if (!value.running) clearInterval(timer) } catch (error) { clearInterval(timer); showError(error) }
        }, 2000)
      } catch (error) { showError(error) }
    }
  }
  window.renderEngine = p => {
    if (!p) return
    initialize(); current = p
    if (p.workspace) window.updateWorkspaceUI?.(p.workspace, !!p.busy)
    const engine = p.provider, name = names[engine] || engine, codex = engine === 'codex'
    const task = p.task, model = task?.model
    const modelName = typeof model === 'string' ? model : model ? [model.providerID, model.id].filter(Boolean).join(' / ') : ''
    const requested = task?.requested_model
    const requestedName = typeof requested === 'string' ? requested : requested ? [requested.providerID, requested.id].filter(Boolean).join(' / ') : ''
    const routeLine = task?.route?.executor ? (task.route.source === 'user' ? ' · назначено тобой: ' : ' · маршрут выбрала Джинни: ') + task.route.executor + ' · ' + task.route.reason : ''
    get('engineTask').textContent = task ? (task.status === 'running' ? 'Сейчас: ' : 'Последняя задача: ') + task.title + routeLine + (modelName ? ' · ' + modelName : requestedName ? ' · запрошена ' + requestedName : '') : 'Измерения появятся после следующей задачи'
    for (const id of ['taskAccepted', 'taskRework']) get(id).hidden = !task || task.status === 'running'
    if (get('codexMenu')) get('codexMenu').hidden = true
    const direct = engine === 'direct'
    get('directEngineControls').hidden = !direct
    get('legacyEngineControls').hidden = direct
    if (!direct) paintComposerEngine(null)
    if (direct) {
      const executor = typeof p.executor === 'string' ? p.executor : p.executor?.engine
      const actual = names[executor] || executor || 'ожидание'
      const mode = p.selection?.mode || 'auto'
      if (!get('directEngineControls').contains(document.activeElement) && !saving) get('executorChoice').value = mode
      const order = (p.selection?.autoOrder || []).map(id => names[id] || id).join(' → ')
      const autoLabel = 'Авто' + (order ? ' · ' + order : ' · по доступности')
      get('executorChoice').querySelector('option[value="auto"]').textContent = autoLabel
      const selected = mode === 'auto' ? 'не закреплена (' + autoLabel + ')' : names[mode] || mode
      get('executorSelection').textContent = 'Главная нейросеть: ' + selected + '. ' + (p.busy ? 'Сейчас отвечает: ' + actual + '. Изменения применяются после текущего ответа.' : 'Активного хода нет.') + (p.waiting ? ' · ' + p.waiting : '')
      renderExecutorModels(p)
      paintComposerEngine(p)
      // 
      const short = value => String(value).replace(/ Code$/, '')
      const activeLeadCodex = mode === 'codex' && p.codexAccounts?.multi ? (p.codexAccounts.accounts || []).find(a => a.active) : null
      const activeLeadNick = activeLeadCodex ? codexAccountTitle(activeLeadCodex) : ''
      const main = mode === 'auto' ? 'авто' : short(names[mode] || mode) + (activeLeadNick ? ' (' + activeLeadNick + ')' : '')
      // Проект стоит справа на той же строке отдельным полем (resurs.js, #projectName) — пользователь .
      get('providerName').textContent = 'Главная: ' + main + (p.busy && short(actual) !== main ? ' · сейчас: ' + short(actual) : '')
      get('q').placeholder = 'Напиши Джинни'
      get('tLink').textContent = ''; get('tLink').hidden = true
      const queued = typeof p.queued === 'number' ? p.queued : typeof p.queueLength === 'number' ? p.queueLength : null
      // Чужая смена — не повод молчать: показываем, кто держит папку и что этот ход читает без записи.
      const holder = p.writer
      const shiftText = [p.waiting || '', holder
        ? (p.readOnly ? 'Папка занята: ' : 'Папку держит ') + (holder.agent || '?') + (holder.session ? ' · ' + holder.session : '')
          + (holder.acquired_at ? ' с ' + new Date(holder.acquired_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '')
        : ''].filter(Boolean).join(' ')
      if (shiftText) get('engineShift').textContent = shiftText
      const state = p.core?.status
      get('codexStatus').textContent = (p.error ? 'Требуется внимание' : p.busy ? actual + ' выполняет задачу' : 'Текущий исполнитель: ' + actual) + (state ? ' · ' + state : '') + (queued !== null ? ' · в очереди: ' + queued : '')
      const error = [p.error, p.login?.error].filter(Boolean).join('\n')
      get('codexError').hidden = !error; get('codexError').textContent = error
      for (const id of ['codexLogin', 'codexDevice']) get(id).hidden = true
      get('codexLogin').disabled = !!p.login?.running; get('codexDevice').disabled = !!p.login?.running
      get('codexCheck').hidden = false; get('codexCheck').textContent = 'Проверить связь'
      get('codexRetry').hidden = !p.paused; get('codexRetry').disabled = !!p.busy
      get('codexRetry').textContent = 'Сверить состояние'
      const text = p.login?.text || ''
      get('codexLoginText').hidden = !text; get('codexLoginText').textContent = text
      get('codexLoginLink').hidden = true
      return
    }
    if (document.activeElement !== get('engineChoice')) get('engineChoice').value = engine
    get('providerName').textContent = 'работает на ' + name
    get('q').placeholder = name ? 'Напиши Джинни — сообщение уйдёт в твою сессию ' + name : 'Напиши Джинни'
    get('tLink').textContent = ''; get('tLink').hidden = true
    const resume = p.autoResumeAt ? ' · авто-возврат в ' + new Date(p.autoResumeAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : ''
    get('codexStatus').textContent = (engine === 'claude' ? 'Канал Claude Code' : !p.installed ? name + ' недоступен' : !p.authenticated ? 'Нужен вход в ' + name : p.error ? 'Требуется внимание' : p.busy ? name + ' работает' : name + ' готова к работе') + resume
    get('codexLogin').hidden = !codex; get('codexDevice').hidden = !codex
    get('codexLogin').disabled = !!p.login?.running; get('codexDevice').disabled = !!p.login?.running
    get('codexCheck').hidden = engine === 'claude'; get('codexCheck').textContent = 'Проверить связь'
    get('codexRetry').hidden = !p.paused; get('codexRetry').disabled = p.busy
    get('codexRetry').textContent = p.core ? 'Сверить состояние' : 'Повторить'
    const text = p.login?.text || ''; get('codexLoginText').hidden = !text; get('codexLoginText').textContent = text
    const link = codex && text.match(/https:\/\/(?:[\w-]+\.)*(?:openai\.com|chatgpt\.com)\/[\w/?=&.%-]*/i)?.[0]
    get('codexLoginLink').hidden = !link; if (link) get('codexLoginLink').href = link
    const error = [p.error, p.login?.error].filter(Boolean).join('\n'); get('codexError').hidden = !error; get('codexError').textContent = error
    get('enginePhone').hidden = !p.phoneURL; if (p.phoneURL) get('enginePhone').href = p.phoneURL
    const connections = (p.integrations || []).map(item => item.name + ': ' + (item.connections?.length ? item.connections.map(connection => connection.status === 'needs_auth' ? 'нужен вход' : connection.status || 'подключено').join(', ') : 'не подключено'))
    get('engineConnections').textContent = connections.join(' · ')
  }

  // Выбор нейросети и модели в поле ввода — та же шторка, что в Android:
  // кнопка показывает закреплённую сеть, внутри — сеть → её модели → глубина рассуждений.
  const isUserInterface=()=>typeof document!=='undefined'&&document.documentElement?.dataset?.interface==='user'
  const NET_ROWS=[['auto','Авто'],['claude','Claude'],['codex','Codex'],['deepseek','DeepSeek'],['antigravity','Antigravity'],['tokenator','Агрегатор']]
  const netTitle=id=>id==='tokenator'&&isUserInterface()?'OpenRouter / Агрегатор':(NET_ROWS.find(row=>row[0]===id)||[,''])[1]
  let sheet=null,sheetNet=null,sheetProvider=null,sheetStatus='',accountEngine='codex',pendingCodexAccount=null,pendingModel=null,modelScrollTop=0
  const codexLogins=new Map()
  window.codexAccountLoginFeedback=account=>{
    const local=codexLogins.get(account.id)
    if(local?.pending)return {busy:true,message:'Открываю ChatGPT в браузере…'}
    if(account.login?.running){
      const link=account.login.link;
      if(typeof link==='string'&&/^https:\/\/(?:[\w-]+\.)*(?:openai\.com|chatgpt\.com)\//i.test(link)){
        return {busy:false,link,message:'Заверши вход в ChatGPT в браузере.'};
      }
      return {busy:true,message:'Готовлю страницу входа в ChatGPT…'};
    }
    const error=local?.error||account.login?.error||'';
    return {busy:false,message:error==='Вход завершился с кодом null'?'Вход прерван. Его можно начать заново.':error};
  }
  const catalogRow=id=>catalog.find(row=>row.id===id)||null
  function modelOf(executor){const row=catalogRow(executor);return row?.model||''}
  function resolveCatalogModel(executor,value){
    const raw=String(value||'')
    const list=catalogRow(executor)?.models||[]
    const exact=list.find(model=>model.value===raw)
    if(exact)return {item:exact,value:exact.value,depth:''}
    if(executor==='antigravity'){
      const variantMatch=/^(.+)-(low|medium|high|xhigh)$/.exec(raw)
      if(variantMatch){
        const base=list.find(model=>model.value===variantMatch[1])
        if(base)return {item:base,value:base.value,depth:variantMatch[2]}
      }
      const byVariant=list.find(model=>Object.values(model.variants||{}).includes(raw))
      if(byVariant){
        const entry=Object.entries(byVariant.variants||{}).find(([,id])=>id===raw)
        return {item:byVariant,value:byVariant.value,depth:entry?.[0]||''}
      }
    }
    return {item:null,value:raw,depth:''}
  }
  function modelLabel(executor,value){const resolved=resolveCatalogModel(executor,value);const raw=resolved.item?.label||resolved.value;return isUserInterface()?String(raw).replace(/^Агрегатор · /,'Агрегатор · '):raw}
  function chosenNet(p){
    const mode=p?.selection?.mode||'auto'
    if(mode==='claude'&&String(modelOf('claude')).startsWith('tokenator:'))return 'tokenator'
    return NET_ROWS.some(row=>row[0]===mode)?mode:'auto'
  }
  function effectiveModel(net,rawModel,models){
    const tok=net==='tokenator',list=Array.isArray(models)?models:[]
    const valid=list.filter(item=>String(item.value).startsWith('tokenator:')===tok)
    if(rawModel&&String(rawModel).startsWith('tokenator:')===tok)return rawModel
    if(net==='antigravity'){const argon=valid.find(item=>item.value==='gemini-4-argon'||item.value==='gemini-4-argon-medium');if(argon)return argon.value}
    return valid[0]?.value||''
  }
  function effectiveDepth(levels,rawDepth){
    if(!Array.isArray(levels)||!levels.length)return ''
    if(rawDepth&&levels.includes(rawDepth))return rawDepth
    return levels.includes('medium')?'medium':levels[0]
  }
  function netNote(id){
    if(id==='auto')return (sheetProvider?.selection?.autoOrder||[]).map(netTitle).filter(Boolean).join(' → ') || 'Выбирает доступную нейросеть'
    if(id==='tokenator'){
      const raw=String(modelOf('claude')).startsWith('tokenator:')?modelOf('claude'):modelOf('tokenator')
      const value=effectiveModel('tokenator',raw,catalogRow('claude')?.models)
      return (isUserInterface()?'Любой агрегатор моделей (OpenRouter и др.)':'Чужие модели через Claude Code')+(value?' · '+modelLabel('claude',value).replace(/^(?:Агрегатор|Агрегатор) · /,'').replace(/ · платно$/,''):'')
    }
    const value=effectiveModel(id,modelOf(id),catalogRow(id)?.models)
    return value?'Модель: '+modelLabel(id,value):''
  }
  function allowedDepths(executor,value){
    const row=catalogRow(executor);if(!row)return []
    if(value){const item=(row.models||[]).find(model=>model.value===value);if(item&&Array.isArray(item.reasoning))return item.reasoning}
    return Array.isArray(row.reasoningOptions)?row.reasoningOptions:[]
  }
  const currentDepth=executor=>catalogRow(executor)?.reasoning||''
  const depthTitle=level=>({low:'Низкий',medium:'Средний',high:'Высокий',xhigh:'Очень высокий',max:'Максимум',ultra:'Ультра'}[level]||level)
  const depthNote=level=>level==='low'?'Быстро и экономно':level==='medium'?'Обычная работа':level==='high'?'Сложные задачи':['xhigh','max','ultra'].includes(level)?'Дольше думает, сильнее расходует лимиты':''
  function firstTokenator(){
    for(const row of [catalogRow('claude'),catalogRow('tokenator')])for(const item of (row?.models||[]))if(String(item.value).startsWith('tokenator:'))return item.value
    return ''
  }
  function codexAccountTitle(acc){
    const nick=String(acc?.nick||'').trim()
    return nick||(acc?.id==='secondary'?'Codex 2':'Codex 1')
  }
  function selectedCodexAccount(p){
    const accounts=p?.codexAccounts
    const wanted=pendingCodexAccount||accounts?.active
    return accounts?.accounts?.find(acc=>acc.id===wanted&&acc.authenticated===true)?.id||null
  }
  function codexResetCountdown(at,now){
    if(!Number.isFinite(at)||at<=now)return '—'
    const minutes=Math.floor((at-now)/60000)
    if(!minutes)return '< 1 мин'
    if(minutes>=1440)return `${Math.floor(minutes/1440)} д ${Math.floor(minutes%1440/60)} ч`
    if(minutes>=60)return `${Math.floor(minutes/60)} ч ${minutes%60} мин`
    return `${minutes} мин`
  }
  function codexAccountNote(acc,now){
    if(acc?.authenticated===false)return 'Нужен вход'
    if(acc?.authenticated!==true)return 'Вход ещё не проверен'
    const windows=Array.isArray(acc.quota?.windows)?acc.quota.windows:[]
    return [['primary','5 ч'],['secondary','Неделя']].map(([id,title])=>{
      const window=windows.find(row=>row?.id===id)
      const used=window?.usedPercent
      const percent=Number.isFinite(used)&&used>=0&&used<=100?Math.round(used)+'%':'—'
      return `${title} · ${percent} · ${codexResetCountdown(window?.resetAt,now)}`
    })
  }
  function paintComposerEngine(p){
    const button=get('bEngine');if(!button)return
    const direct=p?.provider==='direct'
    button.hidden=!direct
    if(!direct)return
    const id=chosenNet(p),executor=id==='tokenator'?'claude':id
    const short=id==='auto'?'Авто':netTitle(id)
    const actual=typeof p.executor==='string'?p.executor:p.executor?.engine
    const active=p.busy&&actual?actual:id
    const activeExecutor=active==='tokenator'?'claude':active
    const taskModel=typeof p.task?.model==='string'?p.task.model:p.task?.model?.id
    const rawModel=p.busy&&taskModel?taskModel:modelOf(activeExecutor)
    const parsedModel=resolveCatalogModel(activeExecutor,rawModel)
    const displayedModel=active==='auto'?'':effectiveModel(active,parsedModel.value,catalogRow(activeExecutor)?.models)
    const labelBase=active==='auto'?'Авто':netTitle(active)
    const activeCodexAcc=active==='codex'&&p.codexAccounts?.multi?(p.codexAccounts.accounts||[]).find(a=>a.active):null
    const activeCodexNick=activeCodexAcc?codexAccountTitle(activeCodexAcc):''
    const label=activeCodexNick?`${labelBase} (${activeCodexNick})`:labelBase
    const depth=active==='tokenator'||active==='auto'?'':effectiveDepth(allowedDepths(activeExecutor,displayedModel||null),parsedModel.depth||currentDepth(activeExecutor))
    const fullName=[label,displayedModel?modelLabel(activeExecutor,displayedModel):'',depth?depthTitle(depth):''].filter(Boolean).join(' · ')
    button.textContent=fullName+' ▾'
    button.setAttribute('aria-label','Сейчас: '+fullName+'. Выбрать нейросеть и модель')
    button.setAttribute?.('data-pinned',id==='auto'?'0':'1')
    button.dataset.network=active
    button.title=(p.busy?'Сейчас отвечает: ':'Выбрана: ')+fullName+(active!==id?' · Следующий ответ: '+short:'')+'. Нажми, чтобы изменить выбор.'
    if(sheet?.open&&!saving){sheetProvider=p;if(!document.activeElement?.matches?.('[data-codex-nick]'))renderSheet()}
  }
  function rowHtml(title,note,mark,attrs,brandId){
    const notes=(Array.isArray(note)?note:[note]).filter(Boolean).map(text=>'<small>'+esc(text)+'</small>').join('')
    return '<button type="button" class="es-row'+(mark==='tick'?' active':'')+'" '+attrs+'>'+(brandId?'<span class="es-ico" data-net="'+esc(brandId)+'">'+netLogoSvg(brandId)+'</span>':'')+
      '<span class="es-text"><b>'+esc(title)+'</b>'+notes+'</span>'+
      (mark==='tick'?'<span class="es-tick">✓</span>':mark==='arrow'?'<span class="es-arrow">›</span>':'')+'</button>'
  }
  function makeSheet(){
    if(sheet)return sheet
    sheet=document.createElement('dialog');sheet.id='engineSheet';sheet.className='engine-sheet'
    sheet.setAttribute('aria-labelledby','engineSheetTitle')
    sheet.innerHTML='<div class="es-head"><button type="button" id="esBack" aria-label="Назад" hidden>‹</button><h2 id="engineSheetTitle">Нейросеть и модель</h2><button type="button" id="esClose" aria-label="Закрыть">✕</button></div><div class="es-body" id="esBody"></div><p class="es-note" id="esNote" role="status" hidden></p>'
    document.body.append(sheet)
    sheet.querySelector('#esClose').onclick=()=>sheet.close()
    sheet.querySelector('#esBack').onclick=backSheet
    sheet.addEventListener('cancel',event=>{if(saving||pendingModel){event.preventDefault();backSheet()}})
    sheet.addEventListener('close',()=>{if(!sheet.open){sheetNet=null;pendingCodexAccount=null;pendingModel=null;sheetStatus=''}})
    return sheet
  }
  function codexAccountsHTML(p){
    const accounts=p.codexAccounts?.accounts||[];
    const cards=accounts.map(acc=>{
      const id=esc(acc.id),number=acc.id==='primary'?1:2;
      const name=esc(acc.nick||'Codex '+number);
      const login=window.codexAccountLoginFeedback(acc);
      const twin=acc.duplicateOf?(accounts.find(item=>item.id===acc.duplicateOf)?.nick||acc.duplicateOf):'';
      const metadata=[acc.authenticated===false?'Нужен вход':acc.authenticated===true?'Вход выполнен':'Вход ещё не проверен',
        twin?`Тот же аккаунт, что и «${twin}», — второго лимита не даёт`:'',acc.email||acc.planType].filter(Boolean).join(' · ');
      return `<section class="es-account" aria-label="${name}">
       <div class="es-account-title"><strong>${name}</strong>${acc.active&&p.selection?.mode==='codex'?'<span class="es-account-label">Сейчас используется</span>':acc.active&&p.selection?.mode==='auto'?'<span class="es-account-label">Аккаунт для «Авто»</span>':''}</div>
       <div class="es-account-meta">${esc(metadata)}</div>
       ${acc.authenticated===false||twin?'':helperQuotaMeters(helperQuotaRows(acc.quota))}
       <label class="es-account-label" for="es-account-nick-${id}">Название аккаунта</label>
       <div class="es-account-row"><input id="es-account-nick-${id}" type="text" maxlength="32" data-codex-nick="${id}" value="${esc(acc.nick||'')}" placeholder="Codex ${number}"><button type="button" data-codex-save="${id}">Сохранить</button></div>
       <div class="es-account-actions">
        <button type="button" data-codex-select="${id}" ${acc.authenticated!==true?'disabled':''}>Выбрать модель</button>
        <button type="button" ${acc.authenticated===true&&!login.link?'':'class="helper-primary"'} data-codex-login="${id}" ${twin?'data-codex-fresh="1"':''} ${login.busy?'disabled':''}>${login.link?'Открыть вход':login.busy?'Готовлю вход…':twin?'Войти в другой аккаунт':acc.authenticated===true?'Войти заново':'Войти через ChatGPT'}</button>
        ${accounts.length>1?`<button type="button" data-codex-disconnect="${id}" ${acc.login?.running?'disabled':''}>Отключить</button>`:''}
       </div>
       ${login.message?`<div class="es-account-meta" role="status">${esc(login.message)}</div>`:''}</section>`;
    });
    cards.push('<div class="es-account-actions"><button type="button" data-codex-act="probe">Обновить статус входа и лимиты</button></div>');
    return cards.join('');
  }
  function providerAccountsHTML(p){
    if(accountEngine==='codex'){
      if(!p.codexAccounts)return '<div class="es-account-meta">Жду данные об аккаунтах Codex с компьютера.</div>';
      const add=p.codexAccounts.multi?'':'<div class="es-account-actions"><button type="button" class="helper-primary" data-codex-act="add">+ Подключить аккаунт</button></div>';
      const autoHint=p.codexAccounts.multi?'<p class="es-account-meta">В режиме «Авто» Codex при исчерпании лимита проверяет второй аккаунт перед переходом к следующей нейросети.</p>':'';
      return add+autoHint+codexAccountsHTML(p)+`<details class="es-account" data-chrome-panel ${chromeOpen?'open':''}>
        <summary><strong>Браузер Chrome</strong></summary>
        <p class="es-account-meta" data-chrome-status role="status"></p>
        <p class="es-account-meta" data-chrome-hint>В расширении «AllY — вкладка Chrome» можно один раз подключить все сайты текущего профиля.</p>
        <div class="es-account-actions"><button type="button" data-chrome-action="invite">Получить код</button>
          <button type="button" data-chrome-action="disconnect" hidden>Остановить доступ AllY</button></div>
        ${chromeCode?`<label class="es-account-label">Одноразовый код на 2 минуты <input data-chrome-code readonly value="${esc(chromeCode)}"></label>`:''}
        ${document.documentElement?.dataset.client==='true'?'<p class="es-account-meta">Установка расширения: открой chrome://extensions, включи режим разработчика и выбери «Загрузить распакованное расширение». Укажи папку chrome в папке AllY.</p>':''}
      </details>`;
    }
    const observation=(p.availability||[]).find(item=>item.executor===accountEngine)?.observation;
    const status=accountEngine==='tokenator'?(aggregatorResource?.configured?'Ключ настроен':'Статус ключа смотри в настройках'):
      observation?.auth==='authenticated'?'Вход выполнен':observation?.auth==='required'?'Нужен вход':'Вход ещё не проверен';
    const content=accountEngine==='deepseek'?helperBalanceHTML(helperResource||{helpers:p.helpers||[]},{account:true,loading:helperResourceLoading,failed:helperResourceFailed}):
      accountEngine==='tokenator'?'<div class="es-account-meta">Баланс и лимиты не передаются в Джинни.</div>':
      accountEngine==='qoder'?'<div class="es-account-meta">Лимиты недоступны в Джинни.</div>':
      helperQuotaMeters(helperQuotaRows(observation?.quota,accountEngine));
    const action=accountEngine==='tokenator'?'Настроить ключ':observation?.auth==='authenticated'?'Настроить вход':'+ Подключить аккаунт';
    return `<section class="es-account"><div class="es-account-title"><strong>${esc(status)}</strong></div>${content}
      <div class="es-account-actions"><button type="button" data-provider-setup>${esc(action)}</button></div></section>`;
  }
  function paintChrome() {
    const panel=sheet?.querySelector('[data-chrome-panel]');
    if(!panel)return;
    const status=chromeProfile?(chromeConnected?'Подключены все сайты профиля':'Профиль сохранён. Жду связи с Chrome.'):
      chromeOrigin?`Доступ AllY к вкладке ${chromeOrigin}`:'Доступ AllY к Chrome отключён';
    const statusLine=panel.querySelector('[data-chrome-status]');
    if(statusLine.textContent!==(chromeNote||status))statusLine.textContent=chromeNote||status;
    panel.querySelector('[data-chrome-hint]').hidden=chromeProfile;
    panel.querySelector('[data-chrome-action="invite"]').hidden=chromeProfile;
    panel.querySelector('[data-chrome-action="disconnect"]').hidden=!chromeOrigin&&!chromeProfile;
  }
  async function chromeAction(action) {
    if(chromeRequest)return;
    chromeRequest=true;
    try {
      const result=await request('/api/chrome/owner',{action});
      const oldOrigin=chromeOrigin;
      chromeOrigin=result.origin;
      chromeProfile=result.profile===true;
      chromeConnected=result.connected===true;
      const codeClosed=Boolean(chromeCode&&action==='status'&&!result.awaitingCode);
      if(action==='invite') {chromeCode=result.code;chromeNote='Вставь этот код в расширение.';}
      else if(action==='disconnect') {chromeCode='';chromeNote='Доступ остановлен. Вкладкой снова управляешь ты.';}
      else if(codeClosed||oldOrigin!==chromeOrigin||!chromeCode) {chromeCode='';chromeNote='';}
      if(action!=='status'||oldOrigin!==chromeOrigin||codeClosed) {
        if(sheet?.open&&sheetNet==='accounts'&&accountEngine==='codex')renderSheet();
        sheet?.querySelector('[data-chrome-code]')?.select();
      }
    }catch(error){chromeNote=error.message||'Не удалось связаться с AllY.';}
    finally{chromeRequest=false;paintChrome();}
  }
  setInterval(()=>{if(sheet?.open&&sheet.querySelector('[data-chrome-panel][open]'))void chromeAction('status');},1500);
  window.startCodexAccountLogin=async (id,fresh=false)=>{
    const account=current?.codexAccounts?.accounts?.find(item=>item.id===id);
    if(!account)return;
    const feedback=window.codexAccountLoginFeedback(account);
    if(feedback.link){
      window.open(feedback.link,'_blank','noopener,noreferrer');
      return;
    }
    if(feedback.busy)return;
    const refresh=()=>{
      if(sheet?.open&&sheetNet==='accounts')renderSheet();
      if(typeof renderZamer==='function')renderZamer();
    };
    codexLogins.set(id,{pending:true});
    refresh();
    try{
      // The CLI opens the default browser. Opening its printed URL here would create a second tab.
      const response=await request('/codex/accounts',fresh?{action:'login',id,fresh:true}:{action:'login',id});
      codexLogins.delete(id);
      const provider=response.provider||response;
      if(typeof renderProvider==='function')renderProvider(provider);
      else window.renderEngine(provider);
    }catch(error){
      codexLogins.set(id,{error:error.message||'Не удалось открыть вход в ChatGPT. Попробуй ещё раз.'});
    }finally{
      refresh();
    }
  }
  async function runCodexAcc(payload){
    if(saving)return;
    saving=true;sheetStatus='';
    try{
      const response=await request('/codex/accounts',payload);
      sheetProvider=response.status||response.provider||response;
      if(payload.action==='rename'&&sheet?.open&&sheetNet==='accounts'){
        const field=sheet.querySelector(`[data-codex-nick="${payload.id}"]`);
        if(field?.value===payload.nick)field.value=field.defaultValue;
      }
      if(typeof renderProvider==='function')renderProvider(sheetProvider);
      else window.renderEngine(sheetProvider);
    }catch(error){sheetStatus=error.message||'Не удалось обновить аккаунты Codex'}
    finally{
      saving=false;
      if(sheet?.open){
        renderSheet();
        if(sheetNet==='accounts'&&payload.action==='rename'){
          const field=[...sheet.querySelectorAll('[data-codex-nick]')].find(node=>node.dataset.codexNick===payload.id);
          if(field){if(sheetStatus)field.value=payload.nick;field.focus()}
        }
      }
    }
  }

  function backSheet(){
    if(saving)return
    const model=pendingModel
    pendingModel=null;sheetStatus=''
    if(!model){sheetNet=null;pendingCodexAccount=null}
    renderSheet()
    if(model){
      sheet.querySelector('#esBody').scrollTop=modelScrollTop
      sheet.querySelector(`[data-model="${CSS.escape(model.value)}"]`)?.focus({preventScroll:true})
    }
  }
  function renderSheet(){
    if(!sheet||!sheetProvider)return
    const p=sheetProvider,chosen=chosenNet(p),body=sheet.querySelector('#esBody'),note=sheet.querySelector('#esNote')
    const multiCodex=sheetNet==='codex'&&p.codexAccounts?.multi
    if(multiCodex && pendingCodexAccount && !selectedCodexAccount(p)) {pendingCodexAccount=null;pendingModel=null}
    const codexSelection=multiCodex?selectedCodexAccount(p):null
    const accountsOnly=sheetNet==='accounts';
    const drafts=accountsOnly?[...body.querySelectorAll('[data-codex-nick]')].filter(input=>input.value!==input.defaultValue):[];
    sheet.classList.toggle('codex-accounts',accountsOnly)
    sheet.querySelector('#esBack').hidden=sheetNet===null||accountsOnly
    sheet.querySelector('#engineSheetTitle').textContent=accountsOnly?'Аккаунты · '+(accountEngine==='qoder'?'Qoder':netTitle(accountEngine)):pendingModel?(pendingModel.label||pendingModel.value):sheetNet?netTitle(sheetNet):'Нейросеть и модель'
    const focusedDepth=body.contains(document.activeElement)?document.activeElement.dataset.depth:null
    const list=[]
    if(accountsOnly)list.push(providerAccountsHTML(p))
    else if(sheetNet===null){
      for(const [id] of NET_ROWS.filter(([id])=>id!=='tokenator'))list.push(rowHtml(netTitle(id),id==='auto'?netNote(id):'',id===chosen?'tick':id==='auto'?'':'arrow','data-net="'+id+'" aria-pressed="'+(id===chosen)+'"',id))
      list.push(rowHtml('Подключить нейросети','','arrow','data-onboard="1"'))
    }else{
      const net=sheetNet,executor=net==='tokenator'?'claude':net,tok=net==='tokenator'
      if(pendingModel){
        const levels=allowedDepths(executor,pendingModel.value)
        const chosenDepth=effectiveDepth(levels,currentDepth(executor))
        list.push('<section aria-labelledby="esDepthTitle"><div class="es-sec" id="esDepthTitle">Уровень рассуждений</div>')
        for(const level of levels)list.push(rowHtml(depthTitle(level),'',chosenDepth===level?'tick':'',
          'data-depth="'+esc(level)+'"'+(saving?' disabled':'')))
        list.push('</section>')
      }else{
        if(multiCodex){
          const now=Date.now()
          list.push('<section class="es-lead-accounts" aria-label="Аккаунты Codex"><strong>Аккаунты Codex</strong>'+
            (codexSelection?'':'<p>Выбери аккаунт</p>')+'<div class="es-account-options">')
          for(const acc of (p.codexAccounts.accounts||[])){
            if(acc.id!=='primary'&&acc.id!=='secondary')continue
            const selected=acc.id===codexSelection
            const disabled=acc.authenticated!==true||saving
            list.push(rowHtml(codexAccountTitle(acc),codexAccountNote(acc,now),selected?'tick':'',
              `data-codex-lead="${esc(acc.id)}" aria-pressed="${selected}"${disabled?' disabled':''}`))
          }
          list.push('</div></section>')
        }
        if(net==='codex')list.push(rowHtml('Аккаунты Codex','Вход, лимиты и вкладка Chrome','arrow','data-codex-lead-setup="1"'))
        const models=(catalogRow(executor)?.models||[]).filter(item=>String(item.value).startsWith('tokenator:')===tok)
        const current=effectiveModel(net,modelOf(executor),models)
        list.push('<section aria-labelledby="esModelTitle"><div class="es-sec" id="esModelTitle">Модель</div>')
        if(!models.length)list.push('<div class="es-sec">Список моделей придёт с компьютера после обновления связи.</div>')
        const modelDisabled=saving||(multiCodex&&!codexSelection)
        for(const item of models)list.push(rowHtml(item.label||item.value,'',item.value===current?'tick':'',
          'data-model="'+esc(item.value)+'"'+(modelDisabled?' disabled':'')))
        list.push('</section>')
      }
    }
    body.innerHTML=list.join('')
    const chromePanel=body.querySelector('[data-chrome-panel]');
    if(chromePanel) {
      chromePanel.ontoggle=()=>{
        chromeOpen=chromePanel.open;
        if(chromeOpen)void chromeAction('status');
      };
      for(const button of chromePanel.querySelectorAll('[data-chrome-action]')) {
        button.onclick=()=>chromeAction(button.dataset.chromeAction);
      }
      paintChrome();
    }
    if(focusedDepth)body.querySelector(`[data-depth="${CSS.escape(focusedDepth)}"]`)?.focus({preventScroll:true})
    for(const draft of drafts){
      const field=body.querySelector(`[data-codex-nick="${draft.dataset.codexNick}"]`);
      if(field)field.value=draft.value;
    }
    body.querySelectorAll('button[data-net]').forEach(node=>node.onclick=()=>pickNet(node.dataset.net))
    body.querySelectorAll('[data-onboard]').forEach(node=>node.onclick=()=>{sheet.close();window.openAllYOnboarding?.()})
    body.querySelectorAll('[data-provider-setup]').forEach(node=>node.onclick=()=>{sheet.close();window.openAllYOnboarding?.(accountEngine==='tokenator'?'aggregator':accountEngine)})
    body.querySelectorAll('[data-helper-refresh]').forEach(node=>node.onclick=async()=>{
      if(node.disabled)return;
      node.disabled=true;
      node.textContent='Обновляю…';
      await refreshHelperResource(true);
      if(sheet?.open&&sheetNet==='accounts')renderSheet();
    })
    body.querySelectorAll('[data-model]').forEach(node=>node.onclick=()=>pickModel(node.dataset.model))
    body.querySelectorAll('[data-depth]').forEach(node=>node.onclick=()=>commitModel(pendingModel.value,node.dataset.depth))
    body.querySelectorAll('[data-codex-lead]').forEach(node=>node.onclick=()=>stageCodexAccount(node.dataset.codexLead))
    body.querySelector('[data-codex-lead-setup]')?.addEventListener('click',()=>window.openProviderAccounts('codex'))
    body.querySelectorAll('[data-codex-act]').forEach(n=>n.onclick=()=>runCodexAcc({action:n.dataset.codexAct}))
    body.querySelectorAll('[data-codex-select]').forEach(node=>node.onclick=()=>stageCodexAccount(node.dataset.codexSelect))
    body.querySelectorAll('[data-codex-disconnect]').forEach(n=>n.onclick=()=>runCodexAcc({action:'disconnect',id:n.dataset.codexDisconnect}))
    body.querySelectorAll('[data-codex-login]').forEach(n=>n.onclick=()=>window.startCodexAccountLogin(n.dataset.codexLogin,n.dataset.codexFresh==='1'))
    body.querySelectorAll('[data-codex-save]').forEach(n=>n.onclick=()=>{
      const inp=body.querySelector(`[data-codex-nick="${n.dataset.codexSave}"]`)
      runCodexAcc({action:'rename',id:n.dataset.codexSave,nick:inp?.value||''})
    })
    body.querySelectorAll('[data-codex-nick]').forEach(inp=>inp.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();runCodexAcc({action:'rename',id:inp.dataset.codexNick,nick:inp.value})}})
    note.hidden=!sheetStatus
    note.textContent=sheetStatus
    note.classList.toggle('err',!!sheetStatus)
  }
  async function saveSheet(body,accountId=null){
    if(saving)return false
    saving=true;sheetStatus=''
    try{
      const value=accountId
        ? await request('/codex/accounts',{action:'select-model',id:accountId,executorSettings:body.executorSettings})
        : await request('/engine/settings',body)
      if(accountId && (value.provider?.codexAccounts?.active!==accountId || value.provider?.selection?.mode!=='codex' ||
          value.provider?.executorSettings?.codex?.model!==body.executorSettings.codex.model)){
        throw new Error('Подтверждение выбора Codex не получено')
      }
      // Release the guard before repainting: otherwise the panel select and the model lists stay on the old value.
      saving=false
      sheetProvider=value.status||value.provider||value
      if(accountId&&typeof renderProvider==='function')renderProvider(sheetProvider)
      else window.renderEngine(sheetProvider)
      return true
    }catch(error){saving=false;sheetStatus='Не сохранилось: '+(error.message||'нет связи');renderSheet();return false}
  }
  function stageCodexAccount(id){
    if(!sheetProvider||saving)return
    if(!sheetProvider.codexAccounts?.accounts?.some(acc=>acc.id===id&&acc.authenticated===true))return
    sheetNet='codex';pendingCodexAccount=id===sheetProvider.codexAccounts.active?null:id;pendingModel=null;sheetStatus='';renderSheet();positionSheet()
    const focusTarget=sheet.querySelector('[data-codex-lead][aria-pressed="true"]')||sheet.querySelector('[data-model]')
    focusTarget?.focus({preventScroll:true})
  }
  async function pickNet(id){
    if(!sheetProvider)return
    if(saving)return
    if(id==='auto'){
      if(await saveSheet({mode:'auto'}))sheet.querySelector('button[data-net="auto"]')?.focus({preventScroll:true})
      return
    }
    sheetNet=id;pendingCodexAccount=null;pendingModel=null;sheetStatus='';renderSheet()
  }
  function pickModel(value){
    if(!sheetProvider||!sheetNet||saving)return
    const executor=sheetNet==='tokenator'?'claude':sheetNet
    if(!allowedDepths(executor,value).length){void commitModel(value,null);return}
    const model=(catalogRow(executor)?.models||[]).find(item=>item.value===value)
    if(!model)return
    const body=sheet.querySelector('#esBody')
    pendingModel=model;modelScrollTop=body.scrollTop;sheetStatus=''
    renderSheet();body.scrollTop=0
    body.querySelector('[data-depth]')?.focus({preventScroll:true})
  }
  async function commitModel(value,reasoning){
    if(!sheetProvider||!sheetNet||saving)return
    const net=sheetNet,executor=net==='tokenator'?'claude':net,edit={model:value||null,reasoning}
    const multiCodex=net==='codex'&&sheetProvider.codexAccounts?.multi
    const account=multiCodex?selectedCodexAccount(sheetProvider):null
    if(multiCodex&&!account)return
    const settings={[executor]:edit}
    if(net==='tokenator'&&value)settings.tokenator={model:value}
    const body={executorSettings:settings}
    if((sheetProvider.selection?.mode||'auto')!==executor)body.mode=executor
    if(await saveSheet(body,account)){sheet.close();get('q').focus({preventScroll:true})}
  }
  function positionSheet(){
    if(!sheet)return
    if(sheetNet==='accounts'){
      Object.assign(sheet.style,{position:'fixed',inset:'0',margin:'auto',width:'min(480px, calc(100vw - 24px))',maxHeight:'min(650px, calc(100dvh - 24px))'})
      return
    }
    const btn=get('bEngine');if(!btn)return
    if(window.innerWidth<=432){
      Object.assign(sheet.style,{position:'fixed',inset:'auto 12px 12px',margin:'0',width:'auto',maxHeight:'min(520px, calc(100dvh - 24px))'})
      return
    }
    const r=btn.getBoundingClientRect()
    const right=Math.min(window.innerWidth-392,Math.max(12,window.innerWidth-r.right))
    const bottom=Math.max(12,window.innerHeight-r.top+8)
    Object.assign(sheet.style,{position:'fixed',inset:`auto ${right}px ${bottom}px auto`,margin:'0',width:'min(380px, calc(100vw - 24px))',maxHeight:`min(520px, ${Math.max(240,r.top-20)}px)`})
  }
  function openSheet(net=null){
    if(!current||current.provider!=='direct')return
    const dialog=makeSheet()
    if(dialog.open&&net!=='accounts'){dialog.close();return}
    sheetProvider=current;sheetNet=net;pendingCodexAccount=null;pendingModel=null;sheetStatus=''
    renderSheet();positionSheet()
    if(!dialog.open)dialog.showModal()
  }
  window.addEventListener('resize',()=>{if(sheet?.open)positionSheet()})
  document.addEventListener('pointerdown',e=>{if(sheet?.open&&e.target===sheet)sheet.close()})
  get('bEngine').onclick=()=>openSheet()
  window.openProviderAccounts=engine=>{
    if(!['codex','claude','antigravity','deepseek','tokenator','qoder'].includes(engine))return;
    accountEngine=engine;
    openSheet('accounts');
  }
})()

// Browser entry loaded before okno.js. Composer is shared via chat-composer.js.
