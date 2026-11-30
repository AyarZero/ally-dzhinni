(() => {
  'use strict';
  if (typeof document === 'undefined' || window.openChatSearch) return;
  const $ = id => document.getElementById(id);
  const LIMIT = 20;
  let dialog, previousFocus, timer, searchAbort, contextAbort, searchVersion = 0, contextVersion = 0;
  let who = '', sort = 'relevance', offset = 0, total = 0, context = [], copyVersion = 0;
  const visible = el => el?.isConnected && !el.disabled && el.getClientRects().length > 0;
  const speaker = value => ({ ty: 'владелец', ya: 'Джинни', dzhinni: 'Джинни' })[value] || String(value || 'Сообщение');
  const time = value => {
    const date = new Date(value);
    return value && !Number.isNaN(date.getTime()) ? date.toLocaleString('ru-RU') : '';
  };
  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = String(text);
    return el;
  }
  function button(id, text, action) {
    const el = node('button', '', text);
    el.type = 'button';
    if (id) el.id = id;
    el.onclick = action;
    return el;
  }
  function styles() {
    if ($('chat-search-style')) return;
    const style = node('style');
    style.id = 'chat-search-style';
    style.textContent = `
      #chatSearchDialog,#istSearchBox,#bChatSearch{--cs-bg:var(--bg,#171716);--cs-panel:var(--pnl,var(--surface,#242422));--cs-raised:var(--pnl2,var(--surface-raised,#302e29));--cs-border:var(--bd,var(--line,#403b36));--cs-text:var(--tx,var(--ink,#eceae5));--cs-muted:var(--mut,var(--dim,#aaa79f));--cs-accent:var(--acc,var(--accent,#c98569));--cs-accent2:var(--acc2,var(--accent,#c98569));--cs-error:var(--err,#ff9ca8);font-family:var(--font,system-ui,sans-serif)}
      #bChatSearch.cs-qbtn{display:inline-flex;align-items:center;justify-content:center;flex:none;width:32px;min-width:32px;height:32px;padding:4px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--cs-muted);cursor:pointer}
      #bChatSearch.cs-qbtn:hover{color:var(--cs-text);background:var(--cs-raised);border-color:var(--cs-border)}
      #istSearchBox{display:flex;align-items:center;gap:6px;flex:1 1 240px;max-width:440px;color:var(--cs-text)}
      #istSearchInput{min-width:0;width:100%;flex:1}
      #istSearchBox input,#istSearchBox button{font:inherit;font-size:13px;padding:8px 10px;border:1px solid var(--cs-border);border-radius:8px;color:var(--cs-text);background:var(--cs-panel)}
      #chatSearchDialog{position:fixed;inset:0;z-index:950;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box;background:rgba(0,0,0,.62);backdrop-filter:blur(7px);color:var(--cs-text)}
      #chatSearchDialog[hidden]{display:none}
      #chatSearchDialog *{box-sizing:border-box}
      #chatSearchDialog .cs-card{display:flex;flex-direction:column;width:min(1080px,100%);height:82vh;max-height:calc(100dvh - 40px);overflow:hidden;border:1px solid var(--cs-border);border-radius:18px;background:var(--cs-panel);box-shadow:0 24px 90px #0007}
      #chatSearchDialog .cs-top{padding:18px 20px 12px;border-bottom:1px solid var(--cs-border);flex:none}
      #chatSearchDialog .cs-heading,#chatSearchDialog .cs-query,#chatSearchDialog .cs-filters,#csPager{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      #chatSearchDialog h2{margin:0;flex:1;font-size:19px;line-height:1.4;font-weight:650}
      #chatSearchDialog h3{margin:0;font-size:14px}
      #chatSearchDialog button,#chatSearchDialog select,#csInput{font:inherit;font-size:13px;color:var(--cs-text);background:var(--cs-raised);border:1px solid var(--cs-border);border-radius:8px;padding:8px 11px}
      #chatSearchDialog button{cursor:pointer}
      #chatSearchDialog button:disabled{opacity:.5;cursor:default}
      #chatSearchDialog button:hover:not(:disabled){border-color:var(--cs-accent)}
      #chatSearchDialog :focus-visible,#istSearchBox :focus-visible,#bChatSearch:focus-visible{outline:2px solid var(--cs-accent2);outline-offset:3px}
      #chatSearchDialog .cs-query{margin:14px 0 10px;flex-wrap:nowrap}
      #csInput{flex:1;min-width:0;background:var(--cs-bg);font-size:15px;padding:11px 12px}
      #csInput::placeholder,#istSearchInput::placeholder{color:var(--cs-muted);opacity:1}
      #chatSearchDialog [data-cs-who][aria-pressed=true]{border-color:var(--cs-accent);background:var(--cs-bg);box-shadow:inset 0 -2px var(--cs-accent);font-weight:650}
      #csSort{margin-left:auto}#csMeta{min-height:20px;margin:10px 0 0;color:var(--cs-muted);font-size:12px;line-height:1.5}
      #csMeta.cs-error{color:var(--cs-error)}
      #chatSearchDialog .cs-body{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);flex:1;min-height:0}
      #chatSearchDialog .cs-results-side{display:flex;flex-direction:column;min-height:0;min-width:0}
      #csResults{flex:1;min-height:0;overflow:auto;padding:14px;overscroll-behavior:contain}
      #chatSearchDialog .cs-hit{display:block;width:100%;text-align:left;background:var(--cs-bg);margin:0 0 10px;padding:13px;border-radius:10px}
      #chatSearchDialog .cs-hit.is-active{border-color:var(--cs-accent);box-shadow:inset 3px 0 var(--cs-accent)}
      #chatSearchDialog .cs-meta{display:flex;flex-wrap:wrap;gap:6px 9px;align-items:center;color:var(--cs-muted);font-size:11px;margin-bottom:8px}
      #chatSearchDialog .cs-badge{color:var(--cs-text);font-weight:650}
      #chatSearchDialog .cs-engine{border:1px solid var(--cs-border);padding:1px 5px;border-radius:5px}
      #chatSearchDialog .cs-text{font-size:13px;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere}
      #chatSearchDialog mark{color:#fff3d4;background:#72501e;border-radius:3px;padding:0 2px}
      #chatSearchDialog .cs-empty{padding:28px 12px;color:var(--cs-muted);font-size:14px;line-height:1.7}
      #csPager{justify-content:center;padding:10px;border-top:1px solid var(--cs-border);font-size:12px;flex:none}
      #chatSearchDialog .cs-context-side{min-width:0;min-height:0;display:flex;flex-direction:column;border-left:1px solid var(--cs-border);background:var(--cs-bg)}
      #chatSearchDialog .cs-context-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 16px;border-bottom:1px solid var(--cs-border)}
      #csContext{overflow:auto;min-height:0;padding:14px;overscroll-behavior:contain}
      #chatSearchDialog .cs-message{padding:12px;margin-bottom:10px;border:1px solid var(--cs-border);border-radius:10px;background:var(--cs-panel)}
      #chatSearchDialog .cs-message.is-target{border-color:var(--cs-accent);box-shadow:inset 3px 0 var(--cs-accent)}
      html[data-theme="light"] #chatSearchDialog mark{color:#4b3100;background:#ffe19a}
      html[data-theme="light"] #chatSearchDialog{--cs-error:var(--err,#a3263d);background:rgba(30,25,18,.35)}
      @media(max-width:700px){#chatSearchDialog{padding:8px}#chatSearchDialog .cs-card{height:94dvh;max-height:calc(100dvh - 16px);border-radius:12px}#chatSearchDialog .cs-top{padding:12px}#chatSearchDialog .cs-body{display:flex;flex-direction:column;overflow:auto}#chatSearchDialog .cs-results-side{flex:none;min-height:170px;max-height:48vh}#chatSearchDialog .cs-context-side{flex:1 0 220px;border-left:0;border-top:1px solid var(--cs-border)}#csContext{max-height:42vh}#csSort{margin-left:0}#chatSearchDialog .cs-filters{gap:6px}#chatSearchDialog .cs-filters button,#csSort{padding:7px 8px}}
    `;
    document.head.append(style);
  }
  function meta(text, error = false) {
    $('csMeta').textContent = text;
    $('csMeta').classList.toggle('cs-error', error);
  }
  function placeholder(el, text) { el.replaceChildren(node('p', 'cs-empty', text)); }
  async function request(url, options) {
    const response = await fetch(url, options);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data.error || data.ok === false) throw new Error(String(data.error || 'Ошибка запроса'));
    return data;
  }
  function ensureDialog() {
    if (dialog) return;
    styles();
    dialog = node('div'); dialog.id = 'chatSearchDialog'; dialog.hidden = true;
    // Static shell only; all remote content uses text nodes.
    dialog.innerHTML = `<section class="cs-card" role="dialog" aria-modal="true" aria-labelledby="csTitle">
      <div class="cs-top"><div class="cs-heading"><h2 id="csTitle">Поиск по переписке</h2><button id="csClose" type="button" aria-label="Закрыть поиск">✕</button></div>
      <div class="cs-query"><input id="csInput" type="search" placeholder="Найти в переписке…" aria-label="Поисковый запрос" autocomplete="off"><button id="csClear" type="button">Очистить</button></div>
      <div class="cs-filters" role="group" aria-label="Фильтры поиска"><button type="button" data-cs-who="" aria-pressed="true">Все</button><button type="button" data-cs-who="ty" aria-pressed="false">владелец</button><button type="button" data-cs-who="ya" aria-pressed="false">Джинни</button>
      <select id="csSort" aria-label="Порядок результатов"><option value="relevance">По точности</option><option value="newest">Сначала новые</option></select><button id="csRebuild" type="button">Обновить индекс</button></div><p id="csMeta" role="status" aria-live="polite"></p></div>
      <div class="cs-body"><div class="cs-results-side"><div id="csResults" role="listbox" aria-label="Результаты поиска"></div><div id="csPager" aria-label="Страницы результатов"></div></div>
      <aside class="cs-context-side"><div class="cs-context-head"><h3>Контекст · ±3 сообщения</h3><button id="csCopyCtx" type="button" disabled>Копировать</button></div><div id="csContext" aria-live="polite"></div></aside></div></section>`;
    document.body.append(dialog);
    $('csClose').onclick = closeChatSearch;
    dialog.onclick = e => { if (e.target === dialog) closeChatSearch(); };
    $('csInput').oninput = () => schedule();
    $('csInput').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); runSearch(true); } };
    $('csClear').onclick = () => { $('csInput').value = ''; runSearch(true); $('csInput').focus(); };
    dialog.querySelectorAll('[data-cs-who]').forEach(el => {
      el.onclick = () => {
        who = el.dataset.csWho;
        dialog.querySelectorAll('[data-cs-who]').forEach(chip => chip.setAttribute('aria-pressed', String(chip === el)));
        runSearch(true);
      };
    });
    $('csSort').onchange = () => { sort = $('csSort').value; runSearch(true); };
    $('csRebuild').onclick = rebuild;
    $('csCopyCtx').onclick = copyContext;
  }
  function cancelContext() {
    contextVersion++; contextAbort?.abort(); context = []; copyVersion++;
    $('csCopyCtx').disabled = true; $('csCopyCtx').textContent = 'Копировать';
    placeholder($('csContext'), 'Выберите результат, чтобы увидеть контекст ±3 сообщения');
  }
  function invalidateSearch() {
    clearTimeout(timer); searchVersion++; searchAbort?.abort();
    $('csResults').removeAttribute('aria-busy');
    $('csPager').replaceChildren(); cancelContext();
  }
  function schedule() {
    invalidateSearch();
    placeholder($('csResults'), 'Ожидание ввода…');
    meta(''); timer = setTimeout(() => runSearch(true), 220);
  }
  async function status(version) {
    try {
      const data = await request('/api/chat/search/status');
      if (version === searchVersion && !dialog.hidden) meta(`В индексе: ${Number(data.totalIndexed) || 0} сообщений`);
    } catch (error) {
      if (version === searchVersion && !dialog.hidden) meta(`Не удалось прочитать состояние индекса: ${error.message}`, true);
    }
  }
  async function runSearch(reset = false) {
    invalidateSearch();
    if (reset) offset = 0;
    const version = searchVersion, q = $('csInput').value.trim();
    if (!q) {
      placeholder($('csResults'), 'Введите слово или фразу, чтобы найти сообщение во всей переписке.');
      meta('Читаю состояние индекса…'); status(version); return;
    }
    const controller = new AbortController(); searchAbort = controller;
    placeholder($('csResults'), 'Ищу сообщения…');
    $('csResults').setAttribute('aria-busy', 'true'); meta('Поиск…');
    try {
      const params = new URLSearchParams({ q, who, sort, limit: String(LIMIT), offset: String(offset) });
      const data = await request(`/api/chat/search?${params}`, { signal: controller.signal });
      if (version !== searchVersion || dialog.hidden) return;
      total = Math.max(0, Number(data.total) || 0);
      if (total && offset >= total) { offset = Math.floor((total - 1) / LIMIT) * LIMIT; runSearch(); return; }
      const ms = Math.round((Number(data.tookMs) || 0) * 10) / 10;
      meta(`Найдено: ${total} · ${ms} мс`);
      renderHits(Array.isArray(data.hits) ? data.hits : []); renderPager();
    } catch (error) {
      if (version !== searchVersion || controller.signal.aborted || dialog.hidden) return;
      placeholder($('csResults'), 'Не удалось выполнить поиск. Повторите ввод или нажмите Enter.');
      meta(`Ошибка поиска: ${error.message}`, true);
    } finally {
      if (version === searchVersion) $('csResults').removeAttribute('aria-busy');
    }
  }
  function messageHeader(message) {
    const header = node('div', 'cs-meta');
    header.append(node('span', 'cs-badge', speaker(message.who)), node('span', '', time(message.at)));
    if (message.engine) header.append(node('span', 'cs-engine', message.engine));
    if (message.lineNo !== undefined) header.append(node('span', '', `#${message.lineNo}`));
    return header;
  }
  function renderHits(hits) {
    const list = $('csResults'); list.replaceChildren(); list.scrollTop = 0;
    if (!hits.length) { placeholder(list, 'Ничего не найдено. Попробуйте другую фразу или сбросьте фильтр на «Все».'); return; }
    hits.forEach(hit => {
      const card = button('', '', () => selectHit(card, hit.lineNo));
      card.className = 'cs-hit'; card.setAttribute('role', 'option'); card.setAttribute('aria-selected', 'false');
      card.append(messageHeader(hit));
      const body = node('div', 'cs-text');
      if (Array.isArray(hit.highlights) && hit.highlights.length) {
        hit.highlights.forEach(chunk => {
          if (!chunk || typeof chunk.text !== 'string') return;
          const text = document.createTextNode(chunk.text);
          if (chunk.match === true) { const mark = document.createElement('mark'); mark.append(text); body.append(mark); }
          else body.append(text);
        });
      } else body.textContent = String(hit.snippet ?? hit.text ?? '');
      card.append(body); list.append(card);
      card.onkeydown = e => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const cards = [...list.querySelectorAll('.cs-hit')], index = cards.indexOf(card);
        cards[e.key === 'Home' ? 0 : e.key === 'End' ? cards.length - 1 : (index + (e.key === 'ArrowDown' ? 1 : -1) + cards.length) % cards.length].focus();
      };
    });
    if (window.innerWidth > 700) selectHit(list.firstElementChild, hits[0].lineNo);
  }
  function renderPager() {
    const pages = Math.max(1, Math.ceil(total / LIMIT)), page = Math.floor(offset / LIMIT) + 1;
    const back = button('', 'Назад', () => { offset -= LIMIT; runSearch(); });
    const next = button('', 'Вперёд', () => { offset += LIMIT; runSearch(); });
    back.disabled = offset === 0; next.disabled = offset + LIMIT >= total;
    $('csPager').replaceChildren(back, node('span', '', `Стр. ${page} из ${pages}`), next);
  }
  async function selectHit(card, lineNo) {
    cancelContext();
    dialog.querySelectorAll('.cs-hit').forEach(el => { el.classList.toggle('is-active', el === card); el.setAttribute('aria-selected', String(el === card)); });
    const version = contextVersion, controller = new AbortController(); contextAbort = controller;
    placeholder($('csContext'), 'Загружаю контекст…');
    try {
      const params = new URLSearchParams({ lineNo: String(lineNo), before: '3', after: '3' });
      const data = await request(`/api/chat/context?${params}`, { signal: controller.signal });
      if (version !== contextVersion || dialog.hidden) return;
      context = Array.isArray(data.messages) ? data.messages : [];
      if (!context.length && data.target) context = [data.target];
      $('csContext').replaceChildren(); $('csContext').scrollTop = 0;
      context.forEach(message => {
        const item = node('article', 'cs-message');
        item.classList.toggle('is-target', String(message.lineNo) === String(data.targetLineNo ?? lineNo));
        item.append(messageHeader(message), node('div', 'cs-text', message.text ?? message.content ?? ''));
        $('csContext').append(item);
      });
      if (!context.length) placeholder($('csContext'), 'Контекст недоступен.');
      $('csCopyCtx').disabled = !context.length;
    } catch (error) {
      if (version === contextVersion && !controller.signal.aborted && !dialog.hidden) placeholder($('csContext'), `Не удалось загрузить контекст: ${error.message}. Нажмите результат ещё раз.`);
    }
  }
  async function copyContext() {
    const version = ++copyVersion;
    try {
      await navigator.clipboard.writeText(context.map(m => `${speaker(m.who)} [${time(m.at)}]: ${m.text ?? m.content ?? ''}`).join('\n\n'));
      if (version !== copyVersion || dialog.hidden) return;
      $('csCopyCtx').textContent = 'Скопировано';
      setTimeout(() => { if (version === copyVersion) $('csCopyCtx').textContent = 'Копировать'; }, 1800);
    } catch {
      if (version === copyVersion && !dialog.hidden) meta('Не удалось скопировать: проверьте разрешение буфера обмена.', true);
    }
  }
  async function rebuild() {
    const btn = $('csRebuild'); if (btn.disabled) return;
    btn.disabled = true; meta('Обновляю индекс…');
    try {
      await request('/api/chat/search/rebuild', { method: 'POST', headers: { 'x-dzhinni': '1' } });
      if (!dialog.hidden) await runSearch(true);
    } catch (error) { if (!dialog.hidden) meta(`Не удалось обновить индекс: ${error.message}`, true); }
    finally { btn.disabled = false; }
  }
  function openChatSearch(query) {
    ensureDialog();
    if (dialog.hidden) previousFocus = document.activeElement;
    dialog.hidden = false;
    if (typeof query === 'string') $('csInput').value = query;
    $('csInput').focus(); runSearch(true);
  }
  function closeChatSearch() {
    if (!dialog || dialog.hidden) return;
    invalidateSearch(); dialog.hidden = true;
    const target = visible($('bChatSearch')) ? $('bChatSearch') : previousFocus;
    if (visible(target)) target.focus();
  }
  function entries() {
    styles();
    const header = document.querySelector('header'), quick = header?.querySelector('.quick-actions');
    let entry = $('bChatSearch');
    if (!entry && header) {
      entry = button('bChatSearch', '', () => openChatSearch()); entry.className = 'cs-qbtn';
      entry.title = 'Поиск по переписке (Ctrl+Shift+F)'; entry.setAttribute('aria-label', 'Поиск по переписке');
      entry.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg>';
      if (quick) quick.prepend(entry); else header.insertBefore(entry, header.querySelector('.st'));
    } else if (entry && quick && entry.parentElement !== quick) quick.prepend(entry);
    const top = document.querySelector('#vIst .wtop');
    if (top && !$('istSearchBox')) {
      const box = node('div'); box.id = 'istSearchBox';
      const input = node('input'); input.id = 'istSearchInput'; input.type = 'search';
      input.placeholder = 'Найти в переписке…'; input.setAttribute('aria-label', 'Найти в переписке');
      const go = () => openChatSearch(input.value);
      input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go(); } };
      box.append(input, button('istSearchGo', 'Найти', go)); top.insertBefore(box, $('iNow'));
    }
  }
  window.addEventListener('keydown', e => {
    const key = String(e.key || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === 'KeyF' || key === 'f' || key === 'а')) {
      e.preventDefault(); e.stopPropagation(); openChatSearch(); return;
    }
    if (!dialog || dialog.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeChatSearch(); return; }
    if (e.key === 'Tab') {
      const controls = [...dialog.querySelectorAll('button,input,select,[tabindex="0"]')].filter(visible);
      const first = controls[0], last = controls[controls.length - 1];
      if (!dialog.contains(document.activeElement) || (e.shiftKey && document.activeElement === first) || (!e.shiftKey && document.activeElement === last)) {
        e.preventDefault(); (e.shiftKey ? last : first)?.focus();
      }
    }
  }, true);
  window.openChatSearch = openChatSearch; window.closeChatSearch = closeChatSearch;
  function init() {
    entries();
    const observer = new MutationObserver(entries);
    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), 5000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
