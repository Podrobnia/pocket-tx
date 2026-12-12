(function initializeDayPlanner() {
  'use strict';
  const {t, locale} = window.PocketI18n;
  const store = window.PocketPlanStore;
  const account = window.PocketAccountPlans;
  const icon = window.AtlasIcon;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const dialog = document.createElement('dialog');
  dialog.id = 'day-planner';
  dialog.setAttribute('aria-labelledby', 'planner-title');
  document.body.append(dialog);
  const find = selector => dialog.querySelector(selector);
  const placePicker = window.PocketPlacePicker.create(dialog, 'planner', updateAddButton);
  const sofiaDay = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Sofia', year:'numeric', month:'2-digit', day:'2-digit'});
  const sofiaTime = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Sofia', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
  let directory = () => [];
  let showOnMap;
  let places = new Map();
  let selectedDate;
  let editingVisit;
  let visits = [];
  let days = {};
  let travel = {};
  let username = '';
  let screen = 'loading';
  let requestVersion = 0;
  let busy = false;
  let refreshNeeded = false;
  let entryPlace = '';
  let resumeDraft = null;
  let lastViewed = null;
  let pendingAdd = null;
  let importConflict = null;

  function displayDate(date) {
    return new Intl.DateTimeFormat(locale(), {dateStyle:'full', timeZone:'UTC'})
      .format(new Date(date + 'T12:00:00Z'));
  }

  function updateDirectory() {
    const choices = directory();
    const nameCounts = new Map();
    const nameKey = place => place.groupId + '\u0000' + place.name;
    for (const place of choices) nameCounts.set(nameKey(place), (nameCounts.get(nameKey(place)) || 0) + 1);
    places = new Map(choices.map(place => {
      const event = eventStart(place);
      const detail = event ? [displayDate(event.day), event.time].filter(Boolean).join(' · ')
        : nameCounts.get(nameKey(place)) > 1 ? place.address : '';
      return [place.id, {...place, detail}];
    }));
  }

  function eventStart(place) {
    if (!place?.start) return null;
    const start = new Date(place.start);
    if (!Number.isFinite(start.getTime())) return null;
    const time = sofiaTime.format(start);
    return {day:sofiaDay.format(start), time:time === '00:00' ? '' : time};
  }

  function updateAddButton() {
    find('.planner-primary').disabled = !places.has(placePicker.snapshot().placeId);
  }

  function validPickerState(state) {
    if (state.placeId && !places.has(state.placeId)) return {...state, placeId:'', placeName:''};
    return state;
  }

  function actionButton(action, label, glyph, css = '', disabled = false) {
    return `<button type="button" class="planner-icon-btn ${css}" data-plan="${action}"
      title="${escape(label)}" aria-label="${escape(label)}"${disabled ? ' disabled' : ''}>${icon(glyph)}</button>`;
  }

  function stopRow(visit, index) {
    const place = places.get(visit.placeId);
    const snapshotName = window.PocketI18n.lang === 'bg' ? visit.nameBg : visit.nameEn;
    const name = place?.name || snapshotName || visit.name;
    const timeLabel = visit.time || t('Any time', 'Без определен час');
    const category = place?.categoryLabel || '';
    const editing = visit.id === editingVisit;
    let mapLink = '';
    if (place) {
      mapLink = actionButton('map', t('Show on map', 'Покажи на картата') + ' · ' + name, 'map');
    } else if (Number.isFinite(visit.lat) && Number.isFinite(visit.lng)) {
      const label = t('Open in Google Maps', 'Отвори в Google Карти') + ' · ' + name;
      mapLink = `<a class="planner-icon-btn" title="${escape(label)}" aria-label="${escape(label)}"
        href="https://www.google.com/maps/search/?api=1&amp;query=${visit.lat},${visit.lng}" target="_blank" rel="noopener noreferrer">${icon('external')}</a>`;
    }
    return `<li class="planner-stop" data-visit="${escape(visit.id)}">
      <span class="planner-number" aria-hidden="true">${index+1}</span>
      <div class="planner-stop-info"><strong class="planner-stop-name">${escape(name)}</strong>
        <div class="planner-stop-meta"><button type="button" class="planner-action planner-time" data-plan="edit-time"
          aria-label="${escape(t('Edit time for ', 'Промени часа за ') + name)}" title="${t('Edit time', 'Промени часа')}">${icon('clock')}${escape(timeLabel)}</button>${category ? `<span>${escape(category)}</span>` : ''}</div>
        ${editing ? `<form class="planner-edit-time"><label class="planner-field"><span>${t('Visit time', 'Час на посещение')}</span>
          <input type="time" name="visitTime" value="${escape(visit.time)}"></label><button class="action" type="submit">${t('Save', 'Запази')}</button>
          <button class="planner-action" type="button" data-plan="cancel-edit">${t('Cancel', 'Отказ')}</button></form>` : ''}
      </div>
      <div class="planner-stop-actions">
        ${mapLink}
        ${actionButton('up', t('Move up', 'Премести нагоре') + ' · ' + name, 'arrow-right', 'planner-move-up', index === 0)}
        ${actionButton('down', t('Move down', 'Премести надолу') + ' · ' + name, 'arrow-right', 'planner-move-down', index === visits.length-1)}
        ${actionButton('remove', t('Remove stop', 'Премахни мястото') + ' · ' + name, 'close', 'planner-remove')}
      </div>
    </li>`;
  }

  function message(text, error = false) {
    const node = find('.planner-status');
    node.classList.toggle('is-error', error);
    node.textContent = text;
  }

  function renderDay() {
    if (find('#planner-date').value !== selectedDate) find('#planner-date').value = selectedDate;
    find('#planner-date-title').textContent = displayDate(selectedDate);
    find('.planner-today').disabled = selectedDate === store.today();
    visits = days[selectedDate] || [];
    const journey = find('[data-plan="journey"]');
    journey.hidden = !visits.length;
    journey.innerHTML = icon('route') + (travel[selectedDate] ? t('View travel plan','Виж маршрута') : t('Plan travel','Планирай маршрут'));
    const dates = Object.keys(days).filter(date => date !== selectedDate && days[date].length).sort();
    find('.planner-other-days').hidden = !dates.length;
    find('#planner-other-date').innerHTML = `<option value="">${t('Choose a day', 'Изберете ден')}</option>` +
      dates.map(date => `<option value="${escape(date)}">${escape(displayDate(date))}</option>`).join('');
    find('#planner-visit-list').innerHTML = visits.length ? `<ol class="planner-stops">${visits.map(stopRow).join('')}</ol>` :
      `<p class="planner-empty">${icon('route')}<span>${t('No stops planned for this day.', 'За този ден няма планирани посещения.')}</span></p>`;
  }

  function header() {
    return `<header class="planner-header"><span class="planner-mark">${icon('calendar')}</span><h2 id="planner-title" tabindex="-1"><span class="stacked-label">${t('Day Planner', 'Планирай ден')}</span></h2>
      ${actionButton('close', t('Close planner', 'Затвори дневния план'), 'close', 'planner-close')}</header>`;
  }

  function renderGate() {
    dialog.classList.add('planner-gated');
    let text = t('Opening your planner…', 'Зареждане на плана…');
    let action = '';
    if (screen === 'error' || screen === 'logout-error') {
      text = screen === 'logout-error'
        ? t('Sign-out could not be confirmed. Reconnect and check your account.', 'Изходът от профила не бе потвърден. Проверете връзката и профила си.')
        : t('Your planner could not be loaded. Check your connection and try again.',
          'Планът не можа да се зареди. Проверете връзката си и опитайте отново.');
      action = `<button class="action" data-plan="retry">${t('Try again','Опитайте отново')}</button>`;
    }
    dialog.innerHTML = `<div class="planner-shell">${header()}<p class="planner-intro" role="status">${text}</p>${action}</div>`;
  }

  function render(pickerState = {}, time = '') {
    dialog.classList.remove('planner-gated');
    dialog.innerHTML = `<div class="planner-shell">${header()}
      <div class="planner-account"><span>${t('Signed in as','Профил')} <b>${escape(username)}</b></span>
        <button type="button" class="planner-action" data-plan="logout">${t('Sign out','Изход')}</button></div>
      <div class="planner-datebar">
        ${actionButton('prev', t('Previous day', 'Предишен ден'), 'arrow-right', 'planner-prev')}
        <label><span class="sr-only">${t('Plan date', 'Дата на плана')}</span><input aria-controls="planner-itinerary" id="planner-date" type="date" min="0001-01-01" max="9999-12-31" required></label>
        ${actionButton('next', t('Next day', 'Следващ ден'), 'arrow-right', 'planner-next')}
        <button type="button" data-plan="today" class="planner-action planner-today">${t('Today', 'Днес')}</button>
      </div>
      <div class="planner-body">
        <section class="planner-itinerary" id="planner-itinerary" aria-labelledby="planner-date-title">
          <h3 id="planner-date-title" tabindex="-1" aria-live="polite" aria-atomic="true"></h3>
          <button type="button" class="action plan-journey" data-plan="journey" aria-haspopup="dialog" hidden></button>
          <div id="planner-visit-list"></div>
          <label class="planner-field planner-other-days" hidden><span>${t('Other planned days', 'Други дни с планове')}</span><select id="planner-other-date"></select></label>
        </section>
        <form class="planner-add" aria-labelledby="planner-add-title"><h3 id="planner-add-title">${t('Add a stop', 'Добави място')}</h3>
          ${placePicker.render([...places.values()], validPickerState(pickerState))}
          <div class="planner-add-row"><label class="planner-field"><span>${t('Time (optional)', 'Час (по желание)')}</span><input type="time" id="planner-time" value="${escape(time)}"></label>
            <button type="submit" class="action primary planner-primary">${icon('plus')}${t('Add to plan', 'Добави в плана')}</button></div>
        </form></div>
      <p class="planner-status" role="status" aria-live="polite"></p>
      <section class="planner-import" hidden></section>
    </div>`;
    updateAddButton();
    renderDay();
    updateImport();
  }

  function updateImport() {
    const section = find('.planner-import');
    section.hidden = !account.hasLegacy(username);
    if (section.hidden) { importConflict = null; section.replaceChildren(); return; }
    if (!importConflict) {
      section.innerHTML = `<p>${t('This browser has plans saved outside your account. Move them to your account if they belong to you.',
        'В браузъра има планове, запазени извън профила. Ако са ваши, можете да ги преместите в своя профил.')}</p>
        <button type="button" class="action" data-plan="import">${t('Move browser plans to', 'Премести плановете в профил')} ${escape(username)}</button>`;
      return;
    }
    const {name, nameEn, nameBg, date, accountTime, browserTime} = importConflict;
    const place = escape((window.PocketI18n.lang === 'bg' ? nameBg : nameEn) || name);
    const dateLabel = escape(displayDate(date));
    const anyTime = t('Any time','Без определен час');
    section.innerHTML = `<p>${t(`Choose a visit time for <strong>${place}</strong> on ${dateLabel}.`,
      `Изберете час за посещението на <strong>${place}</strong> на ${dateLabel}.`)}</p><div class="planner-import-choices">
      <button type="button" class="action" data-plan="keep-account-time">${t('Keep account time','Запази часа от профила')} · ${escape(accountTime || anyTime)}</button>
      <button type="button" class="action" data-plan="use-browser-time">${t('Use browser time','Използвай часа от браузъра')} · ${escape(browserTime || anyTime)}</button></div>`;
  }

  function changeDay(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '0001-01-01') return;
    selectedDate = date;
    lastViewed = {username, date};
    editingVisit = null;
    message('');
    renderDay();
  }

  function captureDraft() {
    return {username, date:selectedDate, editingVisit, pendingAdd, importConflict,
      pickerState:placePicker.snapshot(), time:find('#planner-time').value,
      editTime:find('.planner-edit-time input')?.value};
  }

  function clearAccount(remember = false) {
    if (remember && screen === 'ready') resumeDraft = captureDraft();
    else if (!remember) resumeDraft = null;
    requestVersion++;
    selectedDate = null;
    editingVisit = null;
    pendingAdd = null;
    importConflict = null;
    days = {};
    travel = {};
    visits = [];
    username = '';
    busy = false;
    refreshNeeded = false;
    screen = 'loading';
    dialog.removeAttribute('aria-busy');
    dialog.replaceChildren();
  }

  function open(placeId = '', requireSignIn = false) {
    if (window.PocketAccountSession.showSecureConnection('planner', placeId)) return;
    window.PocketJournal.signInFor('planner', user => {
      entryPlace = placeId;
      if (!dialog.open) dialog.showModal();
      load(false, user);
      dialog.scrollTop = 0;
    }, requireSignIn);
  }

  function reopenAccount() {
    lastViewed = null;
    dialog.close();
    open(entryPlace, true);
  }

  async function load(remember = false, signedInUser) {
    clearAccount(remember);
    if (!dialog.open) return;
    renderGate();
    if (document.hidden) return;
    const version = requestVersion;
    try {
      const state = await account.open(signedInUser);
      if (version !== requestVersion || !dialog.open) return;
      if (!state.user) {
        reopenAccount();
        return;
      }
      username = state.user.username;
      days = state.days;
      travel = state.travel || {};
      const draft = resumeDraft?.username === username ? resumeDraft : null;
      resumeDraft = null;
      updateDirectory();
      const event = eventStart(places.get(entryPlace));
      const today = store.today();
      const upcoming = event && event.day >= today;
      selectedDate = upcoming ? event.day : draft?.date || (lastViewed?.username === username ? lastViewed.date : today);
      lastViewed = {username, date:selectedDate};
      editingVisit = draft?.editingVisit;
      pendingAdd = draft?.pendingAdd;
      importConflict = draft?.importConflict || null;
      screen = 'ready';
      render(draft?.pickerState || {placeId:entryPlace}, draft?.time ?? (upcoming ? event.time : ''));
      if (draft?.editTime !== undefined && find('.planner-edit-time input')) find('.planner-edit-time input').value = draft.editTime;
      if (!draft || !placePicker.restoreFocus(draft.pickerState)) {
        (entryPlace ? find('#planner-date') : find('#planner-title')).focus({preventScroll:true});
      }
      entryPlace = '';
      if (refreshNeeded) changedElsewhere();
    } catch (error) {
      if (version !== requestVersion || !dialog.open) return;
      clearAccount();
      if (error.status === 401) { reopenAccount(); return; }
      screen = 'error';
      renderGate();
    }
  }

  function lock(value) {
    busy = value;
    dialog.setAttribute('aria-busy', String(value));
    for (const section of dialog.querySelectorAll('.planner-body, .planner-datebar, .planner-account, .planner-import')) section.inert = value;
  }

  function changedElsewhere() {
    if (!dialog.open) return;
    if (busy || screen === 'loading') { refreshNeeded = true; return; }
    if (screen === 'ready') load(true);
  }

  async function mutate(operation, success, progress = t('Saving…', 'Запазване…')) {
    if (busy || screen !== 'ready') return false;
    const version = requestVersion;
    const owner = username;
    lock(true);
    message(progress);
    try {
      const result = await operation(owner);
      if (version !== requestVersion || !dialog.open) {
        if (username === owner) changedElsewhere();
        return false;
      }
      days = result.days;
      travel = result.travel || {};
      editingVisit = null;
      renderDay();
      updateImport();
      message(success);
      return true;
    } catch (error) {
      if (version !== requestVersion || !dialog.open) return false;
      if (error.status === 401) { load(); return false; }
      if (error.message === 'import_conflict' || error.message === 'import_changed') {
        if (error.days) { days = error.days; preserveEditing(renderDay); }
        importConflict = error.conflict || null;
        updateImport();
        message(importConflict
          ? t('Choose which time to keep to continue moving your plans.', 'Изберете кой час да запазите, за да продължите преместването.')
          : t('The browser plan changed during the move. Finish editing it and try again.', 'Планът в браузъра е променен по време на преместването. Завършете редактирането и опитайте отново.'), true);
        return false;
      }
      if (error.status === 404) {
        await load(true);
        if (screen === 'ready' && username === owner) message(t('This stop is no longer in this day’s plan.', 'Това място вече не е в плана за деня.'), true);
        return false;
      }
      message(t('Couldn’t save this change to your account. Try again.', 'Промяната не можа да се запази в профила ви. Опитайте отново.'), true);
      return false;
    } finally {
      if (version === requestVersion && dialog.open) {
        lock(false);
        if (refreshNeeded) {
          refreshNeeded = false;
          setTimeout(() => { if (version === requestVersion) changedElsewhere(); }, 0);
        }
      }
    }
  }

  function focusVisit(id, action) {
    const row = Array.from(dialog.querySelectorAll('[data-visit]')).find(el => el.dataset.visit === id);
    const control = row?.querySelector(`[data-plan="${action}"]:not(:disabled)`) || row?.querySelector('[data-plan="edit-time"]');
    (control || find('#planner-date-title')).focus({preventScroll:true});
  }

  function preserveEditing(update) {
    const active = document.activeElement;
    const row = active?.closest('[data-visit]');
    const timeDraft = find('.planner-edit-time input')?.value;
    update();
    const timeField = find('.planner-edit-time input');
    if (timeField && timeDraft !== undefined) timeField.value = timeDraft;
    if (!active || active.isConnected) return;
    if (active.name === 'visitTime' && timeField) timeField.focus({preventScroll:true});
    else if (row) focusVisit(row.dataset.visit,active.dataset.plan || 'edit-time');
    else if (active.id) find('#' + CSS.escape(active.id))?.focus({preventScroll:true});
    else if (active.dataset.plan) find(`[data-plan="${CSS.escape(active.dataset.plan)}"]`)?.focus({preventScroll:true});
  }

  dialog.addEventListener('change', ({target}) => {
    if (target.id === 'planner-date') {
      if (target.value && target.validity.valid) changeDay(target.value);
      else target.value = selectedDate;
    }
    if (target.id === 'planner-other-date' && target.value) {
      changeDay(target.value);
      find('#planner-date-title').focus();
    }
  });
  dialog.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || screen !== 'ready') return;
    const form = event.target;
    if (form.matches('.planner-edit-time')) {
      const id = form.closest('[data-visit]').dataset.visit;
      const payload = {action:'time', date:selectedDate, id, time:form.elements.visitTime.value};
      if (await mutate(owner => account.change(owner,payload), t('Visit time saved.', 'Часът е запазен.'))) focusVisit(id,'edit-time');
    } else if (form.matches('.planner-add')) {
      const place = places.get(placePicker.snapshot().placeId);
      if (!place) return;
      const time = find('#planner-time').value;
      if (!pendingAdd || pendingAdd.date !== selectedDate || pendingAdd.visit.placeId !== place.id || pendingAdd.visit.time !== time) {
        const {name, nameEn, nameBg, lat, lng, category} = place;
        pendingAdd = {action:'add', date:selectedDate,
          visit:{id:crypto.randomUUID(), placeId:place.id, name, nameEn, nameBg, lat, lng, category, time}};
      }
      if (await mutate(owner => account.change(owner,pendingAdd),
        t('Added to your plan', 'Добавено в плана') + ' · ' + place.name)) {
        pendingAdd = null;
        find('#planner-time').value = '';
        placePicker.refresh([...places.values()], {});
        updateAddButton();
        find('#planner-place-trigger').focus({preventScroll:true});
      }
    }
  });
  dialog.addEventListener('click', async event => {
    const button = event.target.closest('button[data-plan]');
    if (!button) { if (event.target === dialog) dialog.close(); return; }
    const action = button.dataset.plan;
    if (action === 'close') { dialog.close(); return; }
    if (action === 'retry') { load(); return; }
    if (busy || screen !== 'ready') return;
    if (action === 'journey') {
      const date = selectedDate, owner = username;
      const order = visits.map(v => v.id);
      window.PocketTrips.open({date, owner, visits, settings:travel[date], onSaved(result) {
        if (dialog.open && username === owner && screen === 'ready') {
          days = result.days;
          travel = result.travel || {};
          renderDay();
        }
      }, order});
      return;
    }
    if (action === 'logout') {
      const owner = username;
      lastViewed = null;
      clearAccount();
      renderGate();
      const version = requestVersion;
      try {
        await account.logout(owner);
        if (version === requestVersion) load();
      } catch {
        if (version === requestVersion && dialog.open) {
          screen = 'logout-error';
          renderGate();
        }
      }
      return;
    }
    if (['import', 'keep-account-time', 'use-browser-time'].includes(action)) {
      const conflict = importConflict;
      if (action !== 'import' && !conflict) return;
      const operation = action === 'import' ? owner => account.importLegacy(owner)
        : owner => account.resolveImportConflict(owner, conflict, action === 'keep-account-time' ? 'account' : 'browser');
      const done = await mutate(operation, t('Browser plans moved into your account.', 'Плановете от браузъра са преместени в профила ви.'),
        t('Moving your browser plans…', 'Преместване на плановете от браузъра…'));
      if (done) { importConflict = null; updateImport(); }
      else if (screen === 'ready') find('[data-plan=keep-account-time]')?.focus();
      return;
    }
    if (action === 'today') { changeDay(store.today()); find('#planner-date').focus(); return; }
    if (action === 'prev' || action === 'next') {
      const delta = action === 'prev' ? -1 : 1;
      if ((delta > 0 && selectedDate < '9999-12-31') || (delta < 0 && selectedDate > '0001-01-01')) changeDay(store.shiftDate(selectedDate,delta));
      return;
    }
    const id = button.closest('[data-visit]')?.dataset.visit;
    const index = visits.findIndex(visit => visit.id === id);
    if (index < 0) return;
    const visit = visits[index];
    if (action === 'map') {
      dialog.close();
      showOnMap(visit.placeId);
    } else if (action === 'edit-time' || action === 'cancel-edit') {
      editingVisit = action === 'edit-time' ? id : null;
      renderDay();
      if (editingVisit) find('.planner-edit-time input')?.focus(); else focusVisit(id,'edit-time');
    } else if (action === 'up' || action === 'down') {
      const delta = action === 'up' ? -1 : 1;
      const neighborId = visits[index + delta]?.id;
      if (neighborId && await mutate(owner => account.change(owner,{action:'move', date:selectedDate, id, delta, neighborId}),
        t('Stop order updated.', 'Редът на посещенията е променен.'))) focusVisit(id,action);
    } else if (action === 'remove') {
      if (await mutate(owner => account.change(owner,{action:'remove', date:selectedDate, id}),
        t('Stop removed.', 'Мястото е премахнато.'))) focusVisit(visits[Math.min(index,visits.length-1)]?.id,'edit-time');
    }
  });
  window.addEventListener('storage', ({key}) => {
    if (dialog.open && screen === 'ready' && (key === null || key.startsWith('pocket-tx:day-plan:v1:'))) updateImport();
  });
  window.addEventListener('pocket-preferences', ({detail}) => {
    if (!dialog.open || !detail.languageChanged) return;
    if (screen !== 'ready') { renderGate(); return; }
    updateDirectory();
    const pickerState = placePicker.snapshot();
    preserveEditing(() => render(pickerState,find('#planner-time').value));
    placePicker.restoreFocus(pickerState);
    lock(busy);
  });
  window.addEventListener('pocket-account-changed', () => {
    lastViewed = null;
    if (dialog.open) load();
  });
  window.addEventListener('pocket-plans-changed', changedElsewhere);
  dialog.addEventListener('close', () => {
    if (!dialog.open) { entryPlace = ''; clearAccount(); }
  });
  window.addEventListener('pagehide', () => {
    if (dialog.open) dialog.close();
    entryPlace = '';
    lastViewed = null;
    clearAccount();
  });
  document.addEventListener('visibilitychange', () => { if (dialog.open) load(true); });

  window.PocketPlanner = {
    configure(options) { directory = options.directory; showOnMap = options.showOnMap; },
    refreshPlaces() {
      if (!dialog.open || screen !== 'ready') return;
      updateDirectory();
      preserveEditing(() => {
        placePicker.refresh([...places.values()], validPickerState(placePicker.snapshot()));
        updateAddButton();
        renderDay();
      });
    },
    open
  };
})();
