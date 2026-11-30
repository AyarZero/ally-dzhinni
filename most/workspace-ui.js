// Workspace folder selector chip and modal dialog for switching project cwd independently from AllY home.
(() => {
  if (typeof document === 'undefined' || !document.createElement) return;

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const FOLDER_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg>';

  let state = null;
  let busy = false;
  let pending = false;
  let statusText = '';
  let statusError = false;
  let dialog = null;
  let chip = null;

  function injectStyles() {
    if (document.getElementById('workspace-ui-styles')) return;
    const st = document.createElement('style');
    st.id = 'workspace-ui-styles';
    st.textContent = `
      .workspace-chip{display:inline-flex;align-items:center;gap:7px;min-width:0;max-width:170px;height:32px;padding:0 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);font:500 12.5px/1 system-ui,sans-serif;text-transform:none;letter-spacing:0;cursor:pointer;flex:0 1 auto;transition:border-color .15s,background .15s,color .15s}
      .workspace-chip:hover,.workspace-chip:focus-visible{border-color:var(--accent);background:var(--surface-raised,rgba(127,163,173,.12));outline:none}
      .workspace-chip svg{flex:none;color:var(--dim)}
      .workspace-chip[data-external="true"]{border-color:color-mix(in srgb,var(--accent) 68%,var(--line));background:color-mix(in srgb,var(--accent) 13%,var(--surface));color:var(--ink)}
      .workspace-chip[data-external="true"] svg{color:var(--accent)}
      .ws-chip-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
      @media(max-width:1400px){.workspace-chip{max-width:138px;padding:0 8px}}
      @media(max-width:600px){.workspace-chip{max-width:112px;padding:0 7px;font-size:12px}}
      .ws-dialog{box-sizing:border-box;width:min(560px,calc(100vw - 24px));max-height:min(88vh,740px);padding:0;border:1px solid var(--line);border-radius:16px;background:var(--surface);color:var(--ink);box-shadow:0 24px 90px #0009;font-family:system-ui,sans-serif;overflow:hidden}
      .ws-dialog[open]{display:flex;flex-direction:column}
      .ws-dialog::backdrop{background:#0009;backdrop-filter:blur(4px)}
      .ws-dialog [hidden]{display:none!important}
      .ws-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;border-bottom:1px solid var(--line);flex:none}
      .ws-head h2{margin:0;font:600 16px/1.25 system-ui,sans-serif;color:var(--ink)}
      .ws-close{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:9px;border:1px solid var(--line);color:var(--dim);font-size:20px}
      .ws-close:hover,.ws-close:focus-visible{color:var(--ink);border-color:var(--accent);outline:none}
      .ws-body{padding:16px 18px 18px;overflow-y:auto;display:flex;flex-direction:column;gap:14px;flex:1;min-height:0}
      .ws-card{padding:14px 16px;border:1px solid var(--line);border-radius:12px;background:color-mix(in srgb,var(--ink) 2.5%,var(--bg));display:flex;flex-direction:column;gap:10px}
      .ws-card-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
      .ws-card h3{margin:0;font:600 12px/1.3 system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--dim)}
      .ws-badges{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .ws-badge{display:inline-flex;align-items:center;padding:3px 8px;border-radius:999px;border:1px solid var(--line);font:600 11px/1.1 system-ui,sans-serif;color:var(--dim);background:var(--surface)}
      .ws-badge.ext{border-color:color-mix(in srgb,var(--accent) 60%,var(--line));color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,var(--surface))}
      .ws-badge.home{border-color:color-mix(in srgb,var(--green) 45%,var(--line));color:var(--green);background:color-mix(in srgb,var(--green) 11%,var(--surface))}
      .ws-current-name{font:600 17px/1.3 system-ui,sans-serif;color:var(--ink);overflow-wrap:anywhere}
      .ws-path{font:12px/1.45 'JetBrains Mono',monospace;color:var(--dim);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:7px 10px;overflow-wrap:anywhere;user-select:text}
      .ws-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .ws-btn{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:36px;padding:7px 14px;border-radius:9px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:500 13px/1.2 system-ui,sans-serif;white-space:nowrap}
      .ws-btn:hover:not(:disabled),.ws-btn:focus-visible:not(:disabled){border-color:var(--accent);outline:none}
      .ws-btn.solid{background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:600}
      .ws-btn:disabled{opacity:.5;cursor:default}
      .ws-manual{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .ws-manual input{flex:1 1 220px;min-width:0;min-height:36px;padding:7px 10px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:12.5px 'JetBrains Mono',monospace}
      .ws-manual input:focus{outline:none;border-color:var(--accent)}
      .ws-status{margin:0;font:12.5px/1.45 system-ui,sans-serif;color:var(--dim)}
      .ws-status.err{color:#ff5a7a}
      .ws-status.warn{color:var(--amber)}
      .ws-note{margin:0;font:12.5px/1.45 system-ui,sans-serif;color:var(--dim)}
      .ws-recent-list{display:flex;flex-direction:column;gap:6px}
      .ws-recent-row{display:flex;align-items:center;gap:6px}
      .ws-recent-pick{all:unset;box-sizing:border-box;flex:1;min-width:0;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border:1px solid var(--line);border-radius:9px;background:var(--surface);text-align:left}
      .ws-recent-pick:hover:not(:disabled),.ws-recent-pick:focus-visible:not(:disabled){border-color:var(--accent);outline:none}
      .ws-recent-pick.active{border-color:color-mix(in srgb,var(--accent) 55%,var(--line));background:color-mix(in srgb,var(--accent) 9%,var(--surface))}
      .ws-recent-pick:disabled{opacity:.58;cursor:default}
      .ws-recent-text{min-width:0;flex:1}
      .ws-recent-text b{display:block;font:600 13px/1.3 system-ui,sans-serif;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .ws-recent-text small{display:block;font:11px/1.35 'JetBrains Mono',monospace;color:var(--dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .ws-recent-rm{all:unset;box-sizing:border-box;cursor:pointer;width:30px;height:30px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:8px;border:1px solid transparent;color:var(--dim);font-size:16px}
      .ws-recent-rm:hover:not(:disabled){color:#ff5a7a;border-color:rgba(255,90,122,.35)}
      .ws-recent-rm:disabled{opacity:.45;cursor:default}
    `;
    document.head.append(st);
  }

  function ensureChip() {
    if (chip && chip.isConnected) return chip;
    const brand = document.querySelector('header .brand');
    if (!brand) return null;
    chip = document.getElementById('bWorkspace');
    if (!chip) {
      chip = document.createElement('button');
      chip.type = 'button';
      chip.id = 'bWorkspace';
      chip.className = 'hb workspace-chip';
      chip.setAttribute('aria-haspopup', 'dialog');
      chip.innerHTML = `${FOLDER_SVG}<span class="ws-chip-name">Папка</span>`;
      brand.insertAdjacentElement('afterend', chip);
    }
    chip.onclick = () => window.openWorkspaceDialog();
    return chip;
  }

  function paintChip() {
    const btn = ensureChip();
    if (!btn || !state) return;
    const label = state.name || 'Папка';
    const nameEl = btn.querySelector('.ws-chip-name');
    if (nameEl) nameEl.textContent = label;
    btn.dataset.external = state.isHome ? 'false' : 'true';
    btn.title = `Рабочая папка: ${state.current || label}${state.isHome ? ' (дом AllY)' : ' (внешний проект)'} — нажми, чтобы сменить`;
    btn.setAttribute('aria-label', `Рабочая папка: ${label}. Сменить рабочую папку`);
  }

  function ensureDialog() {
    if (dialog) return dialog;
    injectStyles();
    dialog = document.createElement('dialog');
    dialog.id = 'workspaceDialog';
    dialog.className = 'ws-dialog';
    dialog.setAttribute('aria-labelledby', 'wsTitle');
    dialog.innerHTML = `
      <div class="ws-head">
        <h2 id="wsTitle">Рабочая папка проекта</h2>
        <button type="button" class="ws-close" id="wsClose" aria-label="Закрыть">×</button>
      </div>
      <div class="ws-body" id="wsBody"></div>`;
    document.body.append(dialog);
    const closeAndReturn = () => {
      dialog.close();
      if (chip?.isConnected) chip.focus();
    };
    dialog.querySelector('#wsClose').onclick = closeAndReturn;
    dialog.addEventListener('click', e => { if (e.target === dialog) closeAndReturn(); });
    dialog.addEventListener('cancel', () => {
      setTimeout(() => { if (chip?.isConnected) chip.focus(); }, 0);
    });
    return dialog;
  }

  async function runAction(payload, { keepInputOnError = true } = {}) {
    if (pending || busy) return;
    pending = true;
    statusText = payload.action === 'pick' ? 'Открываю окно выбора папки…' : 'Переключаю рабочую папку…';
    statusError = false;
    const prevInput = dialog?.querySelector('#wsManualPath')?.value ?? '';
    renderDialog();
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-dzhinni': '1' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.error || 'Не удалось изменить рабочую папку');
      if (data.provider) window.renderProvider?.(data.provider);
      if (data.workspace) state = data.workspace;
      if (data.cancelled) {
        statusText = 'Выбор папки отменён.';
        statusError = false;
      } else if (payload.action === 'remove-recent') {
        statusText = 'Папка убрана из списка недавних.';
        statusError = false;
      } else if (data.changed) {
        statusText = `Рабочая папка переключена на «${state?.name || ''}».`;
        statusError = false;
      } else {
        statusText = `Папка «${state?.name || ''}» уже активна.`;
        statusError = false;
      }
      paintChip();
      renderDialog();
      if (!data.cancelled && !statusError && dialog?.querySelector('#wsManualPath') && payload.action === 'set') {
        dialog.querySelector('#wsManualPath').value = '';
      }
    } catch (error) {
      statusText = error.message || 'Не удалось изменить рабочую папку';
      statusError = true;
      renderDialog();
      if (keepInputOnError && dialog?.querySelector('#wsManualPath')) {
        dialog.querySelector('#wsManualPath').value = prevInput;
      }
    } finally {
      pending = false;
      renderDialog();
    }
  }

  function renderDialog() {
    if (!dialog || !dialog.open) return;
    const body = dialog.querySelector('#wsBody');
    const prevManual = body.querySelector('#wsManualPath')?.value ?? '';
    const ws = state || { home: '', homeName: 'AllY', current: '', name: 'Загрузка…', isHome: true, hasGit: false, fallbackFrom: null, recent: [] };
    const blocked = busy || pending;
    const recentHtml = (ws.recent || []).length
      ? ws.recent.map(item => `
        <div class="ws-recent-row">
          <button type="button" class="ws-recent-pick${item.active ? ' active' : ''}" data-ws-select="${esc(item.path)}" ${blocked || item.active || !item.exists ? 'disabled' : ''}>
            <span class="ws-recent-text">
              <b>${esc(item.name)}${item.isHome ? ' · Дом AllY' : ''}</b>
              <small>${esc(item.path)}</small>
            </span>
            <span class="ws-badge">${item.active ? 'активна' : !item.exists ? 'не найдена' : 'открыть'}</span>
          </button>
          ${!item.isHome && !item.active ? `<button type="button" class="ws-recent-rm" data-ws-remove="${esc(item.path)}" title="Убрать из недавних" aria-label="Убрать ${esc(item.name)} из недавних" ${blocked ? 'disabled' : ''}>×</button>` : ''}
        </div>`).join('')
      : '<p class="ws-note">Список недавних папок пока пуст.</p>';

    body.innerHTML = `
      <section class="ws-card">
        <div class="ws-card-top">
          <h3>Текущая рабочая папка</h3>
          <div class="ws-badges">
            <span class="ws-badge ${ws.isHome ? 'home' : 'ext'}">${ws.isHome ? 'Дом AllY' : 'Внешний проект'}</span>
            ${ws.hasGit ? '<span class="ws-badge">git</span>' : ''}
          </div>
        </div>
        <div class="ws-current-name">${esc(ws.name)}</div>
        <div class="ws-path">${esc(ws.current)}</div>
        ${ws.fallbackFrom ? `<p class="ws-status warn" role="status">Прежняя папка не найдена на диске (${esc(ws.fallbackFrom)}) — открыт дом AllY.</p>` : ''}
        <div class="ws-actions">
          <button type="button" class="ws-btn solid" id="wsPickBtn" ${blocked ? 'disabled' : ''}>Выбрать папку…</button>
        </div>
        <div class="ws-manual">
          <input id="wsManualPath" type="text" placeholder="Или вставь полный путь, например D:\\Projects\\my-app" autocomplete="off" ${blocked ? 'disabled' : ''}>
          <button type="button" class="ws-btn" id="wsSetBtn" ${blocked ? 'disabled' : ''}>Переключить</button>
        </div>
        ${busy ? '<p class="ws-status warn" role="status">Сейчас идёт ответ — сменить папку можно сразу после завершения.</p>' : ''}
        <p class="ws-status${statusError ? ' err' : ''}" id="wsStatus" role="status" aria-live="polite"${statusText ? '' : ' hidden'}>${esc(statusText)}</p>
      </section>
      <section class="ws-card">
        <h3>Недавние папки</h3>
        <div class="ws-recent-list">${recentHtml}</div>
      </section>
      <section class="ws-card">
        <div class="ws-card-top">
          <h3>Дом AllY</h3>
          <span class="ws-badge home">${esc(ws.homeName)}</span>
        </div>
        <div class="ws-path">${esc(ws.home)}</div>
        <p class="ws-note">Память, навыки, задачи и история беседы всегда остаются здесь — даже когда ты переключаешь папку проекта.</p>
        ${ws.isHome ? '' : `<div class="ws-actions"><button type="button" class="ws-btn" id="wsHomeBtn" ${blocked ? 'disabled' : ''}>Вернуться в дом AllY</button></div>`}
      </section>`;

    const input = body.querySelector('#wsManualPath');
    if (input && prevManual) input.value = prevManual;
    body.querySelector('#wsPickBtn').onclick = () => void runAction({ action: 'pick' });
    body.querySelector('#wsSetBtn').onclick = () => {
      const path = body.querySelector('#wsManualPath')?.value?.trim() || '';
      if (path) void runAction({ action: 'set', path });
    };
    input?.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const path = input.value.trim();
        if (path) void runAction({ action: 'set', path });
      }
    });
    const homeBtn = body.querySelector('#wsHomeBtn');
    if (homeBtn) homeBtn.onclick = () => void runAction({ action: 'home' });
    body.querySelectorAll('[data-ws-select]').forEach(btn => {
      btn.onclick = () => void runAction({ action: 'set', path: btn.dataset.wsSelect }, { keepInputOnError: false });
    });
    body.querySelectorAll('[data-ws-remove]').forEach(btn => {
      btn.onclick = () => void runAction({ action: 'remove-recent', path: btn.dataset.wsRemove });
    });
  }

  window.updateWorkspaceUI = (workspace, isBusy = false) => {
    if (workspace && typeof workspace === 'object') state = workspace;
    busy = Boolean(isBusy);
    paintChip();
    renderDialog();
  };

  window.openWorkspaceDialog = async () => {
    ensureChip();
    const dlg = ensureDialog();
    statusText = '';
    statusError = false;
    if (!dlg.open && typeof dlg.showModal === 'function') dlg.showModal();
    renderDialog();
    try {
      const res = await fetch('/api/workspace');
      if (res.ok) {
        const data = await res.json();
        if (data.workspace) state = data.workspace;
        busy = Boolean(data.busy);
        paintChip();
        renderDialog();
      }
    } catch {}
  };

  document.addEventListener('DOMContentLoaded', async () => {
    injectStyles();
    ensureChip();
    if (!state) {
      try {
        const res = await fetch('/api/workspace');
        if (res.ok) {
          const data = await res.json();
          if (data.workspace) window.updateWorkspaceUI(data.workspace, Boolean(data.busy));
        }
      } catch {}
    } else {
      paintChip();
    }
  });
})();
