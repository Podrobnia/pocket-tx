(function initializeGuide() {
  'use strict';
  const $ = id => document.getElementById(id);
  const icon = window.AtlasIcon;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const i18n = window.PocketI18n;
  const {t} = i18n;
  const categoryBg = {coffee:'Кафе', food:'Бързо хранене', restaurant:'Ресторанти', events:'Събитие', nightlife:'Нощен живот', sights:'Забележителности', youth:'Младежки места', fitness:'Фитнес', bus:'Автобус', rail:'Жп гара'};
  const categoryName = cat => t(categories[cat][0], categoryBg[cat]);
  const categories = {coffee:['Coffee','coffee'],food:['Fast food','burger'],restaurant:['Restaurants','restaurant'],events:['Event','calendar'],nightlife:['Nightlife','nightlife'],sights:['Sights','sights'],youth:['Youth & clubs','youth'],fitness:['Fitness','fitness'],bus:['Bus','bus'],rail:['Rail','rail']};
  const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim()
    .replace(/\bcenter\b/g,'centre').replace(/\bpianobar\b/g,'piano bar').replace(/\bskate park\b/g,'skatepark').replace(/\b(train|railway|railroad)\b/g,'rail');
  const ratingText = value => value.toLocaleString(i18n.locale(), {minimumFractionDigits:1, maximumFractionDigits:1});
  const bookmarks = window.PocketSaved;
  const account = window.PocketAccountSession;
  const state = {category:'all', page: location.hash === '#transport' ? 'transport' : 'explore', view:'map', sort:'recommended', query:'', selected:null};
  const phoneLayout = matchMedia('(max-width: 760px), (pointer: coarse) and (max-width: 960px) and (max-height: 540px)');
  let mapExpanded = false;
  let ownsFullscreen = false;
  let venues = window.PocketRatings.current();
  let events = window.DobrichEvents.current();
  let activeModal = null;
  let dialogView;
  let guestImport = null;
  let savedOwner = bookmarks.username;
  let savedStatus = bookmarks.status;
  const pendingSaves = new Set();

  const staticLabels = [...document.querySelectorAll('[data-bg], [data-bg-aria], [data-bg-title]')].map(node => ({
    node, en:node.textContent, aria:node.getAttribute('aria-label'), title:node.title
  }));
  function renderPreferences() {
    for (const {node,en,aria,title} of staticLabels) {
      if (node.dataset.bg) node.textContent = t(en,node.dataset.bg);
      if (node.dataset.bgAria) node.setAttribute('aria-label',t(aria,node.dataset.bgAria));
      if (node.dataset.bgTitle) node.title = t(title,node.dataset.bgTitle);
    }
    $('language').querySelector(`input[value="${i18n.lang}"]`).checked = true;
    const dark = i18n.theme === 'dark';
    const button = $('theme-toggle');
    button.setAttribute('aria-label', t('Dark theme','Тъмна тема'));
    button.setAttribute('aria-pressed', String(dark));
    button.title = dark ? t('Switch to light theme','Включване на светла тема') : t('Switch to dark theme','Включване на тъмна тема');
    button.innerHTML = icon(dark ? 'sun' : 'moon');
    updateMapButton();
  }

  document.querySelectorAll('[data-icon]').forEach(node => { node.outerHTML = icon(node.dataset.icon); });
  const map = window.DobrichMap.create($('map'), {
    onSelect: openPlace, onGroup: openGroup,
    search: $('map-search-slot'), fullscreenButton: $('map-fullscreen')
  });
  const city = [...window.POCKET_CITY_PLACES, ...window.PocketFitnessPlaces];
  const transit = window.PocketTransit;
  const cityStations = transit.places.filter(p=>!p.stopCode);
  const transport = window.createTransportView({map,icon,escape,sourceLink,resultRow,normalize,onChange:renderTransportSelection});
  const allPlaces = () => [...venues, ...events, ...city, ...transit.places];
  function localize(place, language = i18n.lang) {
    return isTransit(place) ? transit.localizePlace(place,language) : window.PocketPlaceLanguage.localize(place,language);
  }
  function getPlace(id, language = i18n.lang) {
    const place = allPlaces().find(item => item.id === id);
    return place && localize(place,language);
  }
  const isEvent = place => place.category === 'events';
  const isTransit = place => place.category === 'bus' || place.category === 'rail';
  const streetPrefix = /^(?:ул(?:ица)?|бул(?:евард)?|алея|шосе|път)\.?\s+/iu;
  const streetKey = name => name.toLocaleLowerCase('bg').replace(streetPrefix, '').replace(/[„“"«»]/g, '').trim();
  // Include local stop-name abbreviations and streets in the municipal directory
  // that are absent from the bundled map's street labels.
  const streetNames = new Set([...Object.values(window.PocketStreetNames.bg).map(streetKey),
    'добр. епопея', 'димитър ковачев', 'момина сълза', 'маяк']);
  const streetStopIds = new Set(transit.stops.filter(stop =>
    streetPrefix.test(stop.nativeName) || streetNames.has(streetKey(stop.nativeName))
  ).map(stop => stop.id));

  function visitDirectory() {
    return [...venues, ...city, ...events, ...transit.places].map(place => {
      const en = localize(place, 'en');
      const bg = localize(place, 'bg');
      const current = i18n.lang === 'bg' ? bg : en;
      const categoryLabel = place.stopCode ? t('Bus stops', 'Автобусни спирки')
        : isTransit(place) ? t('Stations', 'Гари и автогари')
        : isEvent(place) ? t('Events', 'Събития') : categoryName(place.category);
      let groupId = place.category;
      if (place.stopCode) groupId = streetStopIds.has(place.id) ? null : 'stops';
      else if (isTransit(place)) groupId = 'stations';
      return {
        id: place.id, name: current.name, nameEn: en.name, nameBg: bg.name,
        alternateName: i18n.lang === 'bg' ? en.name : bg.name, groupId, group: groupId && categoryLabel,
        category: place.category, categoryLabel, address: current.address,
        lat: place.lat, lng: place.lng, start: place.start, end: place.end,
        aliases: [place.nativeName, en.address, bg.address, en.kind, bg.kind, en.searchAlias, categoryLabel].filter(Boolean)
      };
    });
  }
  window.PocketPlanner.configure({directory: visitDirectory, showOnMap});
  window.PocketJournal.setPlaceDirectory(visitDirectory);
  const gps = window.PocketGPS;
  const trips = window.PocketTrips;
  gps.init(map);
  trips.init({map, directory:visitDirectory, expand:() => setMapExpanded(true), exit:exitMap, refresh:render});
  function photoFor(place) {
    if(place.image) return place.image;
    if(place.category==='nightlife') return 'assets/photos/nightlife.jpg';
    if(place.id==='dobrich-art-gallery') return 'assets/photos/gallery.jpg';
    if(place.id==='dobrich-skatepark') return 'assets/photos/youth.jpg';
    return null;
  }

  function recommended() {
    const featuredIds = ['dobrich-art-gallery','disco-zvezda','dobrich-skatepark'];
    const featured = featuredIds.map(id=>city.find(p=>p.id===id)).filter(Boolean);
    const transportPlaces=state.page==='saved' || state.query.trim() ? transit.places : cityStations;
    return [...venues.slice(0,2), ...events.slice(0,1), ...featured, ...venues.slice(2), ...city.filter(p=>!featuredIds.includes(p.id)), ...events.slice(1), ...transportPlaces];
  }

  function filteredPlaces() {
    const words = normalize(state.query).split(/\s+/).filter(Boolean);
    const matches = recommended().filter(place => {
      if (state.page==='saved' && !bookmarks.has(place.id)) return false;
      if (state.category !== 'all' && place.category !== state.category) return false;
      if (!words.length) return true;
      const en = localize(place,'en');
      const bg = localize(place,'bg');
      const searchable = normalize([en.searchText, en.name, bg.name, en.searchAlias, bg.searchAlias, en.address, bg.address, en.kind, bg.kind,
        en.description, bg.description, categories[place.category][0], categoryBg[place.category],
        place.category==='sights' ? 'tourist attraction sightseeing туристически обект' : ''].join(' '));
      return words.every(word => searchable.includes(word));
    }).map(place => localize(place));
    if (state.sort === 'name') matches.sort((a,b) => a.name.localeCompare(b.name, i18n.locale()));
    if (state.sort === 'nearby' && gps.current()) matches.sort((a,b) => distanceTo(a)-distanceTo(b));
    if (state.sort === 'rating') matches.sort((a,b) => (b.rating || 0) - (a.rating || 0) || (b.reviews || 0) - (a.reviews || 0));
    if (state.sort === 'soonest') matches.sort((a,b) => (a.start ? Date.parse(a.start) : Infinity) - (b.start ? Date.parse(b.start) : Infinity));
    return matches;
  }

  function categoryBadge(place) {
    const [, glyph] = categories[place.category];
    return `<span class="category ${place.category}">${icon(glyph)}${categoryName(place.category)}</span>`;
  }

  function saveLabel(saved) {
    return saved ? t('Remove from saved places','Премахване от запазените') : t('Save place','Запазване');
  }
  function saveButton(place) {
    const saved = bookmarks.has(place.id);
    const action = saveLabel(saved);
    return `<button type="button" class="save" data-save="${escape(place.id)}" aria-label="${action} · ${escape(place.name)}" aria-pressed="${saved}" title="${action}">${icon('bookmark')}</button>`;
  }

  function star() { return icon('star').replace('class="icon"', 'class="icon star"'); }

  function ratingStatus(place, includeTime = false) {
    const format = {dateStyle:'medium', timeZone:'Europe/Sofia'};
    if (includeTime && place.ratingCheckedAt.includes('T')) format.timeStyle = 'short';
    const checked = new Intl.DateTimeFormat(i18n.locale(), format).format(new Date(place.ratingCheckedAt));
    return (place.ratingSaved ? t('Saved rating','Запазена оценка') : t('Checked','Проверено')) + ' · ' + checked;
  }

  function reviewCount(place) {
    const noun = place.reviews === 1 ? t('review','отзив') : t('reviews','отзива');
    return place.reviews.toLocaleString(i18n.locale()) + ' ' + noun;
  }

  function ratingLookupNote(place, includeTime = false) {
    const notes = {
      unrated:t('No Mangrove rating yet','Все още няма оценка в Mangrove'),
      unavailable:t('Mangrove unavailable','Няма връзка с Mangrove'),
      pending:t('Checking Mangrove…','Проверка в Mangrove…')
    };
    let note = notes[place.ratingLookup];
    if (includeTime && place.ratingLookup === 'unrated' && place.lookupCheckedAt) {
      const time = new Intl.DateTimeFormat(i18n.locale(), {timeZone:'Europe/Sofia',dateStyle:'medium',timeStyle:'short'}).format(new Date(place.lookupCheckedAt));
      note += ' · ' + t('Checked','Проверено') + ' ' + time;
    }
    return note ? `<small class="rating-status">${note}</small>` : '';
  }

  function googleRatingSlot(place) {
    return `<div class="google-rating-slot" data-google-rating="${escape(place.id)}"></div>`;
  }

  function cardRating(place) {
    if (!Number.isFinite(place.rating)) return ratingLookupNote(place);
    return `${star()}<strong>${ratingText(place.rating)}/5</strong><span>· ${reviewCount(place)}</span>
      <small class="rating-status">${escape(place.ratingSourceLabel)} · ${escape(ratingStatus(place))}</small>${ratingLookupNote(place)}`;
  }

  function ratingDetails(place) {
    const listing = 'https://www.google.com/maps/search/?' + new URLSearchParams({
      api:'1', query:[place.name,place.address,t('Dobrich, Bulgaria','Добрич, България')].join(', ')
    });
    const mapsLink = sourceLink(listing,t('Check on Google Maps','Проверете в Google Карти'));
    if (!Number.isFinite(place.rating)) return `<div>${ratingLookupNote(place,true)}${mapsLink}</div>`;
    return `${star()}<div><b>${ratingText(place.rating)}/5</b> · ${reviewCount(place)} · ${sourceLink(place.ratingSource,place.ratingSourceLabel)}
      <small class="rating-status">${escape(ratingStatus(place,true))}</small>${ratingLookupNote(place,true)}
      ${place.ratingSaved ? mapsLink : ''}</div>`;
  }

  const distanceTo = place => window.PocketWalk.distance(gps.current(),place);
  function resultRow(place) {
    let meta = escape(place.kind);
    if(isEvent(place)) meta = `${icon('calendar').replace('class="icon"','class="icon date-icon"')}<strong>${escape(place.when)}</strong>`;
    else if(place.ratingLookup) meta = `${googleRatingSlot(place)}<span class="directory-rating" data-card-rating>${cardRating(place)}</span><span class="rating-place-kind">${escape(place.kind)}</span>`;
    else if(place.stopCode) meta = place.routeIds.length ? t('Lines ','Линии ')+escape(place.routeIds.join(' · ')) : t('No assigned service','Няма определена линия');
    const photo=photoFor(place);
    return `<article class="spot${place.id === state.selected ? ' is-selected' : ''}" data-place="${escape(place.id)}">
      ${photo ? `<img class="spot-photo" src="${escape(photo)}" alt="" loading="lazy">` : `<span class="spot-photo pictogram ${place.category}">${icon(categories[place.category][1])}</span>`}
      <div class="spot-copy">${categoryBadge(place)}${gps.current() ? `<span class="place-distance">${trips.meters(distanceTo(place))}</span>` : ''}
        <h3><button class="spot-title" data-open="${escape(place.id)}">${escape(place.name)}</button></h3>
        <div class="spot-meta">${meta}</div><div class="spot-address">${icon('pin')}<span>${escape(place.address)}</span></div>
      </div>${saveButton(place)}</article>`;
  }

  function emptyState() {
    if (state.page === 'saved' && ['loading','error'].includes(bookmarks.status)) {
      if (bookmarks.status === 'loading') return `<div class="empty" role="status">${t('Loading saved places…','Зареждане на запазените места…')}</div>`;
      return `<div class="empty">${icon('bookmark')}<h3>${t('Saved places','Запазени места')}</h3>
        <p>${t('Couldn’t load your saved places.','Запазените места не можаха да се заредят.')}</p>
        <button class="action primary" data-action="open-saved">${t('Try again','Опитайте отново')}</button></div>`;
    }
    if (state.page==='saved' && !allPlaces().some(place => bookmarks.has(place.id))) {
      return `<div class="empty">${icon('bookmark')}<h3>${t("Your saved places","Запазени места")}</h3><p>${t("Tap the bookmark on a place or event to keep it here.","Натиснете иконата за запазване до място или събитие, за да го намерите тук.")}</p><button class="action" data-action="explore">${t("Explore Dobrich","Разгледайте Добрич")}</button></div>`;
    }
    if (state.category === 'events' && !events.length && !state.query) {
      return `<div class="empty">${icon('calendar')}<h3>${t("No upcoming events listed","Няма обявени предстоящи събития")}</h3><p>${t("See the latest programme on the city’s calendar.","Вижте актуалната програма в културния календар на града.")}</p><a class="action" href="https://visit.dobrich.bg/sabitia/" target="_blank" rel="noopener noreferrer">${t("Visit Dobrich ","Туристически портал на Добрич ")}${icon('external')}</a></div>`;
    }
    return `<div class="empty">${icon('search')}<h3>${t("No matching spots","Няма намерени места")}</h3><p>${t("Try a different name, category, or street.","Опитайте с друго име, категория или улица.")}</p><button class="action" data-action="clear">${t("Clear filters","Изчистване на филтрите")}</button></div>`;
  }

  function placeSearchBox() {
    const slot = phoneLayout.matches && !mapExpanded ? $('phone-search-slot')
      : $(state.view === 'map' ? 'map-search-slot' : 'list-search-slot');
    if ($('search-box').parentNode !== slot) slot.append($('search-box'));
  }

  function updateMapButton() {
    const button = $('map-fullscreen');
    button.title = mapExpanded ? t('Exit full screen','Изход от цял екран') : t('Full-screen map','Карта на цял екран');
    button.setAttribute('aria-label', button.title);
    button.innerHTML = icon(mapExpanded ? 'shrink' : 'expand');
  }

  function setMapExpanded(expanded) {
    if (expanded === mapExpanded) return;
    mapExpanded = expanded;
    if (!expanded) trips.endMap();
    document.documentElement.classList.toggle('map-expanded', expanded);
    placeSearchBox();
    updateMapButton();
    const target = expanded ? $('map') : $('map-fullscreen');
    (target.offsetWidth ? target : $('map-view')).focus({preventScroll:true});
  }

  // Keep the viewport layout when the browser doesn't allow native full screen.
  function exitMap() {
    setMapExpanded(false);
    if (ownsFullscreen && document.fullscreenElement === document.documentElement) {
      document.exitFullscreen().catch(() => {});
    }
  }
  $('map-fullscreen').onclick = () => {
    if (mapExpanded) return exitMap();
    setMapExpanded(true);
    const root = document.documentElement;
    if (document.fullscreenEnabled && !document.fullscreenElement && root.requestFullscreen) {
      ownsFullscreen = true;
      root.requestFullscreen({navigationUI:'hide'}).catch(() => { ownsFullscreen = false; });
    }
  };
  document.addEventListener('fullscreenchange', () => {
    if (!ownsFullscreen) return;
    if (!document.fullscreenElement) {
      ownsFullscreen = false;
      setMapExpanded(false);
    } else if (!mapExpanded) exitMap();
  });

  function arrangeNavigation() {
    if (phoneLayout.matches) document.querySelector('.preferences').append($('nav-saved'));
    else $('nav-planner').before($('nav-saved'));
    placeSearchBox();
    revealActiveFilter();
  }
  arrangeNavigation();
  phoneLayout.addEventListener('change', arrangeNavigation);

  function render() {
    const onTransit = state.page==='transport';
    transport.setActive(onTransit);
    $('workspace').classList.toggle('list-only', state.view === 'list');
    $('workspace').classList.toggle('preview', !onTransit && state.view === 'map');
    placeSearchBox();
    $('map-view').setAttribute('aria-pressed', state.view === 'map');
    $('list-view').setAttribute('aria-pressed', state.view === 'list');
    for (const page of ['explore','transport','saved']) {
      const nav=$('nav-'+page);
      if(page===state.page) nav.setAttribute('aria-current','page');else nav.removeAttribute('aria-current');
    }
    document.querySelectorAll('[data-filter]').forEach(el => el.setAttribute('aria-pressed', el.dataset.filter === state.category));
    renderSavedAccount();
    $('upcoming').hidden = state.page!=='explore' || !events.length;
    $('filters').hidden=onTransit; $('transport-filters').hidden=!onTransit;
    $('transport-info').hidden=!onTransit;
    $('sort').closest('label').hidden=onTransit;
    document.querySelector('.hero').classList.toggle('transit-hero',onTransit);
    $('transit-art').hidden=!onTransit;
    $('page-title').innerHTML=onTransit?t("Dobrich <em>in transit.</em>","Транспорт в <em>Добрич.</em>"):state.page==='saved'?t("Saved <em>places.</em>","<em>Запазени</em> места."):t("Discover <em>Dobrich.</em>","Открий <em>Добрич.</em>");
    $('hero-subtitle').textContent=onTransit?t("Follow your bus on the map or open a stop for departures.","Проследете автобуса си на картата или изберете спирка, за да видите тръгванията."):state.page==='saved'?t("Your bookmarked places, events and stations.","Местата, събитията и спирките, които сте запазили."):t("Coffee, culture, nightlife, and what’s on around town.","Кафе, култура, нощен живот и събития в града.");
    if(onTransit) {
      $('workspace').classList.remove('no-matches');
      transport.render(state.query);
      return;
    }
    const places = filteredPlaces();
    $('workspace').classList.toggle('no-matches', !places.length);
    $('more-results').hidden = places.length <= 3;
    if (!places.some(place => place.id === state.selected)) state.selected = null;
    $('route-bar').hidden=true;
    map.setLines([]);
    const searchLabel = t("Search spots and events","Търсене на места и събития");
    $('query').placeholder = phoneLayout.matches ? t('Places & events','Места и събития') : searchLabel;
    $('query').setAttribute('aria-label',searchLabel);
    $('directory-title').textContent = state.page==='saved' ? t("Saved places","Запазени места") : ({coffee:t("Coffee spots","Кафенета"), food:categoryName('food'), restaurant:categoryName('restaurant'), events:t("Local events","Събития в града"),nightlife:categoryName('nightlife'),sights:t("City sights","Забележителности"),youth:categoryName('youth'),fitness:categoryName('fitness')}[state.category] || t("Local spots","Места в града"));
    $('result-count').textContent = places.length;
    $('result-list').innerHTML = places.length ? places.map(resultRow).join('') : emptyState();
    $('announcement').textContent = `${places.length} ${places.length === 1 ? t('result','резултат') : t('results','резултата')}`;
    map.setPlaces(places);
    const legend = [...new Set(places.map(p=>p.category))].sort((a,b)=>Object.keys(categories).indexOf(a)-Object.keys(categories).indexOf(b));
    $('legend').innerHTML=legend.map(cat=>`<span><b class="dot ${cat}"></b>${cat==='events'?t('Events','Събития'):escape(categoryName(cat))}</span>`).join('');
    window.PocketGoogleRatings?.mount(document);
  }

  function eventStrip() {
    const upcoming = events.filter(place => Date.parse(place.start) >= Date.now());
    const featured = (upcoming.length ? upcoming : events).slice(0,3);
    $('event-cards').innerHTML = featured.map(item => {
      const place = localize(item);
      const date = new Date(place.start);
      const month = new Intl.DateTimeFormat(i18n.locale(),{month:'short',timeZone:'Europe/Sofia'}).format(date).toUpperCase();
      const day = new Intl.DateTimeFormat(i18n.locale(),{day:'2-digit',timeZone:'Europe/Sofia'}).format(date);
      return `<article class="event-card"><div class="event-date"><small>${month}</small><b>${day}</b></div><div class="event-copy"><div class="event-kind">${escape(place.kind)}</div><h3><button class="event-link" data-open="${escape(place.id)}">${escape(place.name)}</button></h3><p>${escape(place.address)}</p></div></article>`;
    }).join('');
  }

  function setView(view) {
    state.view = view;
    render();
    if (phoneLayout.matches && view === 'map') requestAnimationFrame(fitMapResults);
  }
  function fitMapResults() {
    if (state.view !== 'map') return;
    if (state.page === 'transport') {
      transport.fit();
    } else if (state.page === 'explore' && state.category === 'all' && !state.query.trim()) {
      map.reset();
    } else {
      map.fitPoints(filteredPlaces().map(place => [place.lat,place.lng]));
    }
  }
  function revealActiveFilter() {
    if (!phoneLayout.matches) return;
    const filters = state.page === 'transport' ? $('transport-filters') : $('filters');
    const active = filters.querySelector('[aria-pressed="true"]');
    if (!active) return;
    const left = active.getBoundingClientRect().left - filters.getBoundingClientRect().left;
    if (left < 0 || left + active.offsetWidth > filters.clientWidth) {
      filters.scrollLeft += left + (active.offsetWidth - filters.clientWidth) / 2;
    }
  }
  function clearSearch() { state.query = ''; $('query').value = ''; }
  function showCategory(category) {
    state.category = category;
    $('result-list').scrollTop = 0;
    state.selected = null;
    render();
    revealActiveFilter();
    if (phoneLayout.matches && state.page !== 'transport') fitMapResults();
    else if (category === 'fitness') map.fitPoints(filteredPlaces().map(place => [place.lat, place.lng]));
  }

  function switchPage(page, updateHash = true) {
    if (mapExpanded) exitMap();
    state.page = page;
    if (phoneLayout.matches) {
      window.scrollTo(0,0);
      state.view = page === 'saved' ? 'list' : 'map';
    }
    if(page==='transport') transport.setTab('routes');
    clearSearch();
    state.sort = 'recommended';
    $('sort').value = state.sort;
    showCategory('all');
    if (updateHash) history.replaceState(null,'','#'+page);
    if(page==='transport') requestAnimationFrame(()=>transport.fit());
    else if(page==='explore' && !phoneLayout.matches) map.reset();
  }

  function changeTransport() {
    if($('dialog').open) $('dialog').close();
    state.page='transport'; state.selected=null; clearSearch();
    history.replaceState(null,'','#transport');
    renderTransportSelection();
  }
  function renderTransportSelection() {
    $('result-list').scrollTop=0; render(); revealActiveFilter(); requestAnimationFrame(()=>transport.fit());
  }

  function renderSavedAccount() {
    const count = allPlaces().filter(place => bookmarks.has(place.id)).length;
    $('saved-count').hidden = !count;
    $('saved-count').textContent = count;
    const owner = bookmarks.username;
    const visible = state.page === 'saved' && !!owner;
    const guest = state.page === 'saved' && bookmarks.status === 'signed-out';
    $('saved-account').hidden = !visible;
    $('saved-guest').hidden = !guest;
    $('saved-member').hidden = !visible;
    $('saved-username').textContent = visible ? owner : '';
    const incoming = guestImport?.owner === owner ? guestImport.ids : null;
    const offer = visible && (incoming || bookmarks.legacy(owner).length);
    $('saved-transfer').hidden = !offer;
    $('saved-transfer-label').textContent = !offer ? '' : incoming
      ? t('Add the bookmarks you brought from the hotspot page?', 'Да се добавят ли отметките от страницата на хотспота?')
      : t('This browser has older bookmarks. If they’re yours, move them to this account.',
        'В този браузър има стари отметки. Ако са ваши, преместете ги в този профил.');
    $('saved-import').textContent = incoming ? t('Add to my account','Добави в профила') : t('Move to my account','Премести в профила');
  }

  function syncSaved() {
    const leaving = (savedOwner && savedOwner !== bookmarks.username) ||
      (savedStatus === 'signed-out' && bookmarks.status !== 'signed-out');
    savedOwner = bookmarks.username;
    savedStatus = bookmarks.status;
    if (leaving) {
      guestImport = null;
      $('announcement').textContent = '';
      // A Saved group can still be open underneath a journal or planner dialog.
      if (state.page === 'saved') {
        if (mapExpanded) exitMap();
        if ($('dialog').open) $('dialog').close();
        $('dialog-content').replaceChildren();
        activeModal = dialogView = state.selected = null;
        clearSearch();
        state.category = 'all';
        $('sort').value = state.sort = 'recommended';
        map.select(null, {pan:false});
        map.reset();
      }
    }
    if (state.page === 'saved') render();
    else renderSavedAccount();
    // Keep an open place dialog and its keyboard focus intact while syncing.
    for (const button of document.querySelectorAll('[data-save]')) {
      const saved = bookmarks.has(button.dataset.save);
      if (button.getAttribute('aria-pressed') === String(saved)) continue;
      const place = getPlace(button.dataset.save);
      button.setAttribute('aria-pressed', String(saved));
      button.title = saveLabel(saved);
      button.setAttribute('aria-label', button.title + (place ? ' · ' + place.name : ''));
    }
  }

  function savedError(error) {
    $('saved-error-text').textContent = error.status === 401
      ? t('Your session has changed. Sign in again to continue.', 'Сесията ви е променена. Влезте отново, за да продължите.')
      : error.message === 'saved_limit'
        ? t('Remove a saved place before adding more.', 'Премахнете запазено място, преди да добавяте още.')
        : t('Couldn’t update your account. Check your connection and try again.',
          'Профилът не бе обновен. Проверете връзката си и опитайте отново.');
    if (!$('saved-error').open) $('saved-error').showModal();
  }

  function secureSavedLink() {
    if (!account.showSecureConnection('saved')) return false;
    // The guest and secure hotspot pages have separate browser storage.
    const older = bookmarks.legacy();
    if (older.length) {
      const link = new URL($('wifi-account-link').href);
      link.hash = 'saved?' + new URLSearchParams({import:older.join(',')});
      $('wifi-saved-import').href = link.href;
      $('wifi-saved-import').hidden = false;
    }
    return true;
  }

  function openSaved() {
    switchPage('saved');
    bookmarks.refresh();
  }

  function signInSaved(incoming) {
    if (secureSavedLink()) return;
    function show(user) {
      if (incoming?.length) guestImport = {owner:user.username, ids:incoming};
      bookmarks.refresh(user);
      renderSavedAccount();
    }
    if (bookmarks.username) show({username:bookmarks.username});
    else window.PocketJournal.signInFor('saved', show);
  }

  async function savePlace(owner, id, action) {
    const key = owner + ':' + id;
    if (pendingSaves.has(key)) return;
    pendingSaves.add(key);
    const buttons = [...document.querySelectorAll('[data-save]')].filter(button => button.dataset.save === id);
    buttons.forEach(button => button.setAttribute('aria-busy','true'));
    try {
      if (!await bookmarks.change(owner, {action, id})) return;
      const message = action === 'add' ? t('Saved','Добавено в запазените') : t('Removed from saved places','Премахнато от запазените');
      $('announcement').textContent = message + ' · ' + (getPlace(id)?.name || t('Place','Място'));
    } catch (error) { savedError(error); }
    finally {
      buttons.forEach(button => button.removeAttribute('aria-busy'));
      pendingSaves.delete(key);
    }
  }
  async function toggleSaved(id) {
    const action = bookmarks.has(id) ? 'remove' : 'add';
    if (bookmarks.status === 'loading' || bookmarks.status === 'error') await bookmarks.refresh();
    if (bookmarks.status === 'error') return savedError(new Error('unavailable'));
    if (bookmarks.status !== 'loading') savePlace(bookmarks.username, id, action);
  }
  $('saved-login').onclick = () => signInSaved();
  $('saved-import').onclick = async () => {
    const owner = bookmarks.username;
    const incoming = guestImport?.owner === owner ? guestImport.ids : null;
    $('saved-import').disabled = true;
    try {
      if (await bookmarks.change(owner, {action:'import', ids:incoming})) {
        guestImport = null;
        renderSavedAccount();
        $('announcement').textContent = t('Bookmarks added to your account.','Отметките са добавени в профила ви.');
      }
    } catch (error) { savedError(error); }
    finally { $('saved-import').disabled = false; }
  };
  $('saved-logout').onclick = async () => {
    $('saved-logout').disabled = true;
    try {
      await account.request('logout', 'POST', {}, bookmarks.username);
      account.changed('account','saved');
    } catch (error) { savedError(error); }
    finally { $('saved-logout').disabled = false; }
  };
  window.addEventListener('pocket-saved-state', syncSaved);
  window.addEventListener('pocket-account-changed', () => { guestImport = null; });

  function safeLink(url) {
    try { const parsed = new URL(url); return ['https:','http:'].includes(parsed.protocol) ? escape(parsed.href) : ''; }
    catch { return ''; }
  }

  function sourceLink(url,label) {
    const href = safeLink(url);
    return href ? `<a class="source-link" href="${href}" target="_blank" rel="noopener noreferrer">${escape(label)} ${icon('external')}</a>` : '';
  }

  function eventSchedule(place) {
    const start = new Date(place.start);
    const end = new Date(place.end || NaN);
    if (!Number.isFinite(+start)) return escape(place.when);
    const dayFormat = new Intl.DateTimeFormat(i18n.locale(), {timeZone:'Europe/Sofia', day:'numeric', month:'short', year:'numeric'});
    const timeFormat = new Intl.DateTimeFormat(i18n.locale(), {timeZone:'Europe/Sofia', hour:'2-digit', minute:'2-digit'});
    const first = dayFormat.format(start);
    if (!Number.isFinite(+end)) return `${first} · ${timeFormat.format(start)}`;
    if (first === dayFormat.format(end)) {
      return `${first} · ${timeFormat.format(start)}${+start === +end ? '' : '–' + timeFormat.format(end)}`;
    }
    return `${first} – ${dayFormat.format(end)}`;
  }

  const closeButton = () => `<button class="dialog-close" data-action="close" aria-label="${t('Close details','Затваряне')}">${icon('close')}</button>`;
  function displayDialog(html) {
    $('dialog-content').innerHTML = html;
    if (!$('dialog').open) $('dialog').showModal();
    transport.syncStop();
    $('dialog').scrollTop = 0;
    $('dialog').querySelector('.dialog-close')?.focus({preventScroll:true});
  }
  function openPlace(id) {
    const place = getPlace(id);
    if (!place) return;
    state.selected = id;
    activeModal = id;
    dialogView = {type:'place',id};
    const directions = `https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lng}&hl=${i18n.lang}`;
    const photo=photoFor(place);
    const localName = i18n.lang === 'en' && (place.originalName || place.nativeName);
    displayDialog(`${closeButton()}${photo ? `<img class="dialog-picture" src="${escape(photo)}" alt="">` : ''}<div class="dialog-body">${categoryBadge(place)}
      <div class="dialog-heading"><h2 id="dialog-title">${escape(place.name)}</h2>${saveButton(place)}</div>
      ${localName && localName !== place.name && /[а-я]/i.test(localName) ? `<p class="native-name">${isEvent(place) ? 'Original title' : 'Local name'} · <span lang="bg">${escape(localName)}</span></p>` : ''}
      <p class="description">${escape(place.description)}</p>
      <div class="detail-line">${icon('pin')}<span>${escape(/(Dobrich|Добрич)$/i.test(place.address)?place.address:place.address+t(', Dobrich',', Добрич'))}</span></div>
      ${isEvent(place) ? `<div class="detail-line">${icon('clock')}<span>${eventSchedule(place)} · ${t('Sofia time','местно време')}</span></div>` : place.ratingLookup ? `<div class="detail-line">${googleRatingSlot(place)}<div class="directory-rating" data-rating-details>${ratingDetails(place)}</div></div>` : ''}
      ${isTransit(place)?transport.stationDetails(place):''}
      <button type="button" class="action trip-here" data-trip-to="${escape(place.id)}" aria-haspopup="dialog">${icon('route')}${t('Plan a route here','Планирай маршрут дотук')}${icon('arrow-right')}</button>
      <div class="visit-actions"><button type="button" class="journal-visit" data-plan-place="${escape(place.id)}" aria-haspopup="dialog">${icon('calendar')}${t('Add to day plan','Добави в плана за деня')}${icon('plus')}</button>
        <button type="button" class="journal-visit" data-journal-place="${escape(place.id)}" aria-haspopup="dialog">${icon('journal')}${t('Log a private visit','Запиши посещение в дневника')}${icon('arrow-right')}</button></div>
      <div class="actions"><a class="action primary" href="${directions}" target="_blank" rel="noopener noreferrer">${icon('directions')}${t('Directions','Упътвания')}</a><button class="action" data-show-map="${escape(place.id)}">${icon('map')}${t('Show on map','На картата')}</button><button class="action" data-traffic="${escape(place.id)}">${icon('traffic')}${t('Traffic nearby','Трафик наблизо')}</button></div>
      <div class="source-links">${sourceLink(place.source, place.sourceLabel || t('Original listing','Първоизточник'))}${place.website ? sourceLink(place.website,place.stopCode?t('Stop timetable','Разписание на спирката'):isTransit(place)?t('Station information','Информация за гарата'):t('Venue information','Информация за мястото')) : ''}</div>
    </div>`);
    document.querySelectorAll('.spot').forEach(el => el.classList.toggle('is-selected', el.dataset.place === id));
    map.select(id, {pan:false});
    window.PocketGoogleRatings?.mount(document);
  }

  function openGroup(ids) {
    const programmes = ids.map(id => getPlace(id)).filter(Boolean).sort((a,b) => Date.parse(a.start)-Date.parse(b.start));
    if (!programmes.length) return;
    activeModal = null;
    dialogView = {type:'group',ids};
    if(!programmes.every(isEvent)) {
      const transitGroup=programmes.every(isTransit);
      displayDialog(`${closeButton()}<div class="sources venue-events"><h2 id="dialog-title">${transitGroup?t('Nearby stops','Спирки наблизо'):t('Nearby places','Места наблизо')}</h2><div class="venue-schedule">${programmes.map(p=>`<button data-open="${escape(p.id)}"><span>${escape(p.name)}<small>${escape(p.address)}${p.routeIds?.length?t(' · Lines ',' · Линии ')+escape(p.routeIds.join(', ')):''}</small></span>${icon('arrow-right')}</button>`).join('')}</div></div>`);return;
    }
    const venue = programmes[0].address.split(',')[0];
    displayDialog(`${closeButton()}<div class="sources venue-events"><span class="category events">${icon('calendar')}${t('Upcoming events','Предстоящи събития')}</span><h2 id="dialog-title">${escape(venue)}</h2><div class="venue-schedule">${programmes.map(place => `<button data-open="${escape(place.id)}"><span>${escape(place.name)}<small>${eventSchedule(place)}</small></span>${icon('arrow-right')}</button>`).join('')}</div></div>`);
  }

  function showOnMap(id) {
    const place = getPlace(id);
    if (!place) return;
    $('dialog').close();
    if(isTransit(place)) {
      if(state.page!=='transport' || !transport.contains(id)) {clearSearch();transport.setTab(place.stopCode?'stops':'stations');}
      state.page='transport';history.replaceState(null,'','#transport');
    }
    else if (!filteredPlaces().some(p => p.id === id) || state.page==='transport') { clearSearch(); state.category = 'all'; state.page = 'explore'; history.replaceState(null,'','#explore'); }
    state.selected = id;
    setView('map');
    revealActiveFilter();
    requestAnimationFrame(() => { map.flyTo(place.lat,place.lng); map.select(id, {pan:false}); });
    $('map-panel').scrollIntoView({block:'nearest'});
  }

  function showSources() {
    dialogView = {type:'sources'};
    activeModal = null;
    displayDialog(`${closeButton()}<div class="sources"><h2 id="dialog-title">${t("Sources & credits","Източници и автори")}</h2>
      <h3>${t("Coffee, fast food & restaurants","Кафе, бързо хранене и ресторанти")}</h3><p>${t("The guide checks Mangrove when you open or reload the page. Sorting by rating uses Mangrove scores converted to a five-star scale. If a place has no Mangrove score, the guide uses a dated Google Maps score from Kude.bg when available. Google Maps displays its own rating when enabled.","При отваряне или презареждане на страницата пътеводителят проверява оценките в Mangrove. За сортиране по оценка ги преизчислява по петзвездна скала. Ако заведението няма оценка в Mangrove, се използва оценка от Google Карти с посочена дата, когато такава е публикувана в Kude.bg. При включена услуга Google Карти показва собствената си оценка.")}</p>${sourceLink('https://visit.dobrich.bg/restoranti/', t('Visit Dobrich restaurants','Ресторанти в Добрич'))} · ${sourceLink('https://mangrove.reviews/','Mangrove')} · ${sourceLink('https://creativecommons.org/licenses/by/4.0/','CC BY 4.0')} · ${sourceLink('https://kude.bg/','Kude.bg')}
      <h3>${t("Events","Събития")}</h3><p>${t("Programmes come from the municipal tourism office and cultural calendar. Dates follow Sofia time. The server checks for new listings, and the guide keeps previously sourced events available offline until they finish.","Програмата е от туристическия портал и културния календар на общината. Часовете са местни за Добрич. Сървърът проверява за нови събития. Вече заредените събития остават достъпни без интернет до края им.")}</p>${sourceLink('https://visit.dobrich.bg/',t('Visit Dobrich','Туристически портал на Добрич'))} &nbsp; ${sourceLink('https://www.dobrich.bg/bg/kulturen-kalendar',t('Municipal calendar','Културен календар на общината'))}
      <h3>${t("Bus routes, stops & rail","Автобусни линии, спирки и гари")}</h3><p>${t("GPS readings come from LiveTransport.eu and the independent Dobrich Bus Map. Between readings, the map estimates movement using the bus’s speed and route. Tap a bus for its next stop and arrival time. Estimates use the reported trip delay or the remaining distance along the route. LiveTransport.eu also supplies stop departure boards and the timetable.","GPS данните идват от LiveTransport.eu и независимата карта „Автобуси Добрич“. Между обновяванията картата изчислява приблизителната позиция на автобуса според скоростта и маршрута му. Докоснете автобус, за да видите следващата спирка и часа на пристигане. Прогнозата отчита закъснението на курса или оставащото разстояние по маршрута. LiveTransport.eu предоставя и данните за тръгванията от спирките и разписанието.")}</p>${sourceLink('https://bus.selectit.bg/',t('Dobrich Bus Map','Автобуси Добрич'))} · ${sourceLink('https://livetransport.eu/#/dobrich','LiveTransport.eu')} · ${sourceLink(transit.source,t('Published timetable','Публикувано разписание'))} · ${sourceLink(transit.license,t('LiveTransport timetable licence (CC BY 4.0)','Лиценз на разписанието от LiveTransport (CC BY 4.0)'))} · ${sourceLink(transit.municipalScheme,t('Municipal transport scheme','Общинска транспортна схема'))}
      <h3>${t("Nightlife, culture & youth","Нощен живот, култура и младежки дейности")}</h3><p>${t("Each venue links to its directory listing, official site, or entry in the city’s tourism guide.","Към всяко място има връзка към неговия профил, официален сайт или страница в туристическия портал на града.")}</p>${sourceLink('https://visit.dobrich.bg/',t('Visit Dobrich','Туристически портал на Добрич'))}
      <h3>${t("Traffic","Трафик")}</h3><p>${t("Waze displays current driver reports on its live map. The Google Maps link opens traffic conditions at the selected coordinates.","Картата на Waze показва актуални сигнали от шофьори. Връзката към Google Карти отваря трафика около избраното място.")}</p>${sourceLink('https://developers.google.com/waze/iframe',t('Waze Live Map','Карта на Waze'))} · ${sourceLink('https://developers.google.com/maps/documentation/urls/get-started',t('Google Maps','Google Карти'))}
      <h3>${t("Map & images","Карта и снимки")}</h3><p>${t("Street geometry and neighbourhood label points © OpenStreetMap contributors. The municipal street directory identifies local residential areas and streets with the same names.","Уличната мрежа и координатите на надписите за кварталите са от сътрудниците на OpenStreetMap. Общинският указател посочва жилищните комплекси и едноименните улици.")}</p>${sourceLink('https://www.openstreetmap.org/copyright','OpenStreetMap')} · ${sourceLink('https://www.dobrich.bg/bg/azbuchen-ukazatel-na-ulitsite-v-dobrich-1',t('Dobrich street directory','Указател на улиците в Добрич'))}
      <p>${t("The folded map on the cover shows streets and parks in central Dobrich using the same OpenStreetMap data as the interactive map. The photos illustrate the guide’s categories.","Сгънатата карта на заглавното изображение показва улиците и парковете в централната част на Добрич по същите данни от OpenStreetMap като интерактивната карта. Снимките илюстрират категориите в пътеводителя.")}</p>${sourceLink('https://unsplash.com/',t('Unsplash photography','Снимки от Unsplash'))}
    </div>`);
  }

  $('filters').addEventListener('click', event => { const btn = event.target.closest('[data-filter]'); if (btn) showCategory(btn.dataset.filter); });
  $('query').addEventListener('input', event => {
    state.query = event.target.value;
    $('result-list').scrollTop = 0;
    render();
    if (phoneLayout.matches || mapExpanded) fitMapResults();
  });
  $('query').addEventListener('keydown', event => {
    if ((phoneLayout.matches || mapExpanded) && event.key === 'Enter' && !event.isComposing) {
      event.target.blur();
      if (mapExpanded) return;
      if (state.query.trim()) setView('list');
      $('explorer').scrollIntoView({block:'start'});
    }
  });
  let distanceOrigin;
  window.addEventListener('pocket-position', ({detail}) => {
    if (detail && distanceOrigin && window.PocketWalk.distance(detail,distanceOrigin) < 40) return;
    distanceOrigin = detail;
    if (!detail && state.sort === 'nearby') $('sort').value = state.sort = 'recommended';
    if (!trips.active()) render();
  });
  $('sort').addEventListener('change', async event => {
    const sort = event.target.value;
    if (sort === 'nearby' && !gps.current()) {
      try { await gps.locate(); } catch (error) {
        $('sort').value = state.sort;
        trips.locationError(error);
        return;
      }
    }
    if ($('sort').value !== sort) return;
    state.sort = sort; $('result-list').scrollTop = 0; render();
  });
  $('trip-open').onclick = () => trips.open();
  $('map-view').onclick = () => setView('map');
  $('list-view').onclick = () => setView('list');
  $('more-results').onclick = () => {
    setView('list');
    $('explorer').scrollIntoView({block:'start'});
  };
  $('nav-explore').onclick = () => switchPage('explore');
  $('nav-saved').onclick = () => openSaved();
  $('nav-transport').onclick = () => switchPage('transport');
  $('nav-traffic').onclick = () => window.PocketTraffic.open();
  $('nav-planner').onclick = () => {
    history.replaceState(null, '', '#planner');
    window.PocketPlanner.open();
  };
  $('nav-journal').onclick = () => window.PocketJournal.open();
  document.querySelector('.wordmark').onclick = event => { event.preventDefault(); switchPage('explore'); window.scrollTo(0,0); };
  function openAccountLink() {
    const [page, query] = location.hash.slice(1).split('?');
    if (!['planner','journal','saved'].includes(page)) return false;
    const params = new URLSearchParams(query);
    const id = params.get('place');
    const place = id && getPlace(id);
    history.replaceState(null, '', '#' + (page === 'planner' ? 'planner' : state.page));
    if (page === 'saved') {
      const incoming = params.get('import')?.split(',').filter(bookmarks.validId).slice(0,5000);
      openSaved();
      if (params.get('signin') === '1' || incoming?.length) signInSaved(incoming);
      else if (place) openPlace(place.id);
    } else if (page === 'planner') window.PocketPlanner.open(place?.id);
    else window.PocketJournal.open(place);
    return true;
  }
  window.addEventListener('hashchange', () => {
    if (openAccountLink()) return;
    if (window.PocketJournal.isSigningInFor('planner') || window.PocketJournal.isSigningInFor('saved')) $('private-journal').close();
    if ($('day-planner').open) $('day-planner').close();
    switchPage(['#saved','#transport'].includes(location.hash) ? location.hash.slice(1) : 'explore', false);
  });
  function syncPlannerHash() {
    if (location.hash === '#planner' && !$('day-planner').open && !window.PocketJournal.isSigningInFor('planner')) {
      history.replaceState(null, '', '#' + state.page);
    }
  }
  $('day-planner').addEventListener('close', syncPlannerHash);
  $('private-journal').addEventListener('close', syncPlannerHash);
  $('wifi-account').addEventListener('close', syncPlannerHash);
  $('zoom-in').onclick = () => map.zoomIn();
  $('zoom-out').onclick = () => map.zoomOut();
  $('recenter').onclick = () => {
    if (trips.active()) return trips.fit();
    if (phoneLayout.matches || mapExpanded) fitMapResults();
    else if (state.page === 'transport') transport.fit();
    else map.reset();
  };
  $('all-events').onclick = () => {
    clearSearch();
    state.page = 'explore';
    if (phoneLayout.matches) state.view = 'list';
    showCategory('events');
    $('explorer').scrollIntoView({block:'start'});
  };
  $('sources').onclick = showSources;
  $('dialog').addEventListener('close', () => { if (!$('dialog').open) {activeModal = null; dialogView = null; transport.syncStop();} });
  $('dialog').addEventListener('click', e => { if (e.target === $('dialog')) $('dialog').close(); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if(target.dataset.transitTab) {transport.setTab(target.dataset.transitTab);changeTransport();}
    else if(target.dataset.route) {
      transport.setRoute(target.dataset.route, Number(target.dataset.routeDirection || 0), target.dataset.vehicleId);
      changeTransport();
    }
    else if(target.dataset.traffic) {
      const id = target.dataset.traffic;
      window.PocketTraffic.open({...getPlace(id), resolveName:lang => getPlace(id,lang)?.name});
    }
    else if(target.dataset.action==='clear-transit') {clearSearch();render();}
    else if (target.dataset.tripTo) trips.open({destination:target.dataset.tripTo});
    else if (target.dataset.planPlace) window.PocketPlanner.open(target.dataset.planPlace);
    else if (target.dataset.journalPlace) {
      const place = getPlace(target.dataset.journalPlace);
      if (place) window.PocketJournal.open({id:place.id, name:place.name});
    }
    else if (target.dataset.save) toggleSaved(target.dataset.save);
    else if (target.dataset.action === 'open-saved') openSaved();
    else if (target.dataset.open) openPlace(target.dataset.open);
    else if (target.dataset.showMap) showOnMap(target.dataset.showMap);
    else if (target.dataset.action === 'close') $('dialog').close();
    else if (target.dataset.action === 'clear') { clearSearch(); showCategory('all'); }
    else if (target.dataset.action === 'explore') switchPage('explore');
  });
  document.addEventListener('keydown', event => {
    if (document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape' && mapExpanded) {
      event.preventDefault();
      exitMap();
    }
    if (event.key === '/' && !['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)) {
      event.preventDefault(); $('query').focus();
    }
  });

  function applyEvents(updated) {
    if (Array.isArray(updated)) events = [...updated].sort((a,b) => Date.parse(a.start)-Date.parse(b.start));
    window.PocketPlanner.refreshPlaces();
    eventStrip();
    render();
  }

  let checkingRatings = false;
  async function refreshRatings() {
    if (checkingRatings) return;
    checkingRatings = true;
    try { venues = await window.PocketRatings.refresh(); }
    finally { checkingRatings = false; }

    const list = $('result-list');
    for (const venue of venues) {
      const meta = list.querySelector(`[data-place="${venue.id}"] [data-card-rating]`);
      if (meta) meta.innerHTML = cardRating(localize(venue));
    }
    if (state.sort === 'rating' && state.page !== 'transport') {
      const rows = new Map([...list.querySelectorAll('[data-place]')].map(row => [row.dataset.place,row]));
      const focused = list.contains(document.activeElement) && document.activeElement;
      filteredPlaces().forEach((place,index) => {
        const row = rows.get(place.id);
        if (row && row !== list.children[index]) list.insertBefore(row,list.children[index]);
      });
      if (focused && focused !== document.activeElement) focused.focus({preventScroll:true});
    }
    const details = $('dialog-content').querySelector('[data-rating-details]');
    if ($('dialog').open && details && activeModal) {
      const focused = details.contains(document.activeElement);
      details.innerHTML = ratingDetails(getPlace(activeModal));
      if (focused) details.querySelector('a')?.focus({preventScroll:true});
    }
  }
  $('language').addEventListener('change', e => i18n.setLanguage(e.target.value));
  $('theme-toggle').addEventListener('click', () => i18n.setTheme(i18n.theme === 'dark' ? 'light' : 'dark'));
  window.addEventListener('pocket-preferences', ({detail}) => {
    renderPreferences();
    if (!detail.languageChanged) return;
    eventStrip();
    render();
    revealActiveFilter();
    if ($('dialog').open && dialogView) {
      if (dialogView.type === 'group') openGroup(dialogView.ids);
      else if (dialogView.type === 'sources') showSources();
      else openPlace(dialogView.id);
    }
  });
  renderPreferences();
  window.PocketGoogleRatings?.refresh(venues);
  applyEvents(events);
  bookmarks.refresh();
  openAccountLink();
  refreshRatings();
  window.addEventListener('pageshow', event => {
    if (event.persisted) { window.PocketGoogleRatings?.refresh(venues); refreshRatings(); }
  });
  if(state.page==='transport') requestAnimationFrame(()=>transport.fit());
  async function refreshEvents() {
    try { applyEvents(await window.DobrichEvents.refresh()); }
    catch { applyEvents(window.DobrichEvents.current()); }
  }
  refreshEvents();
  let lastCheck = Date.now();
  function checkTime() {
    if (document.hidden) return;
    if (bookmarks.username) bookmarks.refresh();
    if (Date.now() - lastCheck >= 15 * 60 * 1000) {
      lastCheck = Date.now();
      refreshEvents();
    } else {
      const current = window.DobrichEvents.current();
      if (current.length !== events.length || current.some(p => !events.some(old => old.id === p.id))) applyEvents(current);
    }
  }
  window.setInterval(checkTime, 60000);
  document.addEventListener('visibilitychange', checkTime);
})();
