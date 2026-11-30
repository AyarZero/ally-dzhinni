(() => {
  'use strict';
  if (typeof document === 'undefined' || window.loadNeuroTeam) return;
  const $ = id => document.getElementById(id);
  const percent = value => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  let slots = [], version = 0, loading = 0, queue = Promise.resolve(), saving = false;
  let status, filled, remainder, given, kept, allocationNote, apply;
  const visible = slot => slot.enabled && !slot.isLead;
  const total = () => slots.filter(slot => visible(slot) && !slot.unavailable).reduce((sum, slot) => sum + slot.share, 0);
  const budgetFor = slot => Math.max(0, 100 - slots.filter(other => other !== slot && visible(other))
    .reduce((sum, other) => sum + other.share, 0));
  const pending = new Map();
  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    // Remote strings are always text nodes, never interpolated HTML.
    if (text !== undefined) el.textContent = String(text ?? '');
    return el;
  }
  function button(text, action, label) {
    const el = node('button', '', text);
    el.type = 'button'; el.onclick = action;
    if (label) el.setAttribute('aria-label', label);
    return el;
  }
  function styles() {
    if ($('neuro-team-style')) return;
    const style = node('style'); style.id = 'neuro-team-style';
    style.textContent = `
      #vTeam .nt-page{max-width:780px;margin:0 auto;padding:24px 20px 140px;display:flex;flex-direction:column;gap:20px;color:var(--ink,#eceae5);font:14px/1.5 system-ui,sans-serif}
      #vTeam .nt-page *{box-sizing:border-box}
      #vTeam .nt-card{padding:22px;border:1px solid var(--line,#403b36);border-radius:16px;background:var(--surface,#242422);min-width:0}
      #vTeam h2{margin:0 0 16px;font-size:18px;font-weight:600}
      #vTeam .nt-top,#vTeam .nt-labels{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
      #vTeam .nt-note{color:var(--dim,#aaa79f);font-size:13px;overflow-wrap:anywhere}
      #vTeam .nt-hint{color:var(--faint,#858179);font-size:12px;margin:12px 0 0}
      #vTeam .nt-bar{display:flex;width:100%;height:34px;margin:20px 0 10px;border:1px solid var(--line,#403b36);border-radius:8px;overflow:hidden;background:var(--bg,#171716)}
      #vTeam .nt-fill{background:var(--accent,#c98569);min-width:0}
      #vTeam .nt-rest{display:flex;align-items:center;justify-content:center;min-width:0;overflow:hidden;font:13px ui-monospace,monospace}
      #vTeam .nt-slot{padding:16px 0;border-top:1px solid var(--line,#403b36)}
      #vTeam .nt-row{display:flex;gap:12px;align-items:center;min-width:0}
      #vTeam .nt-name{flex:1;min-width:0;overflow-wrap:anywhere}
      #vTeam .nt-percent{font:24px ui-monospace,monospace;white-space:nowrap}
      #vTeam button,#vTeam select,#vTeam input[type=number],#vTeam input[type=text]{border:1px solid var(--line,#403b36);border-radius:8px;padding:7px 10px;background:var(--surface-raised,#302e29);color:var(--ink,#eceae5);font:inherit;max-width:100%}
      #vTeam button{cursor:pointer}#vTeam button:disabled{cursor:default;opacity:.5}
      #vTeam input[type=checkbox],#vTeam input[type=range]{accent-color:var(--accent,#c98569)}
      #vTeam input[type=range]{appearance:none;-webkit-appearance:none;display:block;width:100%;height:16px;margin:14px 0 0;background:transparent;cursor:pointer}
      #vTeam input[type=range]::-webkit-slider-runnable-track{height:6px;border-radius:999px;background:linear-gradient(to right,var(--accent) var(--val,0%),color-mix(in srgb,var(--accent) 22%,var(--line)) var(--val,0%))}
      #vTeam input[type=range]::-moz-range-track{height:6px;border-radius:999px;background:linear-gradient(to right,var(--accent) var(--val,0%),color-mix(in srgb,var(--accent) 22%,var(--line)) var(--val,0%))}
      #vTeam input[type=range]::-webkit-slider-thumb{appearance:none;-webkit-appearance:none;width:16px;height:16px;margin-top:-5px;border:0;border-radius:50%;background:var(--ink)}
      #vTeam input[type=range]::-moz-range-thumb{width:16px;height:16px;border:0;border-radius:50%;background:var(--ink)}
      #vTeam :focus-visible{outline:2px solid var(--accent,#c98569);outline-offset:3px}
      #vTeam .nt-settings{display:flex;flex-direction:column;gap:12px;margin-top:14px;padding:12px;background:var(--bg,#171716);border-radius:10px}
      #vTeam .nt-settings[hidden]{display:none}#vTeam .nt-settings label{display:flex;flex-direction:column;gap:5px;flex:1 1 160px;min-width:0;color:var(--dim,#aaa79f);font-size:12px}
      #vTeam .nt-settings-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;align-items:end}
      #vTeam .nt-settings select,#vTeam .nt-settings input[type=number]{height:38px;width:100%}
      #vTeam .nt-nick-row{display:flex;gap:8px;align-items:end;flex-wrap:wrap}
      #vTeam .nt-nick-row label{flex:1 1 180px}#vTeam .nt-nick-row input{width:100%;height:38px}
      #vTeam .nt-nick-row button{height:38px;flex:0 0 auto;white-space:nowrap}
      #vTeam .nt-settings-actions{display:flex;justify-content:flex-end}#vTeam .nt-settings-actions button{font-size:12px;color:var(--dim)}
      #vTeam .nt-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:16px;padding-top:16px;border-top:1px solid var(--line)}
      #vTeam .nt-footer .nt-status{flex:1;min-width:0}
      #vTeam .nt-apply{flex:none}#vTeam .nt-apply:not(:disabled){background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
      #vTeam .nt-collapsed{margin-top:16px;color:var(--dim,#aaa79f)}
      #vTeam summary{cursor:pointer;padding:8px 0}#vTeam .nt-status{min-height:20px;color:var(--dim,#aaa79f);font-size:12px}
      #vTeam .nt-status[data-error=true]{color:var(--amber,#d7ae67)}
      @media(max-width:480px){#vTeam .nt-card{padding:16px}#vTeam .nt-row{gap:8px}#vTeam .nt-percent{font-size:21px}}
    `;
    document.head.append(style);
  }
  async function request(url, body) {
    const response = await fetch(url, body === undefined ? undefined : {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-dzhinni': '1' },
      body: JSON.stringify(body)
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    if (data.error || data.ok === false) throw new Error('Не удалось сохранить');
    return data;
  }
  function message(text, error = false) {
    if (!status) return;
    status.replaceChildren(node('span', '', text));
    status.dataset.error = String(error);
  }
  function updateBar() {
    const available = total(), sum = Math.min(100, available), rest = 100 - sum;
    const configured = slots.filter(visible).reduce((sum, slot) => sum + slot.share, 0);
    filled.style.width = sum + '%'; remainder.style.width = rest + '%';
    remainder.textContent = rest ? rest + '%' : '';
    filled.setAttribute('aria-label', 'Помощникам ' + sum + '%');
    given.textContent = 'Помощникам отдаётся ' + sum + '%';
    kept.textContent = rest + '% остаётся ведущей';
    allocationNote.hidden = configured <= 100;
    allocationNote.textContent = configured > 100
      ? `Назначено ${configured}%. Уменьши доли помощников до 100%.` +
        (available > 100 ? ' Пока действующие доли уменьшены пропорционально.' : '')
      : '';
  }
  function enqueue(action) {
    // A failed request must not prevent subsequent changes from being saved.
    const task = queue.then(action);
    queue = task.catch(() => {});
    return task;
  }
  function save() {
    if (saving || !pending.size) return Promise.resolve(false);
    saving = true; updateApply();
    const revision = ++version;
    const edits = [...pending.entries()];
    const body = { slots: edits.map(([id, patch]) => ({ id, ...patch })) };
    message('Сохраняю…');
    return enqueue(() => request('/api/neuro-team', body)).then(() => {
      for (const [id, patch] of edits) if (pending.get(id) === patch) pending.delete(id);
      if (revision === version) message('Сохранено');
      return true;
    }).catch(() => {
      if (revision === version) {
        message('Изменения пока не сохранены. ', true);
        status.append(button('Повторить', save));
      }
      return false;
    }).then(async saved => {
      saving = false; updateApply();
      if (saved && !pending.size) await window.loadNeuroTeam();
      else if (saved) message('Есть неприменённые изменения. Нажми «Применить».');
      return saved;
    });
  }
  function updateApply() {
    if (apply) apply.disabled = saving || !pending.size;
  }
  function markPending() {
    ++version; updateApply();
    message('Есть неприменённые изменения. Нажми «Применить».');
  }
  function optionsField(panel, label, options, value, change) {
    const wrap = node('label', '', label), select = node('select');
    for (const option of options) {
      const object = option !== null && typeof option === 'object';
      const val = object ? option.value ?? option.id : option;
      const el = node('option', '', object ? option.label ?? option.title ?? val : val);
      el.value = String(val ?? ''); el.disabled = !!(object && option.disabled);
      select.append(el);
    }
    select.value = String(value ?? '');
    select.onchange = () => change(select.value, select);
    wrap.append(select); panel.append(wrap);
    return select;
  }
  function settings(slot) {
    const panel = node('div', 'nt-settings'); panel.hidden = true;
    const grid = node('div', 'nt-settings-grid'); panel.append(grid);
    const executor = slot.executor || slot.engine || slot.id;
    async function change(key, value, input) {
      const previous = slot[key]; input.disabled = true;
      try {
        await enqueue(() => request('/engine/settings', { executorSettings: { [executor]: { [key]: value } } }));
        slot[key] = value; message('Настройки сохранены');
      } catch (_) { input.value = previous ?? ''; message('Настройки пока не сохранены. Попробуй ещё раз.', true); }
      finally { input.disabled = false; }
    }
    if (slot.modelOptions?.length) optionsField(grid, 'Модель', slot.modelOptions, slot.model,
      (value, input) => change('model', value, input));
    if (slot.reasoningOptions?.length) optionsField(grid, 'Глубина рассуждений', slot.reasoningOptions.map(option => {
      const labels = { low: 'Низкий', medium: 'Средний', high: 'Высокий', xhigh: 'Очень высокий', max: 'Максимум', ultra: 'Ультра' };
      const object = option !== null && typeof option === 'object';
      const value = object ? option.value ?? option.id : option;
      return { ...(object ? option : {}), value, label: labels[value] ?? (object ? option.label ?? option.title ?? value : value) };
    }), slot.reasoning,
      (value, input) => change('reasoning', value, input));
    if (slot.contextOptions?.length) optionsField(grid, 'Порог контекста', slot.contextOptions, slot.context,
      (value, input) => change('context', Number(value), input));
    else if (slot.contextSupported || typeof slot.context === 'number') {
      const label = node('label', '', 'Порог контекста'), input = node('input');
      input.type = 'number'; input.min = String(slot.contextMin ?? 1);
      if (slot.contextMax != null) input.max = String(slot.contextMax);
      input.step = '1'; input.value = String(slot.context ?? '');
      input.onchange = () => { if (input.value && input.checkValidity()) void change('context', Number(input.value), input); };
      label.append(input); grid.append(label);
    }
    if (String(executor).toLowerCase().includes('codex') && (slot.accountId || slot.account?.id)) {
      const label = node('label', '', 'Ник аккаунта'), input = node('input');
      input.type = 'text'; input.maxLength = 80; input.value = slot.accountNick ?? slot.account?.nick ?? '';
      const rename = button('Сохранить ник', async () => {
        rename.disabled = true;
        try {
          const nick = input.value.trim();
          await enqueue(() => request('/codex/accounts', { action: 'rename', id: slot.accountId || slot.account.id, nick }));
          slot.accountNick = nick; message('Ник сохранён');
        } catch (_) { message('Ник пока не сохранён. Попробуй ещё раз.', true); }
        finally { rename.disabled = false; }
      });
      const nickRow = node('div', 'nt-nick-row');
      label.append(input); nickRow.append(label, rename); panel.append(nickRow);
    }
    const refresh = button('Обновить данные', async () => {
      refresh.disabled = true;
      try { await window.loadNeuroTeam(); }
      finally { refresh.disabled = false; }
    });
    const actions = node('div', 'nt-settings-actions'); actions.append(refresh); panel.append(actions);
    return panel;
  }
  function unavailableReason(slot) {
    if (slot.isLead) return 'сейчас ведущая · доля ' + slot.share + '% спит';
    if (!slot.enabled) return 'выключена';
    return slot.unavailableReason || slot.reason || (slot.connected === false ? 'нужен вход' : 'сейчас недоступна');
  }
  function row(slot, compact, repaint) {
    const wrap = node('div', 'nt-slot'), head = node('div', 'nt-row');
    const check = node('input'); check.type = 'checkbox'; check.checked = !!slot.enabled;
    check.disabled = !!slot.isLead;
    check.setAttribute('aria-label', 'Включить ' + (slot.title || slot.id));
    const name = node('div', 'nt-name');
    name.append(node('div', '', slot.title || slot.id), node('div', 'nt-note',
      compact || slot.unavailable ? unavailableReason(slot) : slot.note));
    const panel = settings(slot);
    const gear = button('⚙', () => {
      panel.hidden = !panel.hidden; gear.setAttribute('aria-expanded', String(!panel.hidden));
    }, 'Настройки: ' + (slot.title || slot.id));
    gear.setAttribute('aria-expanded', 'false');
    head.append(check, name);
    check.onchange = () => {
      slot.enabled = check.checked;
      if (!slot.enabled) slot.share = 0;
      pending.set(slot.id, { enabled: slot.enabled, share: slot.share });
      markPending(); repaint(); updateBar();
    };
    wrap.append(head);
    if (!compact) {
      const amount = node('span', 'nt-percent', slot.share + '%'), range = node('input');
      range.type = 'range'; range.min = '0'; range.max = '100'; range.step = '1'; range.value = String(slot.share);
      range.style.setProperty('--val', slot.share + '%');
      range.setAttribute('aria-label', 'Доля: ' + (slot.title || slot.id));
      range.oninput = () => {
        slot.share = Math.min(percent(range.value), Math.max(slot.share, budgetFor(slot)));
        range.value = String(slot.share); amount.textContent = slot.share + '%';
        range.style.setProperty('--val', slot.share + '%');
        pending.set(slot.id, { ...pending.get(slot.id), share: slot.share });
        updateBar(); markPending();
      };
      head.append(amount); wrap.append(range);
    }
    head.append(gear); wrap.append(panel); return wrap;
  }
  window.renderNeuroTeam = function(data) {
    const root = $('vTeam'); if (!root) return;
    if (pending.size) { message('Есть неприменённые изменения. Нажми «Применить».'); return; }
    styles(); ++version;
    slots = (Array.isArray(data?.slots) ? data.slots : []).map(slot => ({ ...slot, share: percent(slot.share) }));
    const page = node('div', 'nt-page'), lead = node('section', 'nt-card');
    lead.append(node('h2', '', 'Сейчас у руля'));
    const top = node('div', 'nt-top'), identity = node('div');
    const leader = data?.lead || data?.leader || slots.find(slot => slot.isLead) || {};
    identity.append(node('strong', '', leader.title || leader.name || 'Ведущая'), node('div', 'nt-note', leader.model || ''));
    top.append(identity, button('Сменить ведущую', () => $('bEngine')?.click())); lead.append(top);
    const bar = node('div', 'nt-bar');
    bar.setAttribute('aria-label', '100% — весь объём задач для делегирования');
    filled = node('div', 'nt-fill'); remainder = node('div', 'nt-rest'); bar.append(filled, remainder);
    const labels = node('div', 'nt-labels'); given = node('span'); kept = node('span', 'nt-note'); labels.append(given, kept);
    allocationNote = node('p', 'nt-hint');
    allocationNote.setAttribute('role', 'status');
    lead.append(bar, labels, allocationNote, node('p', 'nt-hint', '100% — весь объём задач для делегирования. Остальное ведущая тянет сама.'));
    const helpers = node('section', 'nt-card'), list = node('div'), collapsed = node('details', 'nt-collapsed');
    collapsed.open = false;
    const summary = node('summary'), hiddenList = node('div'); collapsed.append(summary, hiddenList);
    function repaint() {
      list.replaceChildren(); hiddenList.replaceChildren();
      const shown = slots.filter(visible);
      const hidden = slots.filter(slot => !slot.isLead && !slot.enabled);
      collapsed.hidden = hidden.length === 0;
      for (const slot of shown) list.append(row(slot, false, repaint));
      if (!shown.length) list.append(node('p', 'nt-note', 'Пока все задачи остаются у ведущей.'));
      for (const slot of hidden) hiddenList.append(row(slot, true, repaint));
      summary.textContent = 'Выключенные (' + hidden.length + ')';
    }
    status = node('div', 'nt-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    apply = button('Применить', save); apply.className = 'nt-apply'; updateApply();
    const footer = node('div', 'nt-footer'); footer.append(status, apply);
    helpers.append(node('h2', '', 'Помощники'), list, collapsed, footer);
    page.append(lead, helpers); root.replaceChildren(page); repaint(); updateBar();
  };
  window.loadNeuroTeam = async function() {
    const root = $('vTeam'); if (!root) return;
    const requestId = ++loading, revision = version;
    styles();
    try {
      await queue;
      if (pending.size) { message('Черновик сохранён на экране. Нажми «Применить» перед обновлением.'); return; }
      const snapshotVersion = version;
      const data = await request('/api/neuro-team');
      if (requestId === loading && snapshotVersion === version) window.renderNeuroTeam(data);
    } catch (_) {
      if (requestId !== loading || (revision !== version && root.children.length)) return;
      if (status && root.contains(status)) {
        message('Не удалось обновить данные. ', true); status.append(button('Повторить', window.loadNeuroTeam));
      } else {
        const page = node('div', 'nt-page');
        page.append(node('p', 'nt-note', 'Не удалось загрузить команду. Попробуй ещё раз.'), button('Повторить', window.loadNeuroTeam));
        root.replaceChildren(page);
      }
    }
  };
})();
