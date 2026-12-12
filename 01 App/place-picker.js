(function initializePlacePicker() {
  'use strict';
  const {t, locale} = window.PocketI18n;
  const icon = window.AtlasIcon;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();

  function matches(query, ...terms) {
    const text = normalize(terms.join(' '));
    return normalize(query).split(' ').every(word => text.includes(word));
  }

  function searchField(id, resultsId, label, value = '') {
    return `<label class="journal-search-field"><span class="sr-only">${escape(label)}</span>${icon('search')}
      <input type="search" id="${id}" placeholder="${escape(label)}" value="${escape(value)}"
        aria-controls="${resultsId}" autocomplete="off" spellcheck="false"></label>`;
  }

  function create(dialog, prefix, onChoose) {
    const id = suffix => prefix + '-' + suffix;
    const find = suffix => dialog.querySelector('#' + id(suffix));
    const emptyLabel = () => t('Choose a place','Изберете място');
    let places = new Map(), groups = new Map();

    // On iOS the keyboard can shrink the visible area without resizing the page.
    const viewport = window.visualViewport;
    function fitKeyboard() {
      if (!dialog.open || viewport.scale !== 1 || window.innerHeight - viewport.height < 80) {
        dialog.style.removeProperty('--account-viewport');
        dialog.style.removeProperty('--account-offset');
        return;
      }
      dialog.style.setProperty('--account-viewport', viewport.height + 'px');
      dialog.style.setProperty('--account-offset', viewport.offsetTop + 'px');
      const focused = document.activeElement;
      if (dialog.contains(focused) && focused.matches('input, textarea')) {
        focused.scrollIntoView({block:'nearest'});
      }
    }
    if (viewport) {
      viewport.addEventListener('resize', fitKeyboard);
      viewport.addEventListener('scroll', fitKeyboard);
      dialog.addEventListener('close', fitKeyboard);
    }

    function revealChoices() {
      const picker = find('picker');
      if (!dialog.open || !picker?.open) return;
      const list = find('place-results');
      const group = list.querySelector('.journal-place-group[open]');
      if (group) {
        const row = group.querySelector('[aria-pressed="true"]') || group.querySelector('summary');
        list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top;
      }
      picker.scrollIntoView({block:'nearest'});
    }

    function prepare(choices) {
      places = new Map();
      groups = new Map();
      for (const place of choices) {
        places.set(place.id, place);
        if (!place.group) continue;
        if (!groups.has(place.groupId)) groups.set(place.groupId, []);
        groups.get(place.groupId).push(place);
      }
      const collator = new Intl.Collator(locale(), {sensitivity:'base', numeric:true, ignorePunctuation:true});
      for (const group of groups.values()) {
        group.sort((a,b) => collator.compare(a.name, b.name));
      }
    }

    function results({placeId, placeQuery, openGroup}) {
      const query = placeQuery?.trim();
      const sections = [];
      for (const [groupId, group] of groups) {
        const found = query ? group.filter(p => matches(query, p.name, p.alternateName, ...(p.aliases || []))) : group;
        if (!found.length) continue;
        const label = escape(group[0].group);
        const buttons = found.map(p => `<button type="button" class="journal-place-option" data-id="${escape(p.id)}"
          aria-pressed="${p.id === placeId}"><span>${escape(p.name)}${p.detail ? ` <small class="place-picker-detail">${escape(p.detail)}</small>` : ''}</span></button>`).join('');
        const list = `<div class="journal-places">${buttons}</div>`;
        sections.push(query
          ? `<section class="journal-place-matches" data-group="${escape(groupId)}"><h3>${label}</h3>${list}</section>`
          : `<details class="journal-place-group" name="${id('browse')}" data-group="${escape(groupId)}"${groupId === openGroup ? ' open' : ''}>
              <summary><span>${label}</span>${icon('chevron-down')}</summary>${list}</details>`);
      }
      return sections.join('') || `<p class="journal-no-results" role="status">${t('No matching places','Няма намерени места')}</p>`;
    }

    function snapshot() {
      const picker = find('picker');
      if (!picker) return {};
      const placeId = picker.dataset.value;
      const placeQuery = find('place-search').value;
      const openGroup = placeQuery.trim() ? picker.dataset.group : picker.querySelector('.journal-place-group[open]')?.dataset.group;
      const active = document.activeElement;
      const focus = picker.contains(active) ? {
        id:active.id, option:active.closest('.journal-place-option')?.dataset.id,
        group:active.matches('.journal-place-group > summary') && active.parentElement.dataset.group
      } : null;
      return {placeId, placeName:placeId ? find('picker-value').textContent : '', placeQuery,
        pickerOpen:picker.open, openGroup:openGroup || '', focus};
    }

    function restoreFocus(state) {
      if (!state?.focus || !find('picker')) return false;
      const {id:control, option, group} = state.focus;
      const picker = find('picker');
      let target;
      if (control) target = picker.querySelector('#' + CSS.escape(control));
      else if (option) target = picker.querySelector(`.journal-place-option[data-id="${CSS.escape(option)}"]`);
      else if (group) target = picker.querySelector(`.journal-place-group[data-group="${CSS.escape(group)}"] > summary`);
      const visibleTarget = target?.getClientRects().length ? target : find(picker.open ? 'place-search' : 'place-trigger');
      visibleTarget.focus({preventScroll:true});
      return true;
    }

    function render(choices, state = {}, label = t('Place','Място')) {
      prepare(choices);
      const {placeId, placeName, placeQuery, pickerOpen, openGroup} = state;
      const selectedName = places.get(placeId)?.name || placeName || emptyLabel();
      return `<div class="journal-place-field"><span class="place-picker-label" id="${id('place-label')}">${escape(label)}</span>
        <details id="${id('picker')}" class="journal-picker" data-value="${escape(placeId)}" data-group="${escape(openGroup)}"${pickerOpen ? ' open' : ''}>
          <summary class="journal-picker-trigger" id="${id('place-trigger')}" aria-labelledby="${id('place-label')} ${id('picker-value')}">
            <span id="${id('picker-value')}">${escape(selectedName)}</span>${icon('chevron-down')}</summary>
          <div class="journal-picker-panel">
            ${searchField(id('place-search'), id('place-results'), t('Search places','Търсене на места'), placeQuery)}
            <div class="journal-picker-results" id="${id('place-results')}">${results(state)}</div>
          </div></details></div>`;
    }

    function refresh(choices, state = snapshot()) {
      prepare(choices);
      const picker = find('picker');
      if (!picker) return;
      const active = document.activeElement;
      picker.dataset.value = state.placeId || '';
      picker.dataset.group = state.openGroup || '';
      picker.open = !!state.pickerOpen;
      find('picker-value').textContent = places.get(state.placeId)?.name || state.placeName || emptyLabel();
      find('place-search').value = state.placeQuery || '';
      const list = find('place-results');
      list.innerHTML = results(state);
      if (!active.isConnected) restoreFocus(state);
    }

    dialog.addEventListener('input', ({target}) => {
      if (target.id !== id('place-search')) return;
      const picker = find('picker'), list = find('place-results');
      if (list.querySelector('.journal-place-group')) {
        picker.dataset.group = list.querySelector('.journal-place-group[open]')?.dataset.group || '';
      }
      list.innerHTML = results({placeId:picker.dataset.value, placeQuery:target.value, openGroup:picker.dataset.group});
      list.scrollTop = 0;
    });

    dialog.addEventListener('click', ({target}) => {
      const summary = target.closest('.journal-picker summary');
      if (summary && !summary.parentElement.open) requestAnimationFrame(revealChoices);
      const picker = find('picker');
      if (!picker?.open) return;
      if (!picker.contains(target)) { picker.open = false; return; }
      const option = target.closest('button.journal-place-option');
      if (!option) return;
      const place = places.get(option.dataset.id);
      if (!place) return;
      picker.dataset.value = place.id;
      picker.dataset.group = place.groupId;
      find('picker-value').textContent = place.name;
      find('place-search').value = '';
      picker.open = false;
      find('place-results').innerHTML = results({placeId:place.id, openGroup:place.groupId});
      find('place-trigger').focus();
      onChoose(place);
    });

    dialog.addEventListener('keydown', event => {
      const picker = find('picker');
      if (!picker?.open || !picker.contains(event.target) || event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        picker.open = false;
        find('place-trigger').focus();
      } else if (event.target.id === id('place-search') && ['Enter','ArrowDown'].includes(event.key)) {
        event.preventDefault();
        find('place-results').querySelector('summary, .journal-place-option')?.focus();
      }
    });
    function openSearch() {
      find('picker').open = true;
      find('place-search').focus();
    }
    return {render, refresh, snapshot, openSearch, restoreFocus};
  }
  window.PocketPlacePicker = {create, matches, searchField};
})();
