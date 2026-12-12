(function travelPlanner() {
  'use strict';
  const i18n = window.PocketI18n;
  const {t} = i18n;
  const icon = window.AtlasIcon, gps = window.PocketGPS, transit = window.PocketTransit;
  const {minutes,clock,compute} = window.PocketDayTrips;
  const $ = id => document.getElementById(id);
  const esc = text => String(text ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const today = window.PocketPlanStore.today;
  const localClock = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Sofia',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
  const now = () => localClock.format(new Date());
  const meters = n => n < 1000 ? Math.round(n)+t(' m',' м') :
    (n/1000).toLocaleString(i18n.locale(),{maximumFractionDigits:1})+t(' km',' км');
  const mins = n => Math.round(n)+t(' min',' мин');
  const dayLabel = date => new Intl.DateTimeFormat(i18n.locale(),{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}).format(new Date(date+'T12:00Z'));
  const here = () => t('My location','Моето местоположение');
  const select = (value,options) => options.map(([key,label]) =>
    `<option value="${key}"${key===value?' selected':''}>${esc(label)}</option>`).join('');
  const modeNames = () => [
    ['fastest',t('Fastest','Най-бърз маршрут')], ['bus',t('Prefer buses','С предпочитание за автобус')],
    ['least-walk',t('Least walking','Най-малко ходене')], ['fewest-transfers',t('Fewest transfers','Най-малко прекачвания')],
    ['walk',t('Walking only','Само пеша')]
  ];
  const dialog = document.createElement('dialog');
  dialog.id = 'journey-dialog';
  dialog.setAttribute('aria-labelledby','journey-title');
  document.body.append(dialog);
  const originPicker = window.PocketPlacePicker.create(dialog,'origin',invalidate);
  const destPicker = window.PocketPlacePicker.create(dialog,'destination',invalidate);
  const pinPicker = window.PocketPinPicker;
  const board = document.createElement('section');
  board.id = 'journey-guide';
  board.hidden = true;
  const stopMap = new Map(transit.stops.map(stop => [stop.id,stop]));
  const platform = id => {
    const stop = stopMap.get(id);
    return stop ? transit.localizePlace(stop,i18n.lang).name + ' · №' + stop.stopCode : '';
  };
  const transitLine = step => transit.localizeRoute(transit.routes.find(r=>r.id===step.routeId),i18n.lang);
  const timed = step => step.live ? t('Live','На живо') : step.approximate ? t('Estimated','Прогноза') : t('Scheduled','По разписание');
  const walking = step => step.type==='walk';
  const color = step => walking(step) ? '#137d70' : '#7751c0';
  const walkText = (step,leg,i) => {
    const next = leg.steps[i+1];
    return t('Walk to ','Пеша до ') + (next?.fromId ? platform(next.fromId) : leg.to.name);
  };
  const busText = step => {
    const line=transitLine(step);
    return t('Bus ','Автобус ') + line.number + ' → ' + line.directions[step.direction].name;
  };
  const validPoint = p => Number.isFinite(p?.lat) && Number.isFinite(p?.lng);
  let host, context, places, planned, revision=0, trip, guide, ticker, resultTimer;
  let pin, selectedSource;

  function init(options) {
    host=options;
    $('map-panel').append(board);
  }
  function message(text, error=false) {
    const node=$('journey-message');
    if (!node) return;
    node.classList.toggle('trip-warning',error);
    node.textContent=text;
  }
  function secureHelp() {
    const help=$('journey-secure');
    if (help && !$('gps-secure').hidden) {
      help.href=$('gps-secure').href;
      help.hidden=false;
    }
  }
  function locationError(error) {
    const notice = document.createElement('dialog');
    notice.className='trip-location-error';
    notice.innerHTML=`<form method="dialog" class="dialog-body"><h2>${here()}</h2><p>${esc(error.message)}</p>
      ${!$('gps-secure').hidden ? `<a href="${esc($('gps-secure').href)}" class="action primary">${esc($('gps-secure').textContent)}</a>` : ''}
      <button class="action">${t('Close','Затвори')}</button></form>`;
    document.body.append(notice);
    notice.addEventListener('close',()=>notice.remove(),{once:true});
    notice.showModal();
  }
  function invalidate() {
    revision++;
    clearInterval(resultTimer);
    trip=null;
    $('journey-result').replaceChildren();
    $('journey-submit').disabled=false;
    $('journey-secure').hidden=true;
    message('');
  }
  function pinLabel(point) {
    let nearest, limit=200;
    for (const place of places.values()) {
      if (place.start) continue;
      const distance=window.PocketWalk.distance(point,place);
      if (distance<limit) { limit=distance; nearest=place; }
    }
    return nearest ? t('Pin near ','Маркер до ')+nearest.name : t('Dropped pin','Точка на картата');
  }
  function pickOrigin() {
    const previous=selectedSource;
    pinPicker.open({point:pin,describe:pinLabel,onDone(point) {
      if (!dialog.open) return;
      if (point) {
        pin=point;
        invalidate();
      } else {
        dialog.querySelector('[name=trip-start][value="'+previous+'"]').checked=true;
      }
      syncOrigin();
      const focus=selectedSource==='pin' ? $('trip-edit-pin') : dialog.querySelector('[name=trip-start]:checked');
      focus.focus({preventScroll:true});
    }});
  }
  function syncOrigin() {
    const source=dialog.querySelector('[name=trip-start]:checked').value;
    selectedSource=source;
    $('trip-pin-field').hidden=source!=='pin';
    if (source==='pin' && pin) {
      $('trip-pin-label').textContent=pinLabel(pin);
      $('trip-pin-coords').textContent=pinPicker.coords(pin);
    }
    $('origin-field').hidden = source!=='place';
    $('journey-here').hidden = source!=='gps';
    $('trip-gps-stop').hidden=!gps.current() && $('gps-location').getAttribute('aria-busy')!=='true';
    $('journey-location-note').textContent = gps.current()
      ? t('Location active','Местоположението е включено')+' · ±'+meters(gps.current().accuracy)
      : t('Your position stays on this device.','Местоположението ви остава на това устройство.');
    const stay=$('trip-stay-field');
    if (stay) stay.hidden=planned.length - Number(source==='first') < 2 && source!=='first';
  }
  function open(input={}) {
    if (guide) host.exit();
    context=input;
    revision++;
    trip=null;
    const date=input.date || today();
    const directory=host.directory().map(p=>p.group ? p : {...p,groupId:'stops',group:t('Bus stops','Автобусни спирки')});
    for (const p of directory) {
      const stop=stopMap.get(p.id);
      if (stop) {
        p.name=platform(stop.id);
        p.detail=stop.routeIds.length?t('Lines ','Линии ')+stop.routeIds.join(', '):'';
        p.aliases=[...(p.aliases || []),String(stop.stopCode),p.detail];
      }
    }
    places=new Map(directory.map(p=>[p.id,p]));
    planned=(input.visits || []).map(v=>{
      const point=places.get(v.placeId) || v;
      return {id:v.placeId,lat:point.lat,lng:point.lng,name:point.name || v.name,time:v.time};
    });
    const multiple=planned.length>1;
    const prefs=input.settings || {};
    const guest=!!document.querySelector('meta[name="pocket-lan-account-origin"]');
    pin=prefs.start==='pin' && validPoint(prefs.pin) ? prefs.pin : null;
    const start=pin ? 'pin' : prefs.start==='gps' ? 'gps' : prefs.start==='first' && multiple ? 'first' :
      prefs.start && places.has(prefs.start) ? 'place' : multiple ? 'first' : guest ? 'place' : 'gps';
    const choices=[['gps','crosshair',t('My location','Моята позиция')],['place','list',t('Choose place','Избери място')],
      ['pin','pin',t('Drop a pin','Постави маркер')]];
    if (multiple) choices.push(['first','route',t('First visit','Първо място')]);
    const startTime = prefs.time || (date===today() ? now() : '09:00');
    dialog.innerHTML=`<div class="trip-shell">
      <header class="planner-header"><span class="planner-mark">${icon('directions')}</span>
        <h2 tabindex="-1" id="journey-title">${input.owner ? t('Plan your travel','Планирай пътуването') : t('Plan a route','Планирай маршрут')}</h2>
        <button type="button" class="dialog-close" data-trip="close" aria-label="${t('Close','Затвори')}">${icon('close')}</button></header>
      ${input.owner?`<p class="trip-subtitle">${esc(dayLabel(date))} · ${esc(input.owner)}
        <button type="button" class="text-btn" data-trip="forget" ${input.settings?'':'hidden'}>${t('Remove travel settings','Изтрий предпочитанията за пътуване')}</button></p>`:''}
      <form id="journey-form">
        <fieldset class="trip-start"><legend>${t('Start from','Начална точка')}</legend>
          <div>${choices.map(([id,glyph,label])=>`<label><input class="sr-only" type="radio" name="trip-start" value="${id}"${id===start?' checked':''}>
            <span>${icon(glyph)}${label}</span></label>`).join('')}</div>
        </fieldset>
        <div id="origin-field">${originPicker.render(directory,{placeId:start==='place'?prefs.start:''},t('Starting place','От'))}</div>
        <div id="trip-pin-field" hidden>
          <div class="route-pin-summary"><strong id="trip-pin-label"></strong><small id="trip-pin-coords"></small></div>
          <button type="button" class="action" data-trip="edit-pin" id="trip-edit-pin" aria-haspopup="dialog">${icon('map')}${t('Move pin','Премести')}</button>
        </div>
        <div id="journey-here"><span id="journey-location-note"></span></div>
        <button class="text-btn" type="button" id="trip-gps-stop" data-trip="stop" hidden>${t('Stop location','Спри местоположението')}</button>
        ${planned.length ? `<ol class="trip-visits">${planned.map(p=>`<li><strong>${esc(p.name)}</strong><time>${esc(p.time)}</time></li>`).join('')}</ol>`
        : destPicker.render(directory,{placeId:input.destination},t('Destination','Крайна точка'))}
        <div class="trip-fields">
        ${!input.owner?`<label>${t('Date','Дата')}<input required type="date" id="trip-date" value="${date}" min="0001-01-01" max="9999-12-31"></label>`:''}
        <label>${t('Timing','Пътуване')}<select id="trip-when">${select(prefs.when || 'depart',[['depart',t('Leave at','Тръгване в')],['arrive',t('Arrive by','Пристигане до')]])}</select></label>
        <label>${t('Time','Час')}<input type="time" required id="trip-time" value="${startTime}"></label>
        ${multiple?`<label id="trip-stay-field">${t('Stay (min)','Престой (мин)')}<input required type="number" min="0" max="720" step="1" id="trip-stay" value="${prefs.stay??30}"></label>`:''}
        </div>
        <div class="trip-mode"><label>${t('Preference','Предпочитание')}<select id="trip-mode">${select(prefs.mode || 'fastest',modeNames())}</select></label>
        <button class="action" type="button" data-trip="now" ${input.date && input.date!==today()?'hidden':''}>${icon('clock')}${t('Leave now','Тръгни сега')}</button></div>
        ${multiple ? `<label class="trip-opt"><input id="trip-optimize" type="checkbox"${prefs.optimize?' checked':''}>${t('Shorten the route by reordering flexible visits','Съкрати маршрута с пренареждане на местата без час')}</label>` : ''}
        <button id="journey-submit" class="action primary" type="submit">${icon('route')}${t('Find route','Намери маршрут')}</button>
      </form>
      <p id="journey-message" role="status"></p>
      <a id="journey-secure" class="action primary" hidden>${t('Open secure map','Отвори защитената карта')}</a>
      <section id="journey-result" tabindex="-1"></section></div>`;
    syncOrigin();
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop=0;
    $('journey-title').focus({preventScroll:true});
    if (input.settings && start!=='gps' && (start==='first' || start==='pin' || places.has(prefs.start))) calculate();
  }

  async function calculate() {
    invalidate();
    const ticket=revision;
    const active=()=>ticket===revision && dialog.open;
    const source=dialog.querySelector('[name=trip-start]:checked').value;
    const origin=source==='place'?originPicker.snapshot().placeId:source;
    const date=context.date || $('trip-date').value;
    const settings={start:origin,mode:$('trip-mode').value,when:$('trip-when').value,time:$('trip-time').value,
      stay:Number($('trip-stay')?.value || 0), optimize:!!$('trip-optimize')?.checked};
    const stops = planned.length ? planned.slice() : [places.get(destPicker.snapshot().placeId)];
    let start = source==='first' ? stops.shift() : places.get(origin);
    if (source==='pin') {
      if (!pin) return pickOrigin();
      settings.pin={lat:pin.lat,lng:pin.lng};
      start={...settings.pin,name:pinLabel(pin)};
    }
    if (!stops.length || !stops.every(validPoint)) return message(t('Choose a destination.','Изберете крайна точка.'),true);
    if (source!=='gps' && !validPoint(start)) return message(t('Choose a starting place.','Изберете начална точка.'),true);
    $('journey-submit').disabled=true;
    try {
      if (source==='gps') {
        message(t('Finding your location…','Определяне на местоположението…'));
        const task=gps.locate();
        syncOrigin();
        const point=await task;
        if(!active()) return;
        start={...point,name:here()};
      }
      if (stops.length===1 && window.PocketWalk.distance(start,stops[0])<2) {
        return message(t('You’re already at this destination.','Вече сте на това място.'),true);
      }
      const legs=await compute({start,stops,settings,date,active,progress:(index,total)=>
        message(t('Planning route','Изчисляване на маршрут')+' · '+index+' / '+total)});
      if (!active()) return;
      trip={date,legs,settings,checked:Date.now()};
      message('');
      result();
      $('journey-result').focus({preventScroll:true});
      $('journey-result').scrollIntoView({block:'start'});
    } catch (error) {
      if(!active()) return;
      message(!start ? error.message : error.message==='day-boundary'
        ? t('This trip crosses midnight. Choose another time or split it into two days.','Маршрутът пресича полунощ. Изберете друг час или разделете пътуването на два дни.')
        : t('Couldn’t calculate this route. Check the stops and try again.','Неуспешно изчисляване на маршрута. Проверете спирките и опитайте отново.'),true);
      secureHelp();
    } finally { if(active()) { $('journey-submit').disabled=false; syncOrigin(); } }
  }


  const getOff = step => t('Get off at ','Слезте на ') + platform(step.toId);
  function warning(leg) {
    const alerts = [];
    if (leg.warning==='outside-schedule') alerts.push(t('No timetable for this date. Walking route shown.','Няма разписание за тази дата. Показан е пешеходен маршрут.'));
    if (leg.warning==='no-service') alerts.push(t('No matching bus found. Walking route shown.','Не е намерен подходящ автобус. Показан е пешеходен маршрут.'));
    if (leg.late) alerts.push(t('Late by ','Закъснение с ')+mins(leg.arrive-minutes(leg.to.time)));
    if (leg.conflict) alerts.push(t('You need to leave before the planned visit ends.','Трябва да тръгнете преди края на планирания престой.'));
    return alerts.map(msg=>`<p class="trip-warning">${esc(msg)}</p>`).join('');
  }
  function statusTime(step) {
    if (step.cancelled) return t('Cancelled','Отменен');
    let text=timed(step);
    const diff=step.depart-minutes(now());
    if (trip.date===today() && diff<0) return text+' · '+t('Departure time passed','Часът на тръгване отмина');
    if (trip.date===today() && diff>=0 && diff<61) {
      text+=' · '+(diff ? t('in ','след ')+mins(diff) : t('now','сега'));
    }
    return text;
  }
  function instruction(step,leg,i) {
    if (walking(step)) {
      return `<strong>${esc(walkText(step,leg,i))}</strong>
        <span>${meters(step.meters)} · ${mins(step.arrive-step.depart)}${step.fallback ? t(' · Straight-line estimate only',' · Разстояние по права линия') :
          step.approximate?t(' · Approximate path',' · Приблизителен път'):''}</span>`;
    }
    return `<strong>${esc(busText(step))}</strong>
      <span>${t('Board at ','Качете се на ')}${esc(platform(step.fromId))}</span>
      <b class="trip-estimate"></b>
      <details><summary>${step.stopCount} ${step.stopCount===1?t('stop','спирка'):t('stops','спирки')} · ${mins(step.arrive-step.depart)}</summary>
      <ol>${step.viaIds.map(id=>`<li>${esc(platform(id))}</li>`).join('')}</ol></details>
      <strong>${clock(step.arrive)} · ${esc(getOff(step))}</strong>`;
  }
  function legCard(leg,index) {
    const steps=leg.steps.map((step,i)=>{
      const wait=step.depart-(i?leg.steps[i-1].arrive:leg.depart);
      return `${wait>0?`<li class="trip-wait">${icon('clock')}${t('Wait ','Изчакване ')}${mins(wait)}</li>`:''}
      <li><time>${clock(step.depart)}</time><i class="trip-glyph ${step.type}">${icon(step.type)}</i>
        <div>${instruction(step,leg,i)}</div></li>`;
    }).join('');
    return `<article class="trip-leg">
      <header><h3>${index+1}. ${esc(leg.from.name)} → ${esc(leg.to.name)}</h3>
      ${trip.legs.length>1 ? `<button type="button" class="action" data-trip="show" data-leg="${index}">${icon('map')}${t('Map','Карта')}</button>`:''}</header>
      ${warning(leg)}
      <ol class="trip-steps">${steps}<li><time>${clock(leg.arrive)}</time><i class="trip-glyph">${icon('pin')}</i>
        <div><strong>${esc(leg.to.name)}</strong>${leg.to.time?`<span>${t('Visit at ','Посещение в ')}${esc(leg.to.time)}</span>`:''}</div></li></ol>
      </article>`;
  }
  function result() {
    const {legs,date}=trip;
    const start=legs[0].depart, end=legs.at(-1).arrive;
    const steps=legs.flatMap(leg=>leg.steps);
    const walked=steps.filter(walking).reduce((sum,step)=>sum+step.meters,0);
    const transfers=legs.reduce((n,leg)=>n+Math.max(0,leg.steps.filter(s=>!walking(s)).length-1),0);
    $('journey-result').innerHTML=`
      <div class="trip-overview"><div><small>${esc(dayLabel(date))} · ${t('Dobrich time','Час в Добрич')}</small>
      <h3>${clock(start)} → ${clock(end)}</h3></div><strong>${mins(end-start)}</strong>
      <button type="button" data-trip="close" aria-label="${t('Close','Затвори')}">${icon('close')}</button>
      <div>${icon('walk')}${meters(walked)}${steps.some(s=>!walking(s)) ? ` ${icon('bus')}${t('Transfers','Прекачвания')} · ${transfers}`:''}</div></div>
      <div class="trip-actions"><button type="button" class="action primary" data-trip="show">${icon('map')}${t('Show route','Виж маршрута')}</button>
      ${context.owner && !trip.rerouted?`<button type="button" class="action" data-trip="save">${icon('calendar')}${t('Save to day','Запази за деня')}</button>`:''}</div>
      <p class="trip-save-state" role="status"></p>
      ${context.owner && !trip.rerouted?`<small>${trip.settings.start==='pin'
        ? t('Save to day stores this pin and travel preferences in your private plan.','„Запази за деня“ съхранява маркера и предпочитанията в личния ви план.')
        : t('Your account saves travel preferences. Routes are recalculated when opened. GPS coordinates stay on this device.',
        'В профила се запазват предпочитанията за пътуване. Маршрутът се преизчислява при отваряне. GPS координатите остават на това устройство.')}</small>`:''}
      ${trip.rerouted?'<small>'+t('Updated from your location. Find route again to use the original settings.','Обновено от местоположението ви. Натиснете „Намери маршрут“ за първоначалните настройки.')+'</small>':''}
      ${legs.map(legCard).join('')}
      ${walked?`<small>${t('Walking paths are approximate. Check crossings and access along the way.','Пешеходните маршрути са приблизителни. Проверявайте къде може да се премине и пресече.')}</small>`:''}
      ${steps.some(s=>!walking(s))?`<small>${t('LiveTransport.eu · Up to one transfer between visits. Check departures again before leaving.','LiveTransport.eu · До едно прекачване между посещенията. Проверете часовете отново преди тръгване.')}</small>`:''}`;
    const buses=steps.filter(s=>!walking(s));
    function countdowns() {
      dialog.querySelectorAll('.trip-estimate').forEach((el,index)=>{
        const step=buses[index];
        const stale=step.live && Date.now()-trip.checked>60000;
        el.textContent=stale?t('Earlier estimate · Find route again to refresh','Предишна прогноза · Натиснете „Намери маршрут“ за обновяване'):statusTime(step);
        el.classList.toggle('is-live',step.live && !stale);
      });
    }
    clearInterval(resultTimer);
    countdowns();
    if (buses.length && date===today()) resultTimer=setInterval(countdowns,10000);
  }
  async function save(button) {
    const ticket=revision;
    const current=context;
    const removing=button.dataset.trip==='forget';
    const settings=removing?null:trip.settings;
    const state=removing?$('journey-message'):dialog.querySelector('.trip-save-state');
    const forget=dialog.querySelector('[data-trip=forget]');
    const saveButton=dialog.querySelector('[data-trip=save]');
    if (current.saving) return;
    current.saving=true;
    if (saveButton) saveButton.disabled=true;
    forget.disabled=true;
    try {
      const response=await window.PocketAccountPlans.change(current.owner,
        {action:'travel',date:current.date,order:current.order,settings});
      current.onSaved(response);
      current.settings=settings;
      forget.hidden=removing;
      if (ticket!==revision) return;
      if (removing) { dialog.close(); return; }
      button.textContent=t('Saved','Запазено');
      state.textContent=t('Travel preferences saved for ','Предпочитанията са запазени за ')+dayLabel(current.date);
    } catch (error) {
      if (ticket!==revision) return;
      if (saveButton) saveButton.disabled=false;
      state.classList.add('trip-warning');
      state.textContent=error.status===409?t('Your visits changed. Reopen this day.','Посещенията са променени. Отворете деня отново.')
        :t('Couldn’t save. Check your account and try again.','Неуспешен запис. Проверете профила си и опитайте отново.');
    } finally { current.saving=false; forget.disabled=false; }
  }


  const flatten = legs => legs.flatMap((leg,legIndex)=>leg.steps.map((step,i)=>({leg,legIndex,step,i})));
  function fit() {
    if (!guide) return;
    host.map.fitPoints(guide.items.flatMap(({step})=>step.shape));
  }
  function draw() {
    const {items}=guide;
    host.map.setJourney(items.map(({step})=>({shape:step.shape,color:color(step),walk:walking(step)})));
    fit();
  }
  function show(index) {
    clearInterval(resultTimer);
    const items=flatten(index===undefined?trip.legs:[trip.legs[index]]);
    guide={items,index:0,nav:false};
    dialog.close();
    for (const id of ['dialog','day-planner']) if ($(id).open) $(id).close();
    host.expand();
    $('map-panel').classList.add('journey-active');
    board.hidden=false;
    board.innerHTML=`<div class="guide-head"><div class="guide-text" role="status"></div>
      <button data-guide="end" aria-label="${t('End route','Край на маршрута')}">${icon('close')}</button></div>
      <div class="guide-controls">
        <button data-guide="details">${icon('list')}${t('Steps','Стъпки')}</button>
        <button data-guide="start" ${trip.date!==today()?'hidden':''}></button>
        <button data-guide="back" aria-label="${t('Previous step','Предишна стъпка')}">${icon('arrow-right')}</button>
        <button data-guide="next"></button>
      </div>`;
    board.querySelector('[data-guide=end]').focus({preventScroll:true});
    draw();
    update();
    ticker=setInterval(update,10000);
  }
  function endMap() {
    if (!guide) return;
    const returning=guide.returning;
    const following=guide.nav;
    guide=null;
    clearInterval(ticker);
    board.hidden=true;
    board.replaceChildren();
    $('map-panel').classList.remove('journey-active');
    host.map.setJourney([]);
    if (following) gps.follow(false);
    if (!returning) clear();
    host.refresh();
  }
  function clear() {
    revision++;
    pinPicker.clear();
    pin=selectedSource=null;
    clearInterval(resultTimer);
    trip=null;
    context=planned=places=null;
    dialog.replaceChildren();
  }
  function closeAll() {
    if (guide) host.exit();
    if (dialog.open) dialog.close();
    clear();
  }
  function advance(delta) {
    if (!guide) return;
    const next=guide.index+delta;
    if (next>=guide.items.length) { host.exit(); return; }
    if (next<0) return;
    guide.index=next;
    guide.atBoarding=false;
    guide.note='';
    guide.observation=null;
    if (!gps.following()) host.map.fitPoints(guide.items[next].step.shape);
    update();
  }

  async function reroute(auto=false) {
    const active=guide;
    if (!active || active.pending) return;
    active.pending=true;
    active.note=t('Updating from your location…','Обновяване от местоположението ви…');
    update();
    try {
      const current=await gps.locate({follow:true});
      if (guide!==active) return;
      const stops=active.items.slice(active.index).filter(({leg,i})=>leg.steps.length===i+1).map(({leg})=>leg.to);
      const settings={...trip.settings,start:'gps',when:'depart',time:now(),optimize:false};
      const legs=await compute({start:{...current,name:here()},stops,date:today(),settings,
        active:()=>guide===active && !!gps.current()});
      if (guide!==active) return;
      active.items=flatten(legs);
      active.index=0;
      active.atBoarding=false;
      active.nav=true;
      active.note=auto?t('Missed connection. Route updated.','Изпусната връзка. Маршрутът е обновен.'):'';
      active.observation=null;
      active.lastRoute=Date.now();
      trip.legs=legs;
      trip.checked=Date.now();
      trip.rerouted=true;
      draw();
      gps.follow(true);
    } catch (error) {
      active.note=!gps.current()?error.message:t('Unable to reroute. Check your travel time.','Неуспешно преизчисляване. Проверете часа за пътуване.');
    } finally {
      if (guide===active) {
        active.pending=false;
        update();
      }
    }
  }
  function checkBoard(active,bus) {
    if (trip.date!==today() || !bus || Math.abs(bus.depart-minutes(now()))>60) return;
    const observed=active.observation;
    if (observed?.bus===bus && Date.now()-observed.checked<30000) return;
    const record=active.observation={bus,checked:Date.now(),value:observed?.bus===bus?observed.value:undefined};
    window.PocketRouter.departure(bus,trip.date).then(value=>{
      if (guide!==active || active.observation!==record) return;
      record.value=value;
      update();
    });
  }
  function update() {
    if (!guide) return;
    const {items,index,nav,pending}=guide;
    const {step,leg,i}=items[index], point=gps.current();
    const walk=walking(step);
    const next=leg.steps[i+1];
    const bus=walk?next:step;
    const current=minutes(now());
    if (!pending) checkBoard(guide,bus);
    const report=guide.observation?.bus===bus?guide.observation?.value:undefined;
    const departedAt=report ?? bus?.depart;
    const boarding=bus && {...bus,depart:departedAt,cancelled:report===null,live:Number.isFinite(report) || (bus.live && !guide.observation)};
    const active=nav && point && point.accuracy<=100 && trip.date===today();
    const near=(id,meters)=>active && window.PocketWalk.distance(point,stopMap.get(id))<=meters;
    const approach=walk && next && near(next.fromId,50);
    let title=walk?walkText(step,leg,i):busText(step);
    let info=walk?meters(step.meters)+' · '+mins(step.arrive-step.depart)
      : t('Board at ','Качете се на ')+platform(step.fromId);
    let notice=walk?(next?busText(next)+' · '+clock(departedAt)+' · '+statusTime(boarding):clock(step.arrive)+' · '+leg.to.name)
      :clock(step.arrive+departedAt-step.depart)+' · '+getOff(step);
    let alert=false;
    if (walk && step.fallback) info=t('Straight-line estimate','Разстояние по права линия')+' · '+meters(step.meters);
    if (walk && active) {
      const target=next?stopMap.get(next.fromId):leg.to;
      const distance=window.PocketWalk.distance(point,target);
      if (approach) {
        guide.atBoarding=true;
        title=t('At the stop · ','На спирката · ')+platform(next.fromId);
        info=t('Ready to board','Готови за качване');
      } else if (distance<35 && !next) info=t('Near your destination','Близо до крайната точка');
      else info+=t(' · Direct distance ',' · По права линия ')+meters(distance);
      if (!pending && next && Date.now()-guide.lastRoute>60000 &&
          (report===null || (!guide.atBoarding && current>departedAt+1 && distance>150 && current<next.arrive))) {
        guide.lastRoute=Date.now();
        reroute(true);
        return;
      }
    }
    if (!walk) {
      const before=step.viaIds.at(-2);
      if (trip.date===today() && current>=departedAt-1 && (near(step.toId,100) || (before && near(before,85)))) {
        alert=true;
        info=near(step.toId,100) ? t('Your stop is nearby','Вашата спирка е наблизо') : t('Get ready to exit at the next stop','Пригответе се да слезете на следващата спирка');
      } else if (trip.date===today() && current>departedAt && current<=step.arrive+departedAt-step.depart) {
        info=t('Stops','Спирки')+' · '+step.stopCount+' · '+timed(boarding);
      } else info=clock(departedAt)+' · '+statusTime(boarding)+' · '+info;
    }
    if (report===null) { notice=t('Cancelled · Choose another route','Отменен · Изберете друг маршрут'); alert=true; }
    if (guide.note) notice=guide.note;
    const box=board.querySelector('.guide-text');
    const html=`<span>${index+1} / ${items.length} · ${esc(info)}</span>
      <strong>${esc(title)}</strong><span>${esc(notice)}</span>`;
    if (box.innerHTML!==html) box.innerHTML=html;
    box.classList.toggle('guide-alert',alert);
    const button=key=>board.querySelector('[data-guide="'+key+'"]');
    button('start').textContent=pending?'…':nav?t('Reroute','Преизчисли'):t('Start GPS','Старт GPS');
    button('start').disabled=pending;
    button('back').disabled=pending || !index;
    button('next').disabled=pending;
    button('next').innerHTML=index===items.length-1?t('Finish','Край'):t('Next','Напред')+icon('arrow-right');
  }


  board.addEventListener('click',event=>{
    const action=event.target.closest('button')?.dataset.guide;
    if (!guide) return;
    if (action==='end') host.exit();
    if (action==='start') reroute();
    if (action==='back') advance(-1);
    if (action==='next') advance(1);
    if (action==='details') {
      guide.returning=true;
      host.exit();
      result();
      syncOrigin();
      dialog.showModal();
      $('journey-result').focus({preventScroll:true});
      $('journey-result').scrollIntoView({block:'start'});
    }
  });
  dialog.addEventListener('submit',event=>{event.preventDefault(); calculate();});
  dialog.addEventListener('input',({target})=>{
    if (target.name==='trip-start' && target.value==='pin') return pickOrigin();
    if (target.name==='trip-start' || target.id.startsWith('trip-')) {
      invalidate();
      syncOrigin();
    }
  });
  dialog.addEventListener('click',event=>{
    const button=event.target.closest('button[data-trip]');
    if (!button) { if (event.target===dialog) dialog.close(); return; }
    const action=button.dataset.trip;
    if (action==='close') dialog.close();
    if (action==='edit-pin') pickOrigin();
    if (action==='show' && trip) show(button.hasAttribute('data-leg')?Number(button.dataset.leg):undefined);
    if (action==='save' && trip) save(button);
    if (action==='forget' && context?.settings) save(button);
    if (action==='stop') { gps.stop(); invalidate(); syncOrigin(); }
    if (action==='now') {
      $('trip-when').value='depart';
      $('trip-time').value=now();
      if ($('trip-date')) $('trip-date').value=today();
      invalidate();
      dialog.querySelector('form').requestSubmit();
    }
  });
  dialog.addEventListener('close',()=>{if (!guide && !dialog.open) clear();});
  window.addEventListener('pocket-position',({detail})=>{
    if (dialog.open) syncOrigin();
    if (!guide) return;
    if (!detail) guide.nav=false;
    update();
  });
  for (const event of ['pagehide','pocket-account-changed']) window.addEventListener(event,closeAll);
  for (const event of ['pocket-session-missing','pocket-plans-changed']) {
    window.addEventListener(event,()=>{if (context?.owner) closeAll();});
  }
  window.addEventListener('pocket-preferences',({detail})=>{
    if (detail?.languageChanged && (dialog.open || guide)) closeAll();
  });
  window.PocketTrips={init,open,meters,locationError,active:()=>!!guide,fit,endMap};
})();
