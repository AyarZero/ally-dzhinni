// Interactive 4-step Quick-Start wizard: AI networks, project folders, plugins preview, and devices.
(() => {
  if (typeof document === 'undefined' || !document.createElement) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const DONE_KEY = 'ally-onboarding-v1-done', STATE_KEY = 'ally-onboarding-v2-state', WIDE_KEY = 'ally-onboarding-wide-v1';
  const STEPS = [{ id: 1, title: 'Нейросеть' }, { id: 2, title: 'Проекты' }, { id: 3, title: 'Плагины' }, { id: 4, title: 'Устройства' }];
  const NET_ICONS = { codex: 'Cx', claude: 'Cl', antigravity: 'Ag', deepseek: 'Ds', qoder: 'Qd', aggregator: 'API' };

  const getData = () => (typeof window !== 'undefined' && window.ALLY_ONBOARDING_DATA) || { WIDGETS: [], NETWORKS: [], PLUGINS_PREVIEW: [] };
  const getStore = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const setStore = (key, val) => { try { localStorage.setItem(key, val); } catch {} };

  function loadWizardState() {
    try {
      const raw = JSON.parse(getStore(STATE_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        const s = Number(raw.step);
        return {
          step: s >= 1 && s <= 4 ? s : 1,
          completed: Array.isArray(raw.completed) ? [...new Set(raw.completed.filter(n => n >= 1 && n <= 4))] : [],
          skipped: Array.isArray(raw.skipped) ? [...new Set(raw.skipped.filter(n => n >= 1 && n <= 4))] : [],
          done: raw.done || null
        };
      }
    } catch {}
    return { step: 1, completed: [], skipped: [], done: null };
  }

  let wizard = loadWizardState();
  let dialog = null, step = wizard.step, expandedNet = '', checking = false, wideMode = getStore(WIDE_KEY) === '1';
  let aggState = { configured: false, baseUrl: 'https://openrouter.ai/api', defaultModel: '', keyMask: '' };
  let qoderState = { installed: false, authenticated: false }, loginPolls = new Map(), loginMessages = new Map(), aggTestMsg = '';
  let aggregatorVerified = false, aggregatorModel = '', statusError = '', startError = '', aggDraft = null;
  let wsState = null, wsBusy = false, wsPending = false, wsNotice = '', wsError = false;

  function saveWizardState() {
    wizard.step = step;
    setStore(STATE_KEY, JSON.stringify(wizard));
    if (wizard.done) setStore(DONE_KEY, wizard.done);
  }
  function markStep(num, kind) {
    wizard.completed = wizard.completed.filter(n => n !== num);
    wizard.skipped = wizard.skipped.filter(n => n !== num);
    if (kind === 'completed') wizard.completed.push(num);
    if (kind === 'skipped') wizard.skipped.push(num);
    saveWizardState();
  }

  function netStatus(id) {
    if (id === 'aggregator') {
      if (!aggState.configured) return { cls: 'off', text: 'Нужен ключ', action: 'Настроить ключ' };
      if (!aggregatorVerified) return { cls: 'warn', text: 'Проверь связь', action: 'Проверить' };
      if (netStatus('claude').cls === 'off') return { cls: 'warn', text: 'Нужен Claude CLI', action: 'Подробнее' };
      return { cls: 'ok', text: 'Связь проверена', action: '' };
    }
    if (id === 'qoder') {
      if (qoderState.installed && qoderState.authenticated) return { cls: 'ok', text: 'Вход выполнен', action: '' };
      return qoderState.installed ? { cls: 'warn', text: 'Нужен вход', action: 'Войти' } : { cls: 'off', text: 'Не установлено', action: 'Установить' };
    }
    const p = typeof providerState !== 'undefined' ? providerState : null;
    const obs = (p?.availability || []).find(r => r.executor === id)?.observation;
    if (obs?.service === 'missing' || obs?.service === 'unavailable') return { cls: 'off', text: 'Не установлено', action: 'Установить' };
    if (obs?.service === 'available' && obs.auth === 'authenticated') return { cls: 'ok', text: 'Вход выполнен', action: '' };
    if (obs?.service === 'available') return { cls: 'warn', text: obs.auth === 'unknown' ? 'Проверь вход' : 'Нужен вход', action: id === 'codex' || id === 'claude' ? 'Войти' : 'Подробнее' };
    return { cls: 'off', text: 'Не проверено', action: 'Подробнее' };
  }

  const readyLeads = () => getData().NETWORKS.filter(net => net.id !== 'qoder' && netStatus(net.id).cls === 'ok');

  function injectStyles() {
    if (document.getElementById('onboarding-styles')) return;
    const st = document.createElement('style');
    st.id = 'onboarding-styles';
    st.textContent = `
      .onboarding-dialog{box-sizing:border-box;width:min(860px,calc(100vw - 24px));max-height:92vh;overflow:auto;padding:0;border-radius:16px;border:1px solid var(--line,#403b36);background:var(--bg,#171716);color:var(--ink,#eceae5);box-shadow:0 24px 100px #0009;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;transition:width .2s ease}
      .onboarding-dialog.ob-wide{width:min(1180px,calc(100vw - 24px));max-height:94vh}.onboarding-dialog::backdrop{background:#0009;backdrop-filter:blur(4px)}.onboarding-dialog [hidden]{display:none!important}
      .ob-head{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:12px;padding:12px 18px;border-bottom:1px solid var(--line,#403b36);background:var(--header,#171716)}
      .ob-brand-wrap,.ob-head-actions{display:flex;align-items:center;gap:8px;flex:none}
      .ob-brand{font:700 15px/1 system-ui,sans-serif;letter-spacing:.2em;color:var(--ink,#eceae5)}
      #obTitle{margin:0;font:500 12px/1.2 system-ui,sans-serif;color:var(--dim,#aaa79f);outline:none;white-space:nowrap}
      .ob-expand{min-height:32px;padding:5px 10px;font-size:12px}.ob-expand[aria-pressed="true"]{border-color:var(--accent,#c98569);color:var(--accent,#c98569);background:rgba(var(--accent-rgb,201,133,105),.12)}
      .ob-close{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:9px;border:1px solid var(--line,#403b36);color:var(--dim,#aaa79f)}
      .ob-close:hover{color:var(--ink,#eceae5);border-color:var(--accent,#c98569)}.ob-close:focus-visible,.ob-step-tab:focus-visible,.ob-btn:focus-visible,.ob-ws-row:focus-visible{outline:2px solid var(--accent,#c98569);outline-offset:2px}
      .ob-stepper{display:flex;align-items:center;justify-content:center;gap:3px;flex-wrap:nowrap;min-width:0}
      .ob-step-tab{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border-radius:999px;font:500 12px/1.2 system-ui,sans-serif;color:var(--dim,#aaa79f);white-space:nowrap}
      .ob-step-tab.on{color:var(--ink,#eceae5);background:rgba(var(--accent-rgb,201,133,105),.14)}
      .ob-step-tab b{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;border:1px solid var(--line,#403b36);font:600 11.5px/1 system-ui,sans-serif;flex:none}
      .ob-step-tab.on b{background:var(--accent,#c98569);border-color:var(--accent,#c98569);color:var(--on-accent,#1c1613)}.ob-step-tab.done b{border-color:var(--green,#9fbd9a);color:var(--green,#9fbd9a)}.ob-step-tab.skip b{border-style:dashed;color:var(--amber,#e6b97c)}
      .ob-step-sep{width:8px;height:1px;background:var(--line,#403b36);flex:none}
      .ob-main{padding:24px 26px 22px;max-width:640px;margin:0 auto}.onboarding-dialog.ob-wide .ob-main{max-width:980px}
      .ob-hero{text-align:center;margin-bottom:18px}.ob-hero h3{margin:0 0 6px;font:600 22px/1.25 system-ui,sans-serif;color:var(--ink,#eceae5)}.ob-hero p{margin:0;font:13.5px/1.5 system-ui,sans-serif;color:var(--dim,#aaa79f)}
      .ob-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px;flex-wrap:wrap;font-size:12.5px;color:var(--dim,#aaa79f)}
      .ob-list{margin:0;padding:0;list-style:none;background:var(--surface,#242422);border:1px solid var(--line,#403b36);border-radius:12px;overflow:hidden}
      .ob-row{display:flex;align-items:center;gap:12px;padding:12px 14px;flex-wrap:wrap}.ob-row+.ob-row{border-top:1px solid var(--line,#403b36)}
      .ob-ico{width:34px;height:34px;border-radius:9px;background:var(--surface-raised,#302e29);border:1px solid var(--line,#403b36);display:flex;align-items:center;justify-content:center;font:600 12px/1 system-ui,sans-serif;color:var(--ink,#eceae5);flex:none}.ob-ico.off{color:var(--dim,#aaa79f)}
      .ob-info{flex:1;min-width:170px;display:flex;flex-direction:column;gap:2px}.ob-info strong{font:600 14px/1.3 system-ui,sans-serif;color:var(--ink,#eceae5)}.ob-info small{font:12.5px/1.4 system-ui,sans-serif;color:var(--dim,#aaa79f)}
      .ob-row-end{display:flex;align-items:center;gap:8px;flex:none}
      .ob-badge{font:500 12px/1 system-ui,sans-serif;padding:4px 9px;border-radius:999px;white-space:nowrap}
      .ob-badge.ok{color:var(--green,#9fbd9a);background:color-mix(in srgb,var(--green,#9fbd9a) 13%,transparent)}.ob-badge.warn{color:var(--amber,#e6b97c);background:color-mix(in srgb,var(--amber,#e6b97c) 12%,transparent)}.ob-badge.off{color:var(--dim,#aaa79f);background:color-mix(in srgb,var(--ink,#eceae5) 6%,transparent)}
      .ob-detail{margin-top:12px;border:1px solid var(--line,#403b36);border-radius:12px;padding:16px 18px;background:var(--surface,#242422);font:13.5px/1.6 system-ui,sans-serif;color:var(--dim,#aaa79f)}
      .ob-detail h4{margin:0 0 8px;font:600 15.5px/1.3 system-ui,sans-serif;color:var(--ink,#eceae5)}.ob-detail>p{margin:0 0 10px}
      .ob-meta{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:10px 0 12px}
      .ob-cost{font-size:12px;color:var(--ink,#eceae5);background:var(--surface-raised,#302e29);border:1px solid var(--line,#403b36);border-radius:8px;padding:6px 10px}
      .ob-link{color:var(--accent,#c98569);text-decoration:none;font:500 12.5px/1.3 system-ui,sans-serif}.ob-link:hover{text-decoration:underline}
      .ob-guide{margin:10px 0 12px;padding-left:20px;display:grid;gap:7px;color:var(--ink,#eceae5);font-size:13px;line-height:1.5}
      .ob-tip{margin-top:10px;padding:10px 12px;border-left:2px solid var(--accent,#c98569);border-radius:8px;background:rgba(var(--accent-rgb,201,133,105),.09);font-size:12.5px;color:var(--ink,#eceae5)}
      .ob-step{margin:10px 0}.ob-step small{display:block;color:var(--ink,#eceae5);margin-bottom:5px;font-size:12px}.ob-step .kod{width:100%;box-sizing:border-box}
      .ob-form{display:grid;gap:12px;margin-top:12px}.ob-form label{display:grid;gap:5px;font-size:12.5px;color:var(--ink,#eceae5)}
      .ob-form input,.ob-manual input{width:100%;box-sizing:border-box;padding:9px 11px;border-radius:8px;border:1px solid var(--line,#403b36);background:var(--bg,#171716);color:var(--ink,#eceae5);font:13px system-ui,sans-serif}
      .ob-manual{display:flex;gap:8px;align-items:center;margin-top:12px;flex-wrap:wrap}.ob-manual input{flex:1 1 220px}
      .ob-lead-box,.ob-card-box{margin-top:14px;padding:14px 16px;border:1px solid var(--line,#403b36);border-radius:12px;background:var(--surface,#242422)}
      .ob-lead-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
      .ob-widgets,.ob-plugins{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:10px}
      .ob-wcard{padding:12px 14px;border:1px solid var(--line,#403b36);border-radius:10px;background:var(--surface,#242422)}
      .ob-wcard h4{margin:0 0 6px;font:600 13.5px/1.3 system-ui,sans-serif;color:var(--ink,#eceae5);display:flex;align-items:center;justify-content:space-between;gap:8px}
      .ob-wcard p{margin:0;font:12.5px/1.5 system-ui,sans-serif;color:var(--dim,#aaa79f)}
      .ob-details{margin-top:14px;font-size:13px;color:var(--dim,#aaa79f)}.ob-details summary{cursor:pointer;color:var(--ink,#eceae5);font-weight:500}
      .ob-ws-row{all:unset;box-sizing:border-box;width:100%;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;text-align:left}
      .ob-ws-row:hover{background:color-mix(in srgb,var(--ink,#eceae5) 4%,transparent)}.ob-ws-row.on{background:rgba(var(--accent-rgb,201,133,105),.1)}
      .ob-ws-path{font:11.5px/1.4 'JetBrains Mono',monospace;color:var(--dim,#aaa79f);overflow-wrap:anywhere}
      .ob-actions,.ob-footer,.ob-presets{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.ob-presets,.ob-actions{margin-top:10px}
      .ob-hint{margin:14px 0 0;text-align:center;font:12.5px/1.5 system-ui,sans-serif;color:var(--dim,#aaa79f)}
      .ob-status{margin:8px 0 0;font:12.5px/1.5 system-ui,sans-serif;color:var(--dim,#aaa79f)}.ob-status.err{color:#ff7a8a}
      .ob-btn{all:unset;box-sizing:border-box;min-height:34px;padding:7px 13px;border-radius:9px;font:500 12.5px/1.2 system-ui,sans-serif;cursor:pointer;border:1px solid var(--line,#403b36);background:var(--surface-raised,#302e29);color:var(--ink,#eceae5);text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap}
      .ob-btn:hover:not(:disabled){border-color:var(--accent,#c98569)}.ob-btn:disabled{opacity:.5;cursor:default}
      .ob-btn.ghost{background:transparent;border-color:transparent;color:var(--dim,#aaa79f)}
      .ob-btn.ghost:hover:not(:disabled){color:var(--ink,#eceae5);background:color-mix(in srgb,var(--ink,#eceae5) 5%,transparent)}
      .ob-btn.primary{border-color:var(--accent,#c98569);color:var(--accent,#c98569);background:transparent}
      .ob-btn.solid{background:var(--accent,#c98569);border-color:var(--accent,#c98569);color:var(--on-accent,#1c1613);font-weight:600}
      .ob-footer{margin-top:18px;padding-top:14px;border-top:1px solid var(--line,#403b36);justify-content:space-between}
      .ob-footer-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-left:auto}
      @media(max-width:760px){.ob-head{grid-template-columns:1fr auto}.ob-stepper{grid-column:1 / -1;justify-content:flex-start;flex-wrap:wrap}.ob-main{padding:18px 16px}.ob-widgets,.ob-plugins{grid-template-columns:1fr}.ob-step-sep{display:none}}`;
    document.head.append(st);
  }

  async function loadStatus() {
    try {
      const [onb, ws] = await Promise.all([
        fetch('/api/onboarding/status').catch(() => null),
        fetch('/api/workspace').catch(() => null)
      ]);
      if (ws && ws.ok) {
        const wj = await ws.json().catch(() => null);
        if (wj?.workspace) wsState = wj.workspace;
        wsBusy = Boolean(wj?.busy);
      }
      if (!onb || !onb.ok) return false;
      const data = await onb.json();
      if (data.aggregator) {
        const next = data.aggregator;
        if (!next.configured || next.baseUrl !== aggState.baseUrl || next.keyMask !== aggState.keyMask || next.defaultModel !== aggState.defaultModel) aggregatorVerified = false;
        aggState = next;
      }
      if (data.qoder) qoderState = data.qoder;
      return true;
    } catch { return false; }
  }

  function pollLogin(engine) {
    if (loginPolls.has(engine)) return;
    const timer = setInterval(async () => {
      try {
        const r = await fetch('/engine/login-status', { method: 'POST', headers: { 'content-type': 'application/json', 'x-dzhinni': '1' }, body: JSON.stringify({ engine }) });
        const st = await r.json();
        loginMessages.set(engine, st);
        if (!st.running) { clearInterval(timer); loginPolls.delete(engine); void refreshAllConnections(); }
        renderDialog();
      } catch {
        clearInterval(timer); loginPolls.delete(engine);
        loginMessages.set(engine, { error: 'Статус входа неизвестен. Заверши вход в браузере и проверь подключение.' });
        renderDialog();
      }
    }, 1500);
    loginPolls.set(engine, timer);
  }

  function renderNetDetail(net) {
    const loginInfo = loginMessages.get(net.id);
    const metaHtml = `<div class="ob-meta">${net.costNote ? `<span class="ob-cost">${esc(net.costNote)}</span>` : ''}${net.link ? `<a class="ob-link" href="${esc(net.link.url)}" target="_blank" rel="noopener noreferrer">${esc(net.link.label)} ↗</a>` : ''}</div>${Array.isArray(net.guide) && net.guide.length ? `<ol class="ob-guide">${net.guide.map(i => `<li>${esc(i)}</li>`).join('')}</ol>` : ''}`;
    const tipHtml = net.tip ? `<div class="ob-tip">${esc(net.tip)}</div>` : '';
    if (net.isAggregator) {
      return `<h4>${esc(net.title)}</h4><p>${esc(net.summary)}</p>${metaHtml}
        <div class="ob-presets"><button type="button" class="ob-btn" data-preset="https://openrouter.ai/api">OpenRouter</button><button type="button" class="ob-btn" data-preset="">Свой шлюз</button></div>
        <div class="ob-form">
          <label>Шлюз агрегатора (Base URL)<input type="url" id="obAggUrl" value="${esc(aggState.baseUrl || 'https://openrouter.ai/api')}" placeholder="https://openrouter.ai/api"></label>
          <label>API-ключ (локально)<input type="password" id="obAggKey" value="" placeholder="${aggState.configured ? 'Ключ сохранён (' + esc(aggState.keyMask) + ')' : 'sk-or-v1-...'}"></label>
          <label>Модель по умолчанию<input type="text" id="obAggModel" value="${esc(aggState.defaultModel || '')}" placeholder="anthropic/claude-sonnet-4"></label>
          <div class="ob-actions"><button type="button" class="ob-btn solid" id="obAggSave">Сохранить</button><button type="button" class="ob-btn" id="obAggTest">Проверить связь</button>${aggState.configured ? '<button type="button" class="ob-btn" id="obAggClear">Удалить ключ</button>' : ''}</div>
          ${aggTestMsg ? `<p class="ob-status" id="obAggNotice" role="status">${esc(aggTestMsg)}</p>` : '<p class="ob-status" id="obAggNotice" role="status"></p>'}
        </div>${tipHtml}`;
    }
    return `<h4>${esc(net.title)}</h4><p>${esc(net.summary)}</p>${metaHtml}
      ${(net.steps || []).map(s => `<div class="ob-step"><small>${esc(s.label)}</small><div class="kod"><pre>${esc(s.cmd)}</pre><button type="button" class="lnk kop">копировать</button></div></div>`).join('')}
      <div class="ob-actions">
        ${net.canLogin ? `<button type="button" class="ob-btn solid" data-ob-login="${esc(net.id)}">${esc(net.loginLabel)}</button>` : ''}
        <button type="button" class="ob-btn" data-ob-check="1">Проверить ещё раз</button>
        ${loginInfo?.url ? `<a class="ob-btn" href="${esc(loginInfo.url)}" target="_blank" rel="noopener">Открыть ссылку входа</a>` : ''}
      </div>
      ${loginInfo ? `<p class="ob-status" role="status">${esc(loginInfo.error || (loginInfo.running ? 'Заверши вход в браузере и вернись в AllY.' : 'Окно входа закрылось. Проверь статус выше.'))}</p>` : ''}
      ${tipHtml}`;
  }

  function renderStep1(body) {
    const { NETWORKS = [], WIDGETS = [] } = getData();
    const ready = readyLeads();
    const p = typeof providerState !== 'undefined' ? providerState : null;
    const mode = p?.selection?.mode || p?.executor || 'auto';
    const currentMode = mode === 'claude' && p?.executorSettings?.claude?.model?.startsWith('tokenator:') ? 'aggregator' : mode;
    const detailNet = NETWORKS.find(n => n.id === expandedNet) || null;
    const choices = ready.map(n => ({ id: n.id, title: n.short }));
    if (ready.some(n => !['deepseek', 'aggregator'].includes(n.id))) choices.unshift({ id: 'auto', title: 'Авто' });

    body.innerHTML = `
      <div class="ob-hero"><h3>Подключи нейросеть</h3><p>AllY проверит, какие нейросети установлены на этом компьютере и где уже выполнен вход.</p></div>
      <div class="ob-bar"><span>На этом компьютере · готово: <b>${ready.length}</b> из ${NETWORKS.length}</span>
        <button type="button" class="ob-btn" id="obRefreshBtn" ${checking ? 'disabled' : ''}>${checking ? 'Проверяю…' : 'Проверить ещё раз'}</button>
      </div>
      ${statusError ? `<p class="ob-status err" role="status">${esc(statusError)}</p>` : ''}
      <ul class="ob-list">${NETWORKS.map(n => {
        const st = netStatus(n.id), open = expandedNet === n.id;
        return `<li class="ob-row" data-pick-net="${esc(n.id)}">
          <div class="ob-ico ${st.cls === 'off' ? 'off' : ''}">${esc(NET_ICONS[n.id] || 'AI')}</div>
          <div class="ob-info"><strong>${esc(n.short)}</strong><small>${esc(n.sub)}</small></div>
          <div class="ob-row-end">
            ${st.cls === 'ok' ? `<span class="ob-badge ok">✓ ${esc(st.text)}</span>` : `<span class="ob-badge ${st.cls}">${esc(st.text)}</span>`}
            ${n.canLogin && st.action === 'Войти' ? `<button type="button" class="ob-btn" data-ob-login="${esc(n.id)}">Войти</button>` : ''}
            ${st.action && st.action !== 'Войти' ? `<button type="button" class="ob-btn" data-toggle-net="${esc(n.id)}">${open ? 'Скрыть' : esc(st.action)}</button>`
              : `<button type="button" class="ob-btn ghost" data-toggle-net="${esc(n.id)}">${open ? 'Скрыть' : 'Подробнее'}</button>`}
          </div>
        </li>`;
      }).join('')}</ul>
      ${detailNet ? `<div class="ob-detail" id="obNetDetail">${renderNetDetail(detailNet)}</div>` : ''}
      ${choices.length ? `<div class="ob-lead-box"><strong>Ведущая нейросеть по умолчанию</strong>
        ${startError ? `<p class="ob-status err" role="status">${esc(startError)}</p>` : ''}
        <div class="ob-lead-chips">${choices.map(c => `<button type="button" class="ob-btn ${currentMode === c.id ? 'solid' : ''}" aria-pressed="${currentMode === c.id}" data-set-lead="${esc(c.id)}">${esc(c.title)}${currentMode === c.id ? ' ✓' : ''}</button>`).join('')}</div>
      </div>` : ''}
      ${WIDGETS.length ? `<details class="ob-details"><summary>Что есть в окне AllY</summary><div class="ob-widgets">${WIDGETS.map(w => `<section class="ob-wcard"><h4><span>${esc(w.icon)} ${esc(w.title)}</span></h4><p>${esc(w.text)}</p></section>`).join('')}</div></details>` : ''}
      <p class="ob-hint">Для начала достаточно одной подключённой нейросети. Остальные можно добавить позже.</p>`;

    body.querySelector('#obRefreshBtn').onclick = refreshAllConnections;
    body.querySelectorAll('[data-toggle-net]').forEach(b => b.onclick = () => {
      expandedNet = expandedNet === b.dataset.toggleNet ? '' : b.dataset.toggleNet;
      renderDialog();
    });
    body.querySelectorAll('[data-ob-check]').forEach(b => b.onclick = refreshAllConnections);
    body.querySelectorAll('[data-ob-login]').forEach(b => b.onclick = async () => {
      const engine = b.dataset.obLogin; expandedNet = engine; b.disabled = true;
      try {
        const r = await fetch('/engine/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-dzhinni': '1' }, body: JSON.stringify({ engine }) });
        const res = await r.json(); loginMessages.set(engine, res);
        if (res.running) pollLogin(engine);
      } catch (e) { loginMessages.set(engine, { running: false, error: e.message }); }
      renderDialog();
    });
    body.querySelectorAll('[data-set-lead]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      try {
        const id = b.dataset.setLead, settings = { mode: id === 'aggregator' ? 'claude' : id };
        if (id === 'aggregator') settings.executorSettings = { claude: { model: 'tokenator:' + aggregatorModel } };
        const r = await fetch('/engine/settings', { method: 'POST', headers: { 'content-type': 'application/json', 'x-dzhinni': '1' }, body: JSON.stringify(settings) });
        const prov = await r.json();
        if (!r.ok) throw new Error(prov.error || 'Не удалось выбрать нейросеть.');
        if (typeof renderProvider === 'function') renderProvider(prov);
        startError = '';
      } catch (e) { startError = e.message; } finally { b.disabled = false; renderDialog(); }
    });
    if (detailNet?.isAggregator) wireAggregatorForm(body);
  }

  function wireAggregatorForm(body) {
    const fields = ['obAggUrl', 'obAggKey', 'obAggModel'].map(id => body.querySelector('#' + id));
    if (aggDraft && fields.every(Boolean)) fields.forEach((f, i) => { f.value = aggDraft[i]; });
    fields.forEach(f => { if (f) f.oninput = () => { aggDraft = fields.map(i => i.value); }; });
    body.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => {
      const u = body.querySelector('#obAggUrl'); if (!u) return;
      u.value = b.dataset.preset; u.oninput?.(); u.focus();
    });
    const postAgg = async (path, payload) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dzhinni': '1' }, body: JSON.stringify(payload) });
    const saveBtn = body.querySelector('#obAggSave');
    if (saveBtn) saveBtn.onclick = async () => {
      saveBtn.disabled = true;
      try {
        const r = await postAgg('/api/aggregator', { baseUrl: body.querySelector('#obAggUrl')?.value?.trim() || 'https://openrouter.ai/api',
          kluch: body.querySelector('#obAggKey')?.value?.trim() || undefined, defaultModel: body.querySelector('#obAggModel')?.value?.trim() || '' });
        const j = await r.json(); if (!r.ok || !j.ok) throw new Error(j.error || 'Не удалось сохранить настройки');
        aggState = j.aggregator; aggregatorVerified = false; aggDraft = null; aggTestMsg = 'Сохранено. Теперь нажми «Проверить связь».';
        if (j.provider && typeof renderProvider === 'function') renderProvider(j.provider);
      } catch (e) { aggTestMsg = 'Ошибка: ' + e.message; } finally { saveBtn.disabled = false; renderDialog(); }
    };
    const testBtn = body.querySelector('#obAggTest');
    if (testBtn) testBtn.onclick = async () => {
      testBtn.disabled = true;
      try {
        const r = await postAgg('/api/aggregator/test', {}), j = await r.json();
        aggregatorModel = aggState.defaultModel || j.sample?.[0] || '';
        aggregatorVerified = r.ok && j.ok === true && Boolean(aggregatorModel);
        aggTestMsg = aggregatorVerified ? `Связь подтверждена (${aggregatorModel}).` : (j.error || 'Модели недоступны.');
      } catch { aggregatorVerified = false; aggTestMsg = 'Проверка не завершилась.'; } finally { testBtn.disabled = false; renderDialog(); }
    };
    const clearBtn = body.querySelector('#obAggClear');
    if (clearBtn) clearBtn.onclick = async () => {
      clearBtn.disabled = true;
      try {
        const r = await postAgg('/api/aggregator', { clearKey: true }), j = await r.json();
        if (!r.ok || !j.ok) throw new Error(j.error || 'Не удалось удалить ключ');
        aggState = j.aggregator; aggregatorVerified = false; aggDraft = null; aggTestMsg = 'Ключ удалён';
      } catch (e) { aggTestMsg = e.message; } finally { clearBtn.disabled = false; renderDialog(); }
    };
  }

  async function runWorkspaceAction(payload) {
    if (wsPending || wsBusy) return;
    wsPending = true; wsNotice = 'Переключаю папку…'; wsError = false; renderDialog();
    try {
      const r = await fetch('/api/workspace', { method: 'POST', headers: { 'content-type': 'application/json', 'x-dzhinni': '1' }, body: JSON.stringify(payload) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(d.error || 'Не удалось переключить папку');
      if (d.workspace) { wsState = d.workspace; window.updateWorkspaceUI?.(d.workspace, false); }
      if (d.provider && typeof renderProvider === 'function') renderProvider(d.provider);
      wsNotice = d.cancelled ? 'Выбор папки отменён.' : `Выбрана папка «${wsState?.name || ''}».`;
    } catch (e) { wsNotice = e.message; wsError = true; }
    finally { wsPending = false; renderDialog(); }
  }

  function renderStep2(body) {
    const ws = wsState || (typeof providerState !== 'undefined' ? providerState?.workspace : null) || { name: 'AllY', current: '', isHome: true, recent: [] };
    const list = (ws.recent && ws.recent.length) ? ws.recent : (ws.current ? [{ name: ws.name, path: ws.current, active: true, isHome: ws.isHome, exists: true }] : []);
    body.innerHTML = `
      <div class="ob-hero"><h3>Выбери проекты</h3><p>Укажи папку, где AllY будет работать с файлами. В любой момент можно добавить только нужные папки или оставить дом AllY.</p></div>
      <div class="ob-bar"><span>Текущая папка: <b>${esc(ws.name || 'AllY')}</b></span>
        <button type="button" class="ob-btn" id="obWsPick" ${wsPending || wsBusy ? 'disabled' : ''}>Выбрать папку…</button>
      </div>
      <ul class="ob-list">${list.length ? list.map(item => `<li><button type="button" class="ob-ws-row ${item.active ? 'on' : ''}" data-ws-pick="${esc(item.path)}" ${wsPending || wsBusy || !item.exists ? 'disabled' : ''}>
        <div class="ob-info"><strong>${esc(item.name)}${item.isHome ? ' · Дом AllY' : ''}</strong><span class="ob-ws-path">${esc(item.path)}</span></div>
        <span class="ob-badge ${item.active ? 'ok' : 'off'}">${item.active ? '✓ Выбрана' : item.exists ? 'Выбрать' : 'Не найдена'}</span>
      </button></li>`).join('') : '<li class="ob-row"><small class="ob-status">Папки проектов ещё не выбраны — можешь добавить свою папку или продолжить с домом AllY.</small></li>'}</ul>
      <div class="ob-manual"><input type="text" id="obWsPath" placeholder="Полный путь к проекту, например D:\\Projects\\my-app" ${wsPending || wsBusy ? 'disabled' : ''}>
        <button type="button" class="ob-btn" id="obWsSet" ${wsPending || wsBusy ? 'disabled' : ''}>Добавить папку</button>
      </div>
      ${wsNotice ? `<p class="ob-status ${wsError ? 'err' : ''}" role="status">${esc(wsNotice)}</p>` : ''}
      <p class="ob-hint">Без выбранной внешней папки AllY продолжит работу в домашней папке. Шаг можно пропустить.</p>`;
    body.querySelector('#obWsPick').onclick = () => void runWorkspaceAction({ action: 'pick' });
    body.querySelector('#obWsSet').onclick = () => { const p = body.querySelector('#obWsPath')?.value?.trim(); if (p) void runWorkspaceAction({ action: 'set', path: p }); };
    body.querySelectorAll('[data-ws-pick]').forEach(b => b.onclick = () => void runWorkspaceAction({ action: 'set', path: b.dataset.wsPick }));
  }

  function renderStep3(body) {
    const { PLUGINS_PREVIEW = [] } = getData();
    body.innerHTML = `
      <div class="ob-hero"><h3>Плагины и возможности</h3><p>Здесь появятся дополнительные расширения AllY. Базовые инструменты уже встроены и готовы сразу после запуска.</p></div>
      <div class="ob-plugins">${PLUGINS_PREVIEW.map(pl => `<section class="ob-wcard">
        <h4><span>${esc(pl.icon)} ${esc(pl.title)}</span><span class="ob-badge ${pl.badge === 'встроено' ? 'ok' : 'off'}">${esc(pl.badge)}</span></h4>
        <p>${esc(pl.text)}</p></section>`).join('')}</div>
      <p class="ob-hint">Каталог устанавливаемых плагинов появится позже — сейчас этот шаг можно пропустить без потери настроек.</p>`;
  }

  function renderStep4(body) {
    body.innerHTML = `
      <div class="ob-hero"><h3>Устройства и телефон</h3><p>Подключи телефон по защищённому QR-коду, чтобы ставить задачи, видеть прогресс и лимиты с экрана смартфона.</p></div>
      <div class="ob-card-box">
        <div class="ob-row" style="padding:0;border:0">
          <div class="ob-ico">📱</div>
          <div class="ob-info"><strong>Мобильный доступ AllY</strong><small>Откроется одноразовый QR-код и ссылка для телефона.</small></div>
          <button type="button" class="ob-btn primary" id="obPhoneConnect">Подключить телефон</button>
        </div>
      </div>
      <p class="ob-hint">Подключить телефон можно и позже кнопкой 📱 в верхней шапке окна.</p>`;
    const phoneBtn = body.querySelector('#obPhoneConnect');
    if (phoneBtn) phoneBtn.onclick = () => {
      markStep(4, 'completed'); wizard.done = 'phone'; saveWizardState(); dialog.close();
      const bPhone = document.getElementById('bPhone');
      if (bPhone) bPhone.click(); else window.open?.('/mobile', '_blank', 'noopener');
    };
  }

  function renderDialog() {
    if (!dialog) return;
    dialog.querySelectorAll('[data-ob-step]').forEach(tab => {
      const id = Number(tab.dataset.obStep), active = id === step;
      tab.classList.toggle('on', active);
      tab.classList.toggle('done', !active && wizard.completed.includes(id));
      tab.classList.toggle('skip', !active && !wizard.completed.includes(id) && wizard.skipped.includes(id));
      tab.setAttribute('aria-current', active ? 'step' : 'false');
    });
    const body = dialog.querySelector('#obBody'); if (!body) return;
    if (step === 1) renderStep1(body);
    else if (step === 2) renderStep2(body);
    else if (step === 3) renderStep3(body);
    else renderStep4(body);
    const prev = dialog.querySelector('#obPrev'), next = dialog.querySelector('#obNext'), finish = dialog.querySelector('#obFinish'), skip = dialog.querySelector('#obSkip');
    if (prev) prev.hidden = step === 1;
    if (next) { next.hidden = step === 4; next.textContent = `Далее · ${STEPS[step]?.title || ''} →`; }
    if (skip) skip.hidden = step === 4;
    if (finish) finish.hidden = step !== 4;
  }

  async function refreshAllConnections() {
    if (checking) return;
    checking = true; renderDialog();
    try {
      const [provRes, statusOk] = await Promise.all([
        fetch('/codex/status', { method: 'POST', headers: { 'content-type': 'application/json', 'x-dzhinni': '1' }, body: '{}' }).then(r => r.ok ? r.json() : null).catch(() => null),
        loadStatus()
      ]);
      if (provRes && typeof renderProvider === 'function') renderProvider(provRes);
      statusError = provRes && statusOk ? '' : 'Не удалось обновить часть статусов. Проверь, что AllY запущена.';
    } finally { checking = false; renderDialog(); }
  }

  async function openOnboarding(network) {
    if (typeof network === 'string') { step = 1; expandedNet = network; }
    injectStyles();
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'onboardingDialog';
      dialog.className = 'onboarding-dialog' + (wideMode ? ' ob-wide' : '');
      dialog.setAttribute('aria-labelledby', 'obTitle');
      dialog.innerHTML = `
        <div class="ob-head">
          <div class="ob-brand-wrap"><span class="ob-brand">AllY</span><h2 id="obTitle" tabindex="-1">Быстрый старт</h2></div>
          <nav class="ob-stepper" aria-label="Шаги быстрого старта">${STEPS.map((s, i) => `${i ? '<span class="ob-step-sep" aria-hidden="true"></span>' : ''}<button type="button" class="ob-step-tab" data-ob-step="${s.id}"><b>${s.id}</b><span>${s.title}</span></button>`).join('')}</nav>
          <div class="ob-head-actions">
            <button type="button" class="ob-btn ghost ob-expand" id="obExpand" aria-pressed="false">⤢ Шире</button>
            <button type="button" class="ob-close" id="obClose" aria-label="Закрыть"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
          </div>
        </div>
        <div class="ob-main">
          <div id="obBody"></div>
          <div class="ob-footer">
            <button type="button" class="ob-btn ghost" id="obLater">Настроить позже</button>
            <div class="ob-footer-right">
              <button type="button" class="ob-btn" id="obPrev">← Назад</button>
              <button type="button" class="ob-btn ghost" id="obSkip">Пропустить шаг</button>
              <button type="button" class="ob-btn solid" id="obNext">Далее →</button>
              <button type="button" class="ob-btn solid" id="obFinish" hidden>Готово — перейти в чат</button>
            </div>
          </div>
        </div>`;
      document.body.append(dialog);
      const applyWide = () => {
        dialog.className = 'onboarding-dialog' + (wideMode ? ' ob-wide' : '');
        const exp = dialog.querySelector('#obExpand');
        if (exp) { exp.textContent = wideMode ? '⤡ Уже' : '⤢ Шире'; exp.setAttribute('aria-pressed', String(wideMode)); }
      };
      applyWide();
      dialog.addEventListener('close', () => { aggDraft = null; saveWizardState(); });
      dialog.querySelector('#obExpand').onclick = () => { wideMode = !wideMode; setStore(WIDE_KEY, wideMode ? '1' : '0'); applyWide(); };
      dialog.querySelector('#obClose').onclick = () => dialog.close();
      dialog.querySelector('#obLater').onclick = () => { markStep(step, 'skipped'); wizard.done = 'later'; saveWizardState(); dialog.close(); };
      dialog.querySelector('#obSkip').onclick = () => { markStep(step, 'skipped'); if (step < 4) { step++; saveWizardState(); renderDialog(); } };
      dialog.querySelector('#obPrev').onclick = () => { if (step > 1) { step--; saveWizardState(); renderDialog(); } };
      dialog.querySelector('#obNext').onclick = () => { markStep(step, 'completed'); if (step < 4) { step++; saveWizardState(); renderDialog(); } };
      dialog.querySelector('#obFinish').onclick = () => {
        markStep(4, 'completed'); wizard.done = 'chat'; saveWizardState(); dialog.close();
        const input = document.getElementById('q') || document.getElementById('msg');
        if (input && !input.value.trim()) { input.value = 'Привет! Коротко расскажи, чем можешь помочь в AllY.'; input.dispatchEvent(new Event('input', { bubbles: true })); }
        input?.focus();
      };
      dialog.querySelectorAll('[data-ob-step]').forEach(t => t.onclick = () => { step = Number(t.dataset.obStep); saveWizardState(); renderDialog(); });
      dialog.addEventListener('click', async e => {
        const kop = e.target?.closest?.('.kop'); if (!kop) return;
        const text = kop.closest('.kod')?.querySelector('pre')?.textContent || ''; if (!text) return;
        try { await navigator.clipboard.writeText(text); kop.textContent = 'Скопировано ✓'; } catch { kop.textContent = 'Скопируй вручную'; }
        setTimeout(() => { kop.textContent = 'копировать'; }, 1500);
      });
    }
    renderDialog();
    if (!dialog.open) { dialog.showModal(); dialog.querySelector('#obTitle')?.focus(); }
    const ok = await loadStatus();
    statusError = ok ? '' : 'Не удалось прочитать статусы. Нажми «Проверить ещё раз».';
    renderDialog();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const isClient = document.documentElement?.dataset?.client === 'true' || document.body?.dataset?.client === 'true';
    const freshReset = typeof window !== 'undefined' && !!window.__allyFreshReset;
    if (!isClient || (!freshReset && getStore(DONE_KEY))) return;
    setTimeout(() => { if ((!freshReset && getStore(DONE_KEY)) || dialog?.open) return; void openOnboarding(); }, 900);
  });

  window.openAllYOnboarding = openOnboarding;
})();
