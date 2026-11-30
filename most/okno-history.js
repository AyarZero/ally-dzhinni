let historyView = 'milestones', historyNext = null, historyRequest = 0;

function historyOptions(select, values, first, label = value => value) {
  const chosen = select.value;
  select.replaceChildren(new Option(first, ''), ...values.map(value => new Option(label(value), value)));
  select.value = values.includes(chosen) ? chosen : '';
}

function historyDayLabel(day) {
  return day.slice(8, 10) + '.' + day.slice(5, 7) + '.' + day.slice(0, 4);
}

async function loadIst(day, append = false, anchor = '') {
  const request = ++historyRequest;
  const body = $('#iBody'), milestones = historyView === 'milestones';
  const filters = $('#iFilters'), details = $('#iDetails'), more = $('#iMore'), status = $('#iStatus');
  filters.hidden = !milestones;
  details.hidden = milestones;
  for (const button of [$('#iMilestones'), $('#iDay')]) {
    const active = button.id === (milestones ? 'iMilestones' : 'iDay');
    button.classList.toggle('on', active);
    button.setAttribute('aria-pressed', String(active));
  }
  more.hidden = true;
  status.textContent = 'Загружаю…';
  if (!append) body.replaceChildren();
  const params = milestones ? new URLSearchParams({ view: 'milestones',
    project: $('#iProject').value, month: $('#iMonth').value, source: $('#iSource').value,
    query: $('#iQuery').value, offset: append ? historyNext : 0 })
    : new URLSearchParams(day ? { den: day } : {});
  try {
    const response = await fetch('/api/istoriya?' + params);
    if (!response.ok) throw new Error();
    const result = await response.json();
    if (request !== historyRequest) return;
    if (!milestones) {
      if (!result.dni) throw new Error();
      istDen = result.den;
      status.textContent = '';
      renderIstDay(result);
      const source = anchor && document.getElementById(anchor);
      if (source) {
        source.focus({ preventScroll: true });
        source.scrollIntoView({ block: 'center' });
      }
      return;
    }
    if (!result.rows) throw new Error();
    historyOptions($('#iProject'), result.projects, 'Все проекты');
    historyOptions($('#iMonth'), result.months, 'Весь период', value =>
      new Date(value + '-01T12:00:00').toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }));
    for (const row of result.rows) {
      const item = document.createElement('article');
      item.className = 'it resh';
      const label = row.kind === 'result' ? 'Результат' : '★ Решение';
      const origin = row.source === 'manual' ? 'Ручная запись'
        : row.archive ? 'Дневная сводка · архив исходников есть' : 'Дневная сводка · без привязки к архиву';
      item.innerHTML = `<b>${historyDayLabel(row.day)}</b><div>
        <i>${esc([label, ...row.projects, origin].join(' · '))}</i>
        <span>${esc(row.text)}</span>
        <button type="button" class="chipf" data-history-day="${esc(row.day)}" data-history-source="${esc(row.id)}">Открыть день</button>
      </div>`;
      body.append(item);
    }
    status.textContent = result.total ? `Найдено вех: ${result.total}` : 'По этим фильтрам вех нет.';
    historyNext = result.next;
    more.hidden = historyNext === null;
  } catch {
    if (request !== historyRequest) return;
    status.textContent = 'Не удалось загрузить историю. Нажми «Обновить».';
  }
}

function renderIstDay({ den: day, dni, sobytiya }) {
  const select = $('#iDni'), body = $('#iBody');
  select.replaceChildren(...dni.map(value => new Option(historyDayLabel(value), value)));
  if (!dni.includes(day)) select.append(new Option(historyDayLabel(day), day));
  select.value = day;
  const counts = { ty: 0, ya: 0, hod: 0, resh: 0 };
  let html = '', steps = [];
  const flush = () => {
    if (!steps.length) return;
    const count = steps.length;
    html += `<details class="ig"><summary><b>${tmS(steps[0].at)}</b>
      <span>${count} ${plur(count, 'действие', 'действия', 'действий')}</span></summary>
      <div class="igl">${steps.map(step => `<div class="hl"><b>${tm(step.at)}</b><span>${esc(step.text)}</span></div>`).join('')}</div></details>`;
    steps = [];
  };
  for (const row of sobytiya) {
    if (!(row.vid in counts)) continue;
    counts[row.vid]++;
    if (row.vid === 'hod') { steps.push(row); continue; }
    flush();
    const label = row.vid === 'ty' ? 'владелец' : row.vid === 'ya' ? 'Джинни'
      : row.source === 'summary' ? (row.kind === 'result' ? 'Результат · дневная сводка' : '★ Решение · дневная сводка')
      : '★ Решение · ручная запись';
    const value = esc(row.text || '');
    const text = (row.text || '').length > 420
      ? `<details><summary>${esc(row.text.slice(0, 180))}… <span>Раскрыть</span></summary><span>${value}</span></details>` : `<span>${value}</span>`;
    const anchor = row.id ? ` id="${esc(row.id)}" tabindex="-1"` : '';
    html += `<div class="it ${row.vid}"${anchor}><b>${row.source === 'summary' ? '' : tmS(row.at)}</b><div><i>${label}</i>${text}${mFiles(row.files)}</div></div>`;
  }
  flush();
  body.classList.toggle('nohod', !$('#iHod').checked);
  body.innerHTML = html ? `<div class="isum">Сообщения ${counts.ty} · ответы ${counts.ya} · действия ${counts.hod} · вехи ${counts.resh}</div>${html}`
    : '<div class="empty">В этот день записей нет.</div>';
}

function openHistoryView(view, day, anchor) {
  historyView = view;
  loadIst(day, false, anchor);
}

$('#iMilestones').onclick = () => openHistoryView('milestones');
$('#iDay').onclick = () => openHistoryView('day', istDen);
$('#iDni').onchange = event => loadIst(event.target.value);
$('#iBody').onclick = event => {
  const button = event.target.closest('[data-history-day]');
  if (button) {
    openHistoryView('day', button.dataset.historyDay, button.dataset.historySource);
  }
};
$('#iHod').onchange = event => $('#iBody').classList.toggle('nohod', !event.target.checked);
$('#iNow').onclick = () => loadIst(istDen);
$('#iMore').onclick = () => loadIst(istDen, true);
$('#iFilters').onsubmit = event => { event.preventDefault(); loadIst(); };
for (const id of ['iProject', 'iMonth', 'iSource']) $('#' + id).onchange = () => loadIst();
