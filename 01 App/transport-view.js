window.createTransportView = function createTransportView({map, icon, escape, sourceLink, resultRow, normalize, onChange}) {
  const transit = window.PocketTransit;
  const i18n = window.PocketI18n;
  const t = (en,bg) => i18n.t(en,bg);
  const localPlace = p => transit.localizePlace(p,i18n.lang);
  const localRoute = r => transit.localizeRoute(r,i18n.lang);
  const {matchDirection} = window.PocketBusArrivals;
  const displayNumber = n => i18n.lang==='bg'?n.replace('A','А'):n;
  const $ = id => document.getElementById(id);
  const routes = new Map(transit.routes.map(r => [r.id,r]));
  const stops = new Map(transit.stops.map(p => [p.id,p]));
  const stations = transit.places.filter(p => !stops.has(p.id));
  const sofiaClock = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Sofia',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const sofiaOffset = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Sofia',timeZoneName:'longOffset'});
  const scheduleDays = [];
  for (let day=Date.parse(transit.validFrom+'T12:00:00Z');day<=Date.parse(transit.validThrough+'T12:00:00Z');day+=86400000) {
    scheduleDays.push(new Date(day).toISOString().slice(0,10));
  }
  let scheduleSelection;
  let tab = 'routes', chosen = null, direction = 0, visibleCoords = [], mappedIds = new Set();
  let toolbarKey = '';
  const color = r => /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : '#69579b';
  const pollEvery = 15000;
  const maxFeedAge = 45000;
  const maxPositionAge = 5 * 60000;
  let active = false, vehicleRoutes = null, selectedVehicle = null;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const narrowScreen = matchMedia('(max-width: 730px)');
  const touchScreen = matchMedia('(pointer: coarse)');
  // Only the current request may publish results or schedule the next poll.
  function liveFeed(listKey, paint) {
    let url = '', controller = null, timer;
    const state = {data:null, failed:false, httpStatus:0, follow};
    async function read() {
      const request = new AbortController();
      controller = request;
      const timeout = setTimeout(() => request.abort(), 12000);
      let response;
      try {
        response = await fetch(url, {cache:'no-store',signal:request.signal});
        if (!response.ok) throw new Error('Live transport unavailable');
        const data = await response.json();
        if (!Array.isArray(data?.[listKey])) throw new Error('Missing transit data');
        if (request !== controller) return;
        state.data = data;
        state.failed = false;
      } catch {
        if (request === controller) state.failed = true;
      } finally {
        clearTimeout(timeout);
        if (request === controller) {
          state.httpStatus = response?.status || 0;
          controller = null;
          paint();
          timer = setTimeout(read, state.httpStatus === 404 ? 5 * 60000 : pollEvery);
        }
      }
    }
    function follow(nextURL) {
      if (url === nextURL) return;
      url = nextURL;
      clearTimeout(timer);
      controller?.abort();
      controller = null;
      state.data = null;
      state.failed = false;
      state.httpStatus = 0;
      if (url) read();
    }
    return state;
  }
  const positions = liveFeed('vehicles',showLive);
  const board = liveFeed('departures',showBoard);
  const arrivalRows = new Map();
  let selectedArrivalContent = '';
  const gpsSources = new Map([
    ['livetransport', {url:'https://livetransport.eu/#/dobrich', en:'LiveTransport.eu', bg:'LiveTransport.eu'}],
    ['dobrich-bus-map', {url:'https://bus.selectit.bg/', en:'Dobrich Bus Map', bg:'Карта на автобусите в Добрич'}]
  ]);
  function showGpsSources(ids) {
    const sources = [...new Set(ids)].filter(id => gpsSources.has(id));
    const container = $('transit-live-sources');
    const key = [i18n.lang, ...sources].join(':');
    if (container.dataset.sources === key) return;
    container.dataset.sources = key;
    container.innerHTML = sources.map(id => {
      const source = gpsSources.get(id);
      return sourceLink(source.url, t(source.en,source.bg));
    }).join(' ');
  }
  $('fit-live-buses').addEventListener('click', () => {
    if ($('map-view').getAttribute('aria-pressed') !== 'true') $('map-view').click();
    requestAnimationFrame(() => map.fitVehicles());
    $('map-panel').scrollIntoView({block:'nearest'});
  });
  $('map').addEventListener('click', event => {
    const marker = event.target.closest('button[data-vehicle-id]');
    if (marker) { selectedVehicle = marker.dataset.vehicleId; showLive(); }
  });
  $('bus-arrival-list').addEventListener('click', event => {
    const row = event.target.closest('button[data-bus-arrival]');
    if (!row) return;
    selectedVehicle = row.dataset.busArrival;
    if ($('map-view').getAttribute('aria-pressed') !== 'true') $('map-view').click();
    showLive();
    requestAnimationFrame(() => map.fitVehicles(row.dataset.busArrival));
    $('map-panel').scrollIntoView({block:'nearest'});
  });
  $('transit-selected-bus').querySelector('.selected-arrival-close').addEventListener('click', () => {
    const marker = Array.from($('map').querySelectorAll('button[data-vehicle-id]'))
      .find(node => node.dataset.vehicleId === selectedVehicle);
    selectedVehicle = null;
    showLive();
    (marker && !marker.hidden ? marker : $('map')).focus({preventScroll:true});
  });
  $('route-bar').addEventListener('click', event => {
    if (narrowScreen.matches && event.target.closest('.all-lines')) {
      requestAnimationFrame(() => $('directory-title').scrollIntoView({block:'start'}));
    }
  });
  function arrivalReading(bus, route, now, clock) {
    const arrival = window.PocketBusArrivals.describe(bus, route, now);
    const departure = arrival.event === 'departure';
    const waiting = arrival.reason === 'terminal' ? t('End of route','Крайна спирка') :
      arrival.reason === 'layover' ? t('Bus on layover','Престой на автобуса') : '';
    const stop = arrival.stopName || waiting || t('Next stop unavailable','Няма данни за следващата спирка');
    const time = arrival.arrivalAt;
    const timed = !positions.failed && Number.isFinite(time);
    const kind = arrival.kind === 'live' ? t('Live','На живо') : arrival.kind === 'scheduled' ?
      t('Scheduled','По разписание') : t('Estimated','Прогноза');
    const minutes = timed && (time-now <= 15000 ? t('Due','Всеки момент') :
      Math.ceil((time-now)/60000) + t(' min',' мин'));
    const when = timed ? clock.format(time)+' · '+kind : arrival.stopName ? waiting : '';
    const eta = minutes || (departure ? t('Time unknown','Няма час') : t('No ETA','Няма прогноза'));
    const prefix = departure ? t('Dep. ','Тр. ') : arrival.kind === 'estimated' ? '≈' : '';
    const markerEta = timed ? prefix+(time-now <= 15000 ? t('Due','Сега') : minutes) : '';
    return {stop, stopId:arrival.stopId, named:Boolean(arrival.stopName), when, eta, markerEta, timed, departure,
      label:departure ? t('Departs from','Тръгва от') : t('Next stop','Следваща спирка')};
  }
  function arrivalBadge(bus) {
    return '<span class="line-no" style="--line-color:'+bus.color+'">'+(bus.routeLabel ?
      '<span class="sr-only">'+t('Line ','Линия ')+'</span>'+escape(bus.routeLabel) : icon('bus'))+'</span>';
  }
  function updateArrivalList(vehicles) {
    const list = $('bus-arrival-list');
    $('bus-arrivals').hidden = !vehicles.length;
    const ordered = [...vehicles].sort((a,b) => a.routeLabel.localeCompare(b.routeLabel,i18n.locale(),{numeric:true}) ||
      String(a.id).localeCompare(String(b.id)));
    const present = new Set(ordered.map(bus => String(bus.id)));
    for (const [id,row] of arrivalRows) if (!present.has(id)) { row.remove(); arrivalRows.delete(id); }
    ordered.forEach((bus,index) => {
      const id = String(bus.id);
      let row = arrivalRows.get(id);
      if (!row) {
        row = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button'; button.dataset.busArrival = id;
        button.setAttribute('aria-controls','transit-selected-bus');
        row.append(button); arrivalRows.set(id,row);
      }
      if (list.children[index] !== row) list.insertBefore(row,list.children[index] || null);
      const button = row.firstElementChild, a = bus.arrival;
      const name = a.departure ? a.label+' '+a.stop : a.stop;
      const content = arrivalBadge(bus)+'<span class="arrival-stop"><b>'+escape(name)+'</b>'+
        (a.when ? '<small>'+escape(a.when)+'</small>' : '')+'</span><strong class="arrival-minutes'+
        (a.timed ? '' : ' unavailable')+'">'+escape(a.eta)+'</strong>';
      if (button._content !== content) { button.innerHTML = content; button._content = content; }
      button.title = t('Show this bus on the map','Покажи автобуса на картата');
      button.setAttribute('aria-expanded',String(id === selectedVehicle));
    });
  }
  function showLive() {
    const bar = $('transit-live');
    bar.hidden = !active || tab === 'stations';
    if (bar.hidden) { $('transit-selected-bus').hidden = true; map.setVehicles([]); return; }
    const now = Date.now();
    const snapshot = positions.data;
    const selectedRoute = routes.get(chosen);
    const selectedDirection = selectedRoute?.directions[direction];
    const observed = (snapshot?.vehicles || []).filter(bus =>
      (!vehicleRoutes || vehicleRoutes.has(bus.routeId)) &&
      (!selectedRoute || matchDirection(bus,selectedRoute) === direction));
    const clock = new Intl.DateTimeFormat(i18n.locale(), {timeZone:'Europe/Sofia',hour:'2-digit',minute:'2-digit',second:'2-digit'});
    const arrivalClock = new Intl.DateTimeFormat(i18n.locale(), {timeZone:'Europe/Sofia',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const fresh = (time, maxAge) => Number.isFinite(time) && time >= now - maxAge && time <= now + 30000;
    const sourceTime = Date.parse(snapshot?.updatedAt);
    const freshFeed = fresh(sourceTime,maxFeedAge);
    const vehicles = observed.filter(bus => fresh(Date.parse(bus.updatedAt),
      (bus.source || snapshot.source) === 'dobrich-bus-map' ? 180000 : maxPositionAge)
      && Number.isFinite(bus.lat) && Number.isFinite(bus.lng)).map(bus => {
      const route = routes.get(bus.routeId);
      const routeLabel = bus.routeId ? displayNumber(bus.routeId) : '';
      const line = routeLabel ? t('Bus on line ', 'Автобус по линия ') + routeLabel : t('Bus', 'Автобус');
      const status = bus.status === 'layover' ? t('Waiting', 'Изчаква') :
        bus.status === 'assigned' ? t('Assigned to route', 'Назначен по линията') : '';
      const speed = Number.isFinite(bus.speedMps) ? Math.round(bus.speedMps*3.6) + t(' km/h',' км/ч') : '';
      const source = gpsSources.get(bus.source || snapshot.source || 'livetransport');
      const directionIndex = route ? matchDirection(bus,route) : -1;
      const matched = route?.directions[directionIndex];
      const directions = matched ? [matched] : route?.directions.filter(d => d.variant === 'feed' && d.shape?.length) || [];
      const arrival = arrivalReading(bus,route,now,arrivalClock);
      const gpsTitle = [line, status, speed, 'GPS ' + clock.format(new Date(bus.updatedAt)), source && t(source.en,source.bg)].filter(Boolean).join(' · ');
      const next = arrival.named ? arrival.label+' · '+arrival.stop : arrival.stop;
      return {...bus, routeId:route?.id || '', routeLabel, color:route ? color(route) : '#377771',
        shapes:directions.map(d => d.shape), forward:Boolean(matched), directionIndex,
        suspended:positions.failed || reducedMotion.matches, arrival, gpsTitle, selected:String(bus.id) === selectedVehicle,
        title:[line,next,arrival.eta,arrival.when,status,speed,'GPS '+clock.format(new Date(bus.updatedAt)),source && t(source.en,source.bg)].filter(Boolean).join(' · ')};
    });
    $('transit-motion-note').hidden = !map.setVehicles(vehicles);
    updateArrivalList(vehicles);
    const selection = vehicles.find(bus => String(bus.id) === selectedVehicle);
    const detail = $('transit-selected-bus');
    detail.hidden = !selection;
    if (selection) {
      const seconds = Math.max(0, Math.floor((now - Date.parse(selection.updatedAt)) / 1000));
      const relative = new Intl.RelativeTimeFormat(i18n.locale(), {style:'short'});
      const age = seconds < 60 ? relative.format(-seconds, 'second') : relative.format(-Math.floor(seconds/60), 'minute');
      const a = selection.arrival;
      const stopLink = a.stopId && stops.has(a.stopId);
      const name = stopLink ? '<button type="button" data-open="'+escape(a.stopId)+'">'+escape(a.stop)+
        ' '+icon('arrow-right')+'</button>' : '<b>'+escape(a.stop)+'</b>';
      const content = '<div class="selected-arrival-main">'+arrivalBadge(selection)+'<div><small>'+a.label+
        '</small>'+name+'</div><strong class="arrival-minutes'+(a.timed ? '' : ' unavailable')+'">'+escape(a.eta)+'</strong></div>'+
        (a.when ? '<span class="selected-arrival-time">'+escape(a.when)+'</span>' : '')+
        '<small class="selected-bus-gps"></small>';
      const copy = detail.querySelector('.selected-arrival-copy');
      // Keep the tap target alive while the GPS age ticks between touchstart and click.
      if (selectedArrivalContent !== content) {
        const restoreFocus = copy.contains(document.activeElement);
        copy.innerHTML = content;
        selectedArrivalContent = content;
        if (restoreFocus) (copy.querySelector('button') || detail.querySelector('.selected-arrival-close')).focus({preventScroll:true});
      }
      copy.querySelector('.selected-bus-gps').textContent = selection.gpsTitle+' · '+age;
    } else selectedVehicle = null;
    $('fit-live-buses').hidden = !vehicles.length;
    showGpsSources(vehicles.length ? vehicles.map(bus => bus.source || snapshot.source || 'livetransport') :
      snapshot?.sources?.length ? snapshot.sources : [snapshot?.source || 'livetransport']);
    let status, state, timeLabel = '';
    const newest = vehicles.reduce((stamp, bus) => Math.max(stamp, Date.parse(bus.updatedAt)), 0);
    if (newest) timeLabel = t('Latest GPS reading at ', 'Последен GPS отчет в ') + clock.format(newest);
    else if (Number.isFinite(sourceTime)) {
      timeLabel = t('Feed updated at ', 'Данни към ') + new Intl.DateTimeFormat(i18n.locale(), {
        timeZone:'Europe/Sofia',day:'numeric', month:'short',hour:'2-digit',minute:'2-digit'
      }).format(sourceTime);
    }
    if (vehicles.length && (positions.failed || !freshFeed || !fresh(newest,maxFeedAge))) {
      state = 'recent';
      status = vehicles.length === 1 ? t('Last known position of 1 bus', 'Последна известна позиция на 1 автобус') :
        t('Last known positions of ' + vehicles.length + ' buses', 'Последни известни позиции на ' + vehicles.length + ' автобуса');
    } else if (positions.failed) {
      state = 'unavailable'; status = t('Live updates unavailable', 'Данните на живо са недостъпни');
    } else if (!snapshot) {
      state = 'loading'; status = t('Checking bus positions…', 'Зареждане на позициите на автобусите…');
    } else if (!freshFeed || (observed.length && !vehicles.length)) {
      state = 'stale'; status = t('Bus positions are out of date', 'Позициите на автобусите не са актуални');
    } else if (vehicles.length) {
      state = 'live'; status = vehicles.length === 1 ? t('1 bus reporting', '1 автобус подава данни') :
        t(vehicles.length + ' buses reporting', vehicles.length + ' автобуса подават данни');
    } else {
      state = 'empty'; status = t('No buses reporting', 'Няма автобуси, които подават данни');
    }
    if (selectedDirection?.variant === 'council') {
      state = 'empty';
      status = t('Live tracking is unavailable for the council route variant','Няма данни на живо за варианта на общината');
      timeLabel = '';
    } else if (selectedDirection && state === 'empty') {
      status = t('No buses reporting in this direction','Няма автобуси с данни за тази посока');
    }
    bar.dataset.state = state;
    if ($('transit-live-status').textContent !== status) $('transit-live-status').textContent = status;
    $('transit-live-time').textContent = timeLabel;
  }
  function syncPolling() {
    const needed = active && tab !== 'stations' && !document.hidden;
    positions.follow(needed ? '/api/transport/live' : '');
    showLive();
  }
  function setActive(value) {
    if (active === value) return;
    active = value;
    syncPolling();
  }
  document.addEventListener('visibilitychange',() => { syncPolling(); syncStop(); });
  reducedMotion.addEventListener('change',showLive);
  function lineBadge(route) { return `<span class="line-no" style="--line-color:${color(route)}">${escape(displayNumber(route.number))}</span>`; }
  function lineButton(id) {
    const route = routes.get(id);
    return route ? `<button class="line-chip" data-route="${escape(id)}" aria-label="${t('View bus route','Вижте автобусна линия')} ${escape(displayNumber(route.number))}">${lineBadge(route)}</button>` : '';
  }
  function matches(record, query) {
    return normalize(record).includes(normalize(query));
  }
  function syncStop() {
    const panel = $('dialog').open && $('dialog').querySelector('[data-live-board]');
    const id = panel && /^bus-stop-(\d+)$/.exec(panel.dataset.liveBoard)?.[1];
    board.follow(id && !document.hidden ? '/api/transport/stops/' + id + '/live' : '');
    if (panel) showBoard();
  }
  function showBoard() {
    const panel = $('dialog').open && $('dialog').querySelector('[data-live-board]');
    if (!panel) return;
    const data = board.data;
    const checkedAt = Date.parse(data?.checkedAt);
    const age = Date.now() - checkedAt;
    let status, rows = '';
    if (board.httpStatus === 404) status = t('LiveTransport has no departure board for this stop.', 'В LiveTransport няма табло за тази спирка.');
    else if (board.failed) status = t('The stop board is temporarily unavailable.', 'В момента няма връзка с таблото на спирката.');
    else if (!data) status = t('Checking departures…', 'Зареждане на тръгванията…');
    else if (!Number.isFinite(age) || age > maxFeedAge || age < -30000) status = t('The last stop update is out of date.', 'Последните данни за спирката не са актуални.');
    else {
      const day = sofiaClock.format(checkedAt).split(' ')[0];
      const clock = new Intl.DateTimeFormat(i18n.locale(),{timeZone:'Europe/Sofia',hour:'2-digit',minute:'2-digit'});
      const fullClock = new Intl.DateTimeFormat(i18n.locale(),{timeZone:'Europe/Sofia',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
      const formatTime = ms => (sofiaClock.format(ms).split(' ')[0] === day ? clock : fullClock).format(ms);
      const trips = data.departures.filter(d=>Number.isFinite(Date.parse(d.scheduledAt))).slice(0,8);
      status = trips.length ? t('Checked at ', 'Проверено в ') + clock.format(checkedAt)
        : t('No upcoming departures reported for this stop.', 'Няма обявени предстоящи тръгвания за тази спирка.');
      if (trips.length) rows = '<ul>' + trips.map(trip => {
        const scheduled = Date.parse(trip.scheduledAt), expected = Date.parse(trip.expectedAt);
        const timed = (trip.status === 'live' || trip.status === 'previous-trip') && Number.isFinite(expected);
        const label = trip.status === 'cancelled' ? t('Cancelled', 'Отменен курс') :
          timed ? (trip.status === 'previous-trip' ? t('Estimate from previous trip', 'Прогноза от предишния курс') : t('Live estimate','Прогноза на живо')) :
          t('Scheduled', 'По разписание');
        const number = displayNumber(String(trip.routeId || ''));
        const route = routes.get(trip.routeId);
        const badge = number ? lineBadge({number,color:route?.color}) : '';
        const destination = t(trip.headsign || trip.nativeHeadsign,trip.nativeHeadsign || trip.headsign);
        const note = timed && formatTime(expected) !== formatTime(scheduled) ?
          ' · ' + t('scheduled ', 'по разписание ') + formatTime(scheduled) : '';
        return `<li><b>${escape(formatTime(timed ? expected : scheduled))}</b>${badge}<span>${escape(destination || '')}<small>${escape(label + note)}</small></span></li>`;
      }).join('') + '</ul>';
    }
    const message = panel.querySelector('.board-status'), list = panel.querySelector('.board-rows');
    if (message.textContent !== status) message.textContent = status;
    list.innerHTML = rows;
  }
  function stationDetails(place) {
    if (!stops.has(place.id)) {
      const nearby=(place.nearbyStopIds||[]).map(id=>stops.get(id)).filter(Boolean).map(localPlace);
      if(!nearby.length) return '';
      return `<section class="stop-times"><h3>${t('Nearby city bus stops','Близки спирки на градския транспорт')}</h3><div class="venue-schedule">${nearby.map(p=>`<button data-open="${escape(p.id)}"><span>${escape(p.name)}<small>${t('Stop','Спирка №')} ${escape(p.stopCode)} · ${t('Lines','Линии')} ${escape(p.routeIds.map(displayNumber).join(', '))}</small></span>${icon('arrow-right')}</button>`).join('')}</div></section>`;
    }
    const now=new Date();
    const [today,timeNow]=sofiaClock.format(now).split(' ');
    const previous = scheduleSelection?.id===place.id ? scheduleSelection : null;
    const day = previous?.day || today, clock = previous?.time || timeNow;
    const dateLabel = new Intl.DateTimeFormat(i18n.locale(),{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'Europe/Sofia'});
    const availableDays = scheduleDays.includes(day) ? scheduleDays : [day,...scheduleDays];
    const dateOptions = availableDays.map(date=>`<option value="${date}"${date===day?' selected':''}>${escape(dateLabel.format(new Date(date+'T12:00:00Z')))}</option>`).join('');
    return `<section class="stop-times" data-stop-times="${escape(place.id)}"><h3>${t('Bus lines','Автобусни линии')}</h3>${place.routeIds.length ? `<div class="line-links">${place.routeIds.map(lineButton).join('')}</div>` : `<p>${t('No line is assigned to this stop in the published network.','В публикуваната транспортна схема за тази спирка няма посочена линия.')}</p>`}
      <section class="live-board" data-live-board="${escape(place.id)}"><h3>${t('Departures now','Предстоящи тръгвания')} <small>${t('Sofia time','местно време')}</small></h3>
        <div class="board-rows"></div><div class="board-footer"><p class="board-status" role="status"></p>${sourceLink('https://livetransport.eu/#/dobrich','LiveTransport.eu')}</div></section>
      ${place.routeIds.length ? `<h3>${t('Scheduled departures','Тръгвания по разписание')} <small>${t('Sofia time','местно време')}</small></h3><div class="service-controls"><label>${t('Day','Дата')}<select name="service-day" lang="${i18n.lang}">${dateOptions}</select></label><label>${t('From','След')}<input type="${touchScreen.matches ? 'time' : 'text'}" name="service-time" required pattern="([01][0-9]|2[0-3]):[0-5][0-9]" size="5" maxlength="5" autocomplete="off" placeholder="${t('hh:mm','чч:мм')}" value="${escape(clock)}"></label></div><div class="departure-results" aria-live="polite">${departureRows(place.id,previous ? serviceInstant(day,clock) : now)}</div>` : ''}
      <div class="timetable-source">${sourceLink(transit.operatorMap,t('Operator map & times','Карта и разписание на превозвача'))}</div></section>`;
  }
  function serviceInstant(day,clock) {
    const offset=sofiaOffset.formatToParts(new Date(day+'T12:00:00Z')).find(p=>p.type==='timeZoneName').value.replace('GMT','');
    return new Date(day+'T'+clock+':00'+offset);
  }
  function departureRows(id, when) {
    const trips=transit.departures(id,when,8);
    if(!trips.length) return `<p>${t('No later departures are listed for this day. Check the operator timetable for service updates.','За тази дата няма публикувани по-късни тръгвания. Проверете актуалното разписание на превозвача.')}</p>`;
    return `<ul>${trips.map(trip=>`<li><b>${escape(trip.time)}</b>${lineButton(trip.routeId)}<span>${escape(t(trip.headsign,trip.nativeHeadsign))}</span></li>`).join('')}</ul>`;
  }
  $('dialog').addEventListener('change',e=>{
    const panel=e.target.closest('[data-stop-times]');
    if(!panel || !['service-day','service-time'].includes(e.target.name)) return;
    const date=panel.querySelector('[name="service-day"]'),clock=panel.querySelector('[name="service-time"]'),results=panel.querySelector('.departure-results');
    if(!scheduleDays.includes(date.value)) { results.textContent=t('Choose a day within the published timetable.','Изберете дата от периода на разписанието.');return; }
    if(!clock.validity.valid) { results.textContent=t('Enter a 24-hour time, such as 08:30.','Въведете час в 24-часов формат, например 08:30.');return; }
    scheduleSelection={id:panel.dataset.stopTimes,day:date.value,time:clock.value};
    results.innerHTML=departureRows(panel.dataset.stopTimes,serviceInstant(date.value,clock.value));
  });
  function journeyLabel(d) {
    const first = stops.get(d.stopIds[0]);
    const origin = first ? localPlace(first).name : '';
    const destination = t(transit.englishStopName(d.nativeName),d.nativeName);
    if (origin && first.id === d.stopIds.at(-1)) return t('Loop from ','Кръгов маршрут от ')+origin;
    return origin ? origin+' → '+destination : destination;
  }
  function variantName(variant) {
    return variant === 'council' ? t('Council amendment','Вариант на общината') : t('Published timetable','Публикувано разписание');
  }
  function updateRouteBar(route) {
    const bar = $('route-bar');
    bar.hidden = !route;
    if (!route) return;
    const key = route.id+'/'+i18n.lang;
    const variants = [...new Set(route.directions.map(d => d.variant))];
    const hasVariants = variants.length > 1, hasChoice = route.directions.length > 1;
    if (toolbarKey !== key) {
      toolbarKey = key;
      const options = route.directions.map((d,i) => ({variant:d.variant,html:`<option value="${i}">${escape(journeyLabel(d))}</option>`}));
      const groups = variants.map(variant => {
        const choices = options.filter(o => o.variant === variant).map(o => o.html).join('');
        return hasVariants ? `<optgroup label="${escape(variantName(variant))}">${choices}</optgroup>` : choices;
      }).join('');
      const field = hasChoice ? `<label for="route-direction">${t('Direction','Посока')}</label>
        <div class="direction-input"><select id="route-direction" aria-controls="map result-list bus-arrivals">${groups}</select>
        <div class="direction-face" aria-hidden="true"><div><span class="direction-value"></span>${hasVariants?'<small class="direction-variant"></small>':''}</div>${icon('chevron-down')}</div></div>` :
        `<span>${t('Direction','Посока')}</span><strong class="direction-value"></strong>`;
      bar.innerHTML = `<div class="line-toolbar"><button class="all-lines" data-transit-tab="routes">‹ ${t('All routes','Всички линии')}</button>${lineBadge(route)}<div class="direction-field">${field}</div></div>
        <div class="timetable-links">${sourceLink(route.weekdayUrl,t('Weekday timetable','Делнично разписание'))}${route.weekendUrl?sourceLink(route.weekendUrl,t('Weekend & holiday timetable','Разписание за почивни и празнични дни')):''}${sourceLink(route.mapUrl,t('Route map','Карта на маршрута'))}${route.id==='10'?sourceLink(route.website,t('Operator-feed listing','Маршрут по данни на превозвача')):''}</div>${route.notice?`<p class="route-notice">${escape(route.notice)}</p>`:''}`;
    }
    // Keep the native control in place while polling, searching or using the arrow keys.
    const select = $('route-direction');
    if (select && select.value !== String(direction)) select.value = String(direction);
    const current = route.directions[direction];
    bar.querySelector('.direction-value').textContent = journeyLabel(current);
    if (hasVariants) bar.querySelector('.direction-variant').textContent = variantName(current.variant);
  }
  function routeRow(route) {
    const count = new Set(route.directions.flatMap(d=>d.stopIds)).size;
    return `<article class="route-row"><button data-route="${escape(route.id)}">${lineBadge(route)}<span><b>${t('Line','Линия')} ${escape(route.number)}</b><span>${escape(route.name)}</span><small>${count} ${t('stops','спирки')} · ${escape(route.agency)}</small></span>${icon('arrow-right')}</button></article>`;
  }
  function routeStopRow(place,i) {
    return `<article class="route-row itinerary"><button data-open="${escape(place.id)}"><span class="stop-number">${i+1}</span><span><b>${escape(place.name)}</b><small>${t('Stop','Спирка №')} ${escape(place.stopCode)}</small></span>${icon('arrow-right')}</button></article>`;
  }
  function render(query) {
    const rawRoute = routes.get(chosen);
    const route = rawRoute && localRoute(rawRoute);
    const opts = route?.directions[direction];
    const activeRoutes = route ? [route] : transit.routes.filter(r => matches([r.number,'line '+r.number,'линия '+r.number.replace('A','А'),r.name,...r.directions.flatMap(d=>[d.nativeName,d.searchAlias])].join(' '),query)).map(localRoute);
    vehicleRoutes = tab === 'routes' && (route || query.trim()) ? new Set(activeRoutes.map(r=>r.id)) : null;
    const searchable = p => [p.name,p.nativeName,p.searchAlias,p.alternateName,p.address,p.kind,p.stopCode?'stop '+p.stopCode+' спирка '+p.stopCode:'',...p.routeIds.map(id=>'line '+id+' линия '+id.replace('A','А'))].join(' ');
    let mapPlaces, rows, lines = [], title, count;
    if (tab==='routes' && route) {
      const itinerary = opts.stopIds.map((id,i)=>({place:stops.get(id),i})).filter(s=>s.place).map(s=>({...s,place:localPlace(s.place)}));
      const filtered = itinerary.filter(s=>matches(searchable(s.place),query));
      mapPlaces = [...new Map(filtered.map(s=>[s.place.id,s.place])).values()];
      rows=filtered.map(s=>routeStopRow(s.place,s.i)).join('');
      lines=[{shape:opts.shape, color:color(route), selected:true}];
      title=t('Line '+route.number+' stops','Спирки по линия '+route.number); count=filtered.length;
    } else if (tab==='routes') {
      const currentDirections=activeRoutes.flatMap(r=>r.directions.filter(d=>d.variant!=='council').map(d=>({route:r,direction:d})));
      const ids = new Set(currentDirections.flatMap(({direction})=>direction.stopIds));
      mapPlaces = transit.stops.filter(p=>ids.has(p.id)).map(localPlace);
      lines = currentDirections.map(({route:r,direction:d})=>({shape:d.shape,color:color(r),selected:activeRoutes.length===1}));
      rows=activeRoutes.map(routeRow).join(''); title=t('Bus routes','Автобусни линии'); count=activeRoutes.length;
    } else {
      const base = tab==='stations' ? stations : transit.stops;
      mapPlaces = base.map(localPlace).filter(p=>matches(searchable(p),query));
      const here = window.PocketGPS.current();
      if (here) mapPlaces.sort((a,b) => window.PocketWalk.distance(here,a)-window.PocketWalk.distance(here,b));
      else if(tab==='stops') mapPlaces.sort((a,b)=>Number(!!b.routeIds.length)-Number(!!a.routeIds.length)||a.name.localeCompare(b.name,i18n.locale()));
      rows=mapPlaces.map(resultRow).join(''); title=tab==='stations' ? t('Rail & coach stations','Жп гари и автогара') : t('Bus stop catalogue','Автобусни спирки'); count=mapPlaces.length;
    }
    $('transport-filters').querySelectorAll('[data-transit-tab]').forEach(b=>b.setAttribute('aria-pressed',String(tab===b.dataset.transitTab)));
    updateRouteBar(route);
    $('directory-title').textContent=title;
    $('result-count').textContent=count;
    $('announcement').textContent=count+' '+(count===1?t('result','резултат'):t('results','резултата'));
    const emptyTitle=tab==='routes'&&!chosen ? t('No matching routes','Няма съвпадащи линии') : t('No matching stops or stations','Няма съвпадащи спирки или гари');
    $('result-list').innerHTML=rows || `<div class="empty">${icon('search')}<h3>${emptyTitle}</h3><button class="action" data-action="clear-transit">${t('Clear search','Изчисти търсенето')}</button></div>`;
    const searchingRoutes = tab==='routes' && !chosen;
    const searchLabel = searchingRoutes ? t('Find a route or destination','Търси линия или крайна спирка') : t('Search stops and stations','Търси спирки и гари');
    const shortLabel = searchingRoutes ? t('Route or destination','Линия или спирка') : t('Stops & stations','Спирки и гари');
    $('query').placeholder=narrowScreen.matches ? shortLabel : searchLabel;
    $('query').setAttribute('aria-label',searchLabel);
    const validUntil = new Intl.DateTimeFormat(i18n.locale(),{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/Sofia'}).format(new Date(transit.validThrough+'T12:00:00Z'));
    $('transport-info').innerHTML = `<span>${t('Timetable through','Разписание до')} ${escape(validUntil)} · ${t('Sofia time','местно време')}</span><span>${sourceLink(transit.source,'LiveTransport.eu')} · ${sourceLink(transit.license,'CC BY 4.0')}</span>${sourceLink(transit.operatorMap,t('Operator updates','Актуална информация от превозвача'))}`;
    const grouped = `<span><b class="cluster-key">3</b>${t('Grouped stops','Група спирки')}</span>`;
    $('legend').innerHTML = tab==='routes' ? `<span><b class="route-key"></b>${route?t('Line','Линия')+' '+escape(route.number):t('Bus routes','Автобусни линии')}</span>${grouped}` : tab==='stations' ? `<span><b class="dot rail"></b>${t('Rail','Жп гара')}</span><span><b class="dot bus"></b>${t('Coach','Автогара')}</span>` : `<span><b class="dot bus"></b>${t('Bus stop','Автобусна спирка')}</span>${grouped}`;
    map.setLines(lines);map.setPlaces(mapPlaces);
    syncPolling();
    mappedIds=new Set(mapPlaces.map(p=>p.id));
    visibleCoords=lines.length ? lines.flatMap(l=>l.shape) : mapPlaces.map(p=>[p.lat,p.lng]);
  }
  function setTab(value) { tab=value;chosen=null;direction=0;selectedVehicle=null; }
  function setRoute(id,index = 0,vehicleId = null) {
    if (!routes.get(id)?.directions[index]) return;
    tab='routes'; chosen=id; direction=index; selectedVehicle=vehicleId;
    if (narrowScreen.matches) {
      requestAnimationFrame(() => {
        if (vehicleId) $('map-panel').scrollIntoView({block:'nearest'});
        else $('route-bar').scrollIntoView({block:'start'});
      });
    }
  }
  function drawBanner() {
    const canvas=$('transit-art'), rect=canvas.getBoundingClientRect();
    if(!rect.width || !rect.height) return;
    const dpr=Math.min(window.devicePixelRatio || 1,2), w=rect.width, h=rect.height;
    canvas.width=w*dpr;canvas.height=h*dpr;
    const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);ctx.lineJoin='round';ctx.lineCap='round';
    const projection=(lat,lng)=>[(lng-27.826)*w*14+w*.53, (43.567-lat)*w*19+h*.52];
    for(const route of routes.values()){
      const d=route.directions[0];
      if(!d?.shape?.length) continue;
      ctx.strokeStyle=color(route);ctx.lineWidth=2.3;ctx.beginPath();
      d.shape.forEach(([lat,lng],i)=>{const [x,y]=projection(lat,lng);if(!i)ctx.moveTo(x,y);else ctx.lineTo(x,y);});ctx.stroke();
      ctx.fillStyle='#f8eef9';
      for(const id of d.stopIds.filter((_,i)=>i%5===0)){
        const p=stops.get(id);if(!p)continue;
        const [x,y]=projection(p.lat,p.lng);ctx.beginPath();ctx.arc(x,y,2,0,Math.PI*2);ctx.fill();
      }
    }
  }
  $('route-bar').addEventListener('change',e => {
    if (e.target.id !== 'route-direction') return;
    const next = Number(e.target.value);
    if (next === direction || !routes.get(chosen)?.directions[next]) return;
    direction = next;
    selectedVehicle = null;
    onChange();
  });
  new ResizeObserver(drawBanner).observe($('transit-art'));
  return {render,stationDetails,setActive,syncStop,setTab,setRoute,contains:id=>mappedIds.has(id),fit:()=>{if(visibleCoords.length)map.fitPoints(visibleCoords);},drawBanner};
};
