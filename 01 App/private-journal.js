(function initializeJournal() {
  'use strict';
  const {t, locale} = window.PocketI18n;
  const icon = window.AtlasIcon;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const dialog = document.createElement('dialog');
  dialog.id = 'private-journal';
  dialog.setAttribute('aria-labelledby', 'journal-title');
  document.body.append(dialog);
  const find = selector => dialog.querySelector(selector);
  const today = () => new Date().toLocaleDateString('sv-SE', {timeZone:'Europe/Sofia'});
  const privateMark = '<svg aria-hidden="true" focusable="false" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></svg>';
  let directory = () => [];
  const placePicker = window.PocketPlacePicker.create(dialog, 'journal', place => {
    draft.placeId = place.id;
    draft.placeName = place.name;
    setMessage('');
  });
  let run = 0;
  let user = null;
  let entries = [];
  let visitQuery = '';
  let visitsByDate = [];
  let initialPlace = null;
  let draft = null;
  let removingId = null;
  let screen = 'loading';
  let signup = false;
  let busy = false;
  let languageNeedsRefresh = false;
  let message = '';
  let signInTarget = null;
  const accountSession = window.PocketAccountSession;

  function copy(code) {
    const labels = {
      invalid_username: t('Use 3–40 letters, numbers, dots, underscores or hyphens.', 'Използвайте от 3 до 40 букви, цифри, точки, долни черти или тирета.'),
      invalid_password: t('Choose a password with 8–128 characters.', 'Изберете парола с дължина от 8 до 128 знака.'),
      username_taken: t('This username is already in use.', 'Това потребителско име вече се използва.'),
      invalid_credentials: t('The username or password is incorrect.', 'Грешно потребителско име или парола.'),
      missing_credentials: t('Enter your username and password.', 'Въведете потребителско име и парола.'),
      unauthorized: t('Your session has changed. Sign in again to continue.', 'Сесията ви е променена. Влезте отново, за да продължите.'),
      invalid_entry: t('Check the place, date, rating and notes.', 'Проверете мястото, датата, оценката и бележките.'),
      missing_place: t('Choose a place for this visit.', 'Изберете място за посещението.'),
      missing_date: t('Enter a valid visit date.', 'Въведете валидна дата на посещението.'),
      notes_too_long: t('Keep your notes within 2,000 characters.', 'Бележките трябва да са до 2000 знака.'),
      rate_limited: t('Too many attempts. Please try again later.', 'Твърде много опити. Опитайте отново по-късно.'),
      not_found: t('This visit no longer exists. Reopen your journal for the latest entries.', 'Посещението вече не съществува. Отворете дневника отново, за да видите актуалните записи.'),
      insecure_connection: t('Open POCKET TX over HTTPS or on localhost to use your account.', 'За да използвате профила си, отворете POCKET TX чрез HTTPS или на localhost.'),
      entry_limit: t('Your journal is full. Delete an older visit before adding another.', 'Дневникът е пълен. Изтрийте старо посещение, за да добавите ново.'),
      request_too_large: t('This entry is too long to save.', 'Записът е твърде дълъг.'),
      unavailable: t('Couldn’t reach your account. Please try again.', 'Няма връзка с профила ви. Опитайте отново.'),
      saved: t('Visit saved.', 'Посещението е запазено.'),
      deleted: t('Visit deleted.', 'Посещението е изтрито.'),
      signed_out: t('You’re signed out.', 'Излязохте от профила си.')
    };
    return labels[code] || labels.unavailable;
  }

  function request(path, method = 'GET', data, account = user) {
    return accountSession.request(path, method, data, account?.username);
  }

  function clearState() {
    run++;
    signInTarget = null;
    user = null;
    entries = [];
    visitQuery = '';
    visitsByDate = [];
    initialPlace = null;
    draft = null;
    removingId = null;
    message = '';
    busy = false;
    languageNeedsRefresh = false;
    signup = false;
    screen = 'loading';
    dialog.replaceChildren();
  }

  function setMessage(code, error = true) {
    message = code;
    const node = find('.journal-message');
    if (node) {
      node.classList.toggle('is-error', error);
      node.textContent = code ? copy(code) : '';
    }
  }

  function showError(error) {
    if (error.message === 'unauthorized') {
      clearState();
      screen = 'auth';
      render();
    }
    setMessage(error.message || 'unavailable');
  }

  function pending(value) {
    busy = value;
    dialog.setAttribute('aria-busy', String(value));
    for (const control of dialog.querySelectorAll('input, textarea, select, button:not([data-journal="close"])')) {
      control.disabled = value;
    }
    if (!value && languageNeedsRefresh) {
      languageNeedsRefresh = false;
      translateView();
    }
  }

  function button(action, label, style = 'action', extra = '') {
    return `<button type="button" class="${style}" data-journal="${action}" ${extra}>${label}</button>`;
  }

  function header(title) {
    const accountScreen = screen === 'auth' || screen === 'loading' || screen === 'failed';
    const brand = accountScreen ? t('POCKET TX account', 'Профил в POCKET TX') : t('Personal Journal','Личен дневник');
    const closeLabel = accountScreen ? t('Close account window', 'Затвори прозореца за профила') : t('Close Personal Journal','Затвори личния дневник');
    return `<header class="journal-head"><div class="journal-brand">${privateMark}<span>${brand}</span></div>
      ${button('close',icon('close'),'dialog-close',`aria-label="${closeLabel}"`)}
      <h2 tabindex="-1" id="journal-title">${title}</h2></header>`;
  }

  function authView() {
    return header(signup ? t('Create an account','Създаване на профил') : t('Sign in','Вход в профила')) +
      `<p class="journal-intro">${t('Save places, plan your day and keep a personal journal with one account.', 'С един профил можете да запазвате места, да планирате деня си и да водите личен дневник.')}</p>
      <form class="journal-form" id="journal-auth" novalidate>
        <label>${t('Username','Потребителско име')}<input name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="next" required></label>
        <label>${t('Password','Парола')}<input type="password" name="password" autocomplete="${signup ? 'new-password' : 'current-password'}" enterkeyhint="go" ${signup ? 'aria-describedby="journal-password-hint"' : ''} required></label>
        ${signup ? `<small id="journal-password-hint" class="journal-hint">${t('Use 8–128 characters. Your password unlocks your saved places, journal and plans. A forgotten password cannot be reset.','Използвайте от 8 до 128 знака. Паролата отключва запазените места, дневника и плановете ви. Забравена парола не може да бъде възстановена.')}</small>` : ''}
        <button class="action primary" type="submit">${signup ? t('Create account','Създай профил') : t('Sign in','Влез')}</button>
      </form><div class="journal-switch">${signup ? t('Already have an account?','Имате профил?') : t('New to POCKET TX?','Нямате профил?')} 
        ${button('switch-auth', signup ? t('Sign in','Влезте') : t('Create an account','Създайте профил'), 'text-btn')}</div>`;
  }

  function starLabel(score) {
    return score === 1 ? t('1 star','1 звезда') : t(score + ' stars',score + ' звезди');
  }

  function entryCard({entry, name:placeName, dateLabel}) {
    const id = escape(entry.id);
    const name = escape(placeName);
    const isRemoving = entry.id === removingId;
    return `<li class="journal-entry">
      <div class="journal-entry-meta"><time datetime="${escape(entry.date)}">${escape(dateLabel)}</time>
        ${entry.rating ? `<span class="journal-score" aria-label="${escape(starLabel(entry.rating))}">${icon('star')} ${entry.rating}/5</span>` : ''}
      </div><h3>${name}</h3>
      ${entry.notes ? `<p class="journal-note" dir="auto">${escape(entry.notes)}</p>` : ''}
      ${isRemoving ? `<div class="journal-confirm"><p>${t('Delete this visit and its notes?', 'Да изтриете ли посещението и бележките към него?')}</p>
      ${button('keep',t('Keep visit','Запази посещението'))}${button('delete',t('Delete visit','Изтрий посещението'),'action journal-danger',`data-id="${id}"`)}</div>`
        : `<div class="journal-entry-actions">${button('edit',t('Edit','Редактирай'),'text-btn',`data-id="${id}" aria-label="${t('Edit visit','Редактиране на посещение')} · ${name} · ${escape(dateLabel)}"`)}
        ${button('confirm-delete',t('Delete','Изтрий'),'text-btn',`data-id="${id}" aria-label="${t('Delete visit','Изтриване на посещение')} · ${name} · ${escape(dateLabel)}"`)}</div>`}
      </li>`;
  }

  function visitResults() {
    if (!visitsByDate.length) return `<div class="journal-empty">${icon('map')}<h3>${t('No visits yet','Все още няма посещения')}</h3>
      <p>${t('Add a place you visited to start your journal.', 'Добавете посетено място като първи запис в дневника си.')}</p></div>`;
    const matches = visitsByDate.filter(({entry, name, alternateName}) =>
      window.PocketPlacePicker.matches(visitQuery, name, alternateName, entry.placeName));
    if (!matches.length) return `<p class="journal-no-results" role="status">${t('No visits match this place.', 'Няма посещения за това място.')}</p>`;
    return `<ul class="journal-entries">${matches.map(entryCard).join('')}</ul>`;
  }

  function listView() {
    const places = new Map(directory().map(place => [place.id, place]));
    const dates = new Intl.DateTimeFormat(locale(), {dateStyle:'long', timeZone:'UTC'});
    visitsByDate = entries.slice()
      .sort((a,b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
      .map(entry => {
        const place = places.get(entry.placeId);
        const dateLabel = dates.format(new Date(entry.date + 'T12:00:00Z'));
        return {entry, name:place?.name || entry.placeName, alternateName:place?.alternateName || '', dateLabel};
      });
    return header(t('My visits','Моите посещения')) +
      `<div class="journal-account"><span>${escape(user.username)}</span>${button('logout',t('Sign out','Изход'),'text-btn')}</div>
      <div class="journal-list-tools">
        ${window.PocketPlacePicker.searchField('journal-visit-search', 'journal-visit-results', t('Search visits by place','Търсене на посещения по място'), visitQuery)}
        ${button('add',icon('plus') + t('Add visit','Добави посещение'),'action primary')}</div>
      <div id="journal-visit-results">${visitResults()}</div>`;
  }

  dialog.addEventListener('input', event => {
    if (event.target.id !== 'journal-visit-search') return;
    visitQuery = event.target.value;
    removingId = null;
    find('#journal-visit-results').innerHTML = visitResults();
  });

  function editorView() {
    const choices = directory();
    const choice = choices.find(p => p.id === draft.placeId);
    const placeField = draft.fixed && draft.placeId
      ? `<p class="journal-place">${icon('pin')}<span>${escape(choice?.name || draft.placeName)}</span></p>`
      : placePicker.render(choices, draft);
    const stars = [1,2,3,4,5].map(score => `<label title="${starLabel(score)}"><input type="radio" class="sr-only" name="rating" value="${score}" aria-label="${starLabel(score)}" ${draft.rating === score ? 'checked' : ''}><span aria-hidden="true">${icon('star')}</span></label>`);
    return header(draft.id ? t('Edit visit','Редактиране на посещение') : t('Log a visit','Запис на посещение')) +
      `<form class="journal-form" id="journal-edit" novalidate>${placeField}
        <label>${t('Visit date','Дата на посещението')}<input type="date" name="date" value="${escape(draft.date)}" required></label>
        <fieldset><legend>${t('Personal rating','Лична оценка')} <small>${t('(optional)','(по желание)')}</small></legend>
          <div class="journal-rating"><div class="journal-stars">${stars.join('')}</div>
          ${button('clear-stars',t('Clear rating','Изчисти оценката'),'text-btn')}</div></fieldset>
        <label>${t('Notes','Бележки')} <small>${t('(optional)','(по желание)')}</small>
          <textarea name="notes" rows="4" dir="auto" spellcheck="false" autocomplete="off" aria-describedby="journal-note-count" placeholder="${t('What would you like to remember?','Какво искате да запомните?')}">${escape(draft.notes)}</textarea></label>
        <small id="journal-note-count" class="journal-hint"></small><div class="journal-footer">
          <button type="submit" class="action primary">${t('Save visit','Запази посещението')}</button>
          ${button('visits',t('My visits','Моите посещения'))}</div></form>`;
  }

  function updateCount() {
    const node = find('#journal-note-count');
    if (node) {
      const length = Array.from(find('textarea').value).length;
      node.textContent = length.toLocaleString(locale()) + ' / ' + (2000).toLocaleString(locale());
      node.classList.toggle('is-error', length > 2000);
    }
  }

  function render(focus = '#journal-title') {
    let html;
    if (screen === 'loading') html = header(t('Opening your account…','Профилът се отваря…'));
    if (screen === 'failed') html = header(t('Your account','Вашият профил')) +
      button('retry',t('Try again','Опитайте отново'),'action');
    if (screen === 'auth') html = authView();
    if (screen === 'list') html = listView();
    if (screen === 'edit') html = editorView();
    dialog.innerHTML = `<div class="journal-body">${html}<p class="journal-message" role="status" aria-live="polite" aria-atomic="true"></p></div>`;
    updateCount();
    pending(busy);
    if (focus) find(focus)?.focus({preventScroll:true});
  }

  function edit(entry) {
    draft = entry ? {...entry, fixed:true} : {
      clientId:crypto.randomUUID(), placeId:initialPlace?.id || '', placeName:initialPlace?.name || '',
      fixed:!!initialPlace, date:today(), rating:null, notes:'',
      placeQuery:visitQuery, pickerOpen:!initialPlace && !!visitQuery.trim()
    };
    screen = 'edit';
    removingId = null;
    message = '';
    render(draft.pickerOpen ? '#journal-place-search' : '#journal-title');
  }

  function list(code = '') {
    if (code === 'saved') visitQuery = '';
    initialPlace = null;
    draft = null;
    removingId = null;
    screen = 'list';
    render();
    setMessage(code, false);
  }

  async function loadEntries(ticket) {
    const result = await request('entries');
    if (ticket !== run) return;
    entries = result.entries;
    pending(false);
    if (initialPlace) edit();
    else list();
  }

  function finishSignIn() {
    const done = signInTarget.onSuccess;
    const signedInUser = user;
    dialog.close();
    clearState();
    done(signedInUser);
  }

  async function load() {
    const ticket = ++run;
    screen = 'loading';
    render();
    try {
      const result = await request('me','GET',undefined,null);
      if (ticket !== run || !dialog.open) return;
      user = result.user;
      if (user && signInTarget) finishSignIn();
      else if (user) await loadEntries(ticket);
      else { screen = 'auth'; render(); }
    } catch (error) {
      if (ticket !== run) return;
      screen = 'failed';
      render();
      showError(error);
    }
  }

  function open(place, target = null, requireSignIn = false) {
    if (accountSession.showSecureConnection(target?.feature || 'journal', place?.id)) return;
    clearState();
    signInTarget = target;
    initialPlace = place?.id && place?.name ? {id:place.id, name:place.name} : null;
    if (!dialog.open) dialog.showModal();
    if (requireSignIn) {
      screen = 'auth';
      render();
    } else load();
  }

  function readDraft() {
    const form = find('#journal-edit');
    if (!form) return;
    const values = new FormData(form);
    if (!draft.fixed) Object.assign(draft, placePicker.snapshot());
    draft.date = values.get('date') || '';
    draft.rating = Number(values.get('rating')) || null;
    draft.notes = values.get('notes') || '';
  }

  async function authenticate(form, ticket) {
    const values = new FormData(form);
    const username = String(values.get('username') || '').trim();
    const password = String(values.get('password') || '');
    if (!username || !password) throw new Error('missing_credentials');
    if (signup && !/^[\p{L}\p{N}._-]{3,40}$/u.test(username)) throw new Error('invalid_username');
    if (signup && (Array.from(password).length < 8 || Array.from(password).length > 128)) throw new Error('invalid_password');
    pending(true);
    const result = await request(signup ? 'signup' : 'login', 'POST', {username,password}, null);
    accountSession.changed('account', 'journal');
    if (ticket !== run || !dialog.open) return;
    user = result.user;
    form.reset();
    if (signInTarget) { finishSignIn(); return; }
    screen = 'loading';
    render();
    try { await loadEntries(ticket); }
    catch (error) {
      if (ticket !== run) return;
      screen = 'failed';
      render();
      throw error;
    }
  }

  async function save(ticket) {
    readDraft();
    if (!draft.placeId) {
      placePicker.openSearch();
      throw new Error('missing_place');
    }
    if (!draft.date || !find('[name=date]').validity.valid) throw new Error('missing_date');
    if (Array.from(draft.notes).length > 2000) throw new Error('notes_too_long');
    const {id, clientId, placeId, placeName, date, rating, notes} = draft;
    pending(true);
    const result = await request(id ? 'entries/' + encodeURIComponent(id) : 'entries', id ? 'PUT' : 'POST',
      {clientId, placeId, placeName, date, rating, notes});
    if (ticket !== run) return;
    entries = [result.entry, ...entries.filter(item => item.id !== result.entry.id)];
    list('saved');
  }

  dialog.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const ticket = run;
    setMessage('');
    try {
      if (event.target.id === 'journal-auth') await authenticate(event.target, ticket);
      else await save(ticket);
    } catch (error) {
      if (ticket === run) showError(error);
    } finally { if (ticket === run) pending(false); }
  });

  dialog.addEventListener('click', async event => {
    const target = event.target.closest('button[data-journal]');
    if (!target) return;
    const action = target.dataset.journal;
    if (action === 'close') { dialog.close(); return; }
    if (busy) return;
    const id = target.dataset.id;
    const ticket = run;
    setMessage('');
    try {
      if (action === 'retry') await load();
      if (action === 'switch-auth') {
        const username = find('[name=username]').value;
        signup = !signup;
        render('[name=username]');
        find('[name=username]').value = username;
      }
      if (action === 'add') edit();
      if (action === 'edit') edit(entries.find(entry => entry.id === id));
      if (action === 'visits') list();
      if (action === 'clear-stars') {
        for (const radio of dialog.querySelectorAll('[name=rating]')) radio.checked = false;
        find('[name=rating]').focus();
      }
      if (action === 'confirm-delete') { removingId = id; render('[data-journal=keep]'); }
      if (action === 'keep') {
        const previous = removingId;
        removingId = null;
        render(`[data-journal="confirm-delete"][data-id="${CSS.escape(previous)}"]`);
      }
      if (action === 'delete' && removingId === id) {
        pending(true);
        await request('entries/' + encodeURIComponent(id), 'DELETE');
        if (ticket !== run) return;
        entries = entries.filter(entry => entry.id !== id);
        list('deleted');
      }
      if (action === 'logout') {
        pending(true);
        await request('logout','POST',{});
        accountSession.changed('account', 'journal');
        if (ticket !== run) return;
        clearState();
        screen = 'auth';
        render();
        setMessage('signed_out', false);
      }
    } catch (error) { if (ticket === run) showError(error); }
    finally { if (ticket === run) pending(false); }
  });

  dialog.addEventListener('input', event => {
    if (event.target.name === 'notes') updateCount();
  });
  dialog.addEventListener('close', () => { if (!dialog.open) clearState(); });
  window.addEventListener('pagehide', () => { if (dialog.open) { dialog.close(); clearState(); } });
  function dismissChangedSession() {
    if (dialog.open) { dialog.close(); clearState(); }
  }
  window.addEventListener('pocket-account-changed', ({detail}) => {
    if (detail?.source !== 'journal') dismissChangedSession();
  });
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !dialog.open || !user) return;
    const ticket = run;
    try {
      const {user:active} = await request('me','GET',undefined,null);
      if (ticket === run && active?.username !== user?.username) dismissChangedSession();
    } catch { /* Every private read and write verifies the active account on the server. */ }
  });
  function translateView() {
    if (screen === 'edit') readDraft();
    const activeSearch = dialog.contains(document.activeElement) && document.activeElement.matches('input[type=search]')
      ? document.activeElement.id : '';
    const auth = find('#journal-auth');
    const username = auth?.elements.username.value;
    const password = auth?.elements.password.value;
    const wasError = find('.journal-message')?.classList.contains('is-error');
    render(activeSearch ? '#' + activeSearch : '#journal-title');
    if (auth) {
      find('[name=username]').value = username;
      find('[name=password]').value = password;
    }
    if (message) setMessage(message, wasError);
  }
  window.addEventListener('pocket-preferences', ({detail}) => {
    if (!dialog.open || !detail.languageChanged) return;
    if (busy) languageNeedsRefresh = true;
    else translateView();
  });
  window.PocketJournal = {
    open,
    signInFor(feature, onSuccess, requireSignIn) { open(null, {feature, onSuccess}, requireSignIn); },
    isSigningInFor(feature) { return dialog.open && signInTarget?.feature === feature; },
    setPlaceDirectory(provider) { directory = provider; }
  };
})();
