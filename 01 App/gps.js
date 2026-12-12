(function initializeLocation() {
  'use strict';
  const {t} = window.PocketI18n;
  const $ = id => document.getElementById(id);
  let map, current = null, following = false, tracking = null;
  let failure = '';

  function message(code) {
    if (code === 'secure') return t('Location needs the secure hotspot page. Open it on this device to use GPS.',
      'Местоположението изисква защитената страница на хотспота. Отворете я на това устройство, за да използвате GPS.');
    if (code === 'outside') return t('You’re outside the Dobrich map. Choose a starting place in the city.',
      'Извън картата на Добрич сте. Изберете начално място в града.');
    if (code === 'denied') return t('Location access is off. Allow location on this device or choose a starting place.',
      'Достъпът до местоположението е изключен. Разрешете го на устройството или изберете начално място.');
    if (code === 'stopped') return t('Location stopped.', 'Проследяването е спряно.');
    return t('No location available. Check location settings or choose a starting place.',
      'Няма данни за местоположението ви. Проверете настройките или изберете начално място.');
  }

  function render() {
    const locateButton = $('gps-location');
    const label = !tracking ? t('My location','Моето местоположение')
      : !current ? t('Finding your location…','Определяне на местоположението…')
      : following ? t('Pause following','Пауза на следването') : t('Follow my location','Следвай местоположението ми');
    locateButton.title = label;
    locateButton.setAttribute('aria-label', label);
    locateButton.setAttribute('aria-pressed', String(following));
    locateButton.setAttribute('aria-busy', String(!!tracking && !current));
    $('gps-readout').hidden = !tracking;
    const accuracy = current && '±' + Math.round(current.accuracy) + t(' m',' м');
    $('gps-accuracy').textContent = accuracy || t('Locating…','Търсене…');
    const stopButton = $('gps-stop');
    stopButton.title = t('Stop location','Спри местоположението');
    stopButton.setAttribute('aria-label',stopButton.title);
    $('gps-stop-text').textContent = t('Stop','Спри');
    $('gps-error').hidden = !failure;
    $('gps-message').textContent = failure ? message(failure) : '';
    $('gps-dismiss').setAttribute('aria-label', t('Dismiss','Затвори'));
    $('gps-secure').textContent = t('Open secure map','Отвори защитената карта');
    $('gps-secure').hidden = failure !== 'secure';
  }

  function emit() {
    window.dispatchEvent(new CustomEvent('pocket-position', {detail:current}));
  }

  function stop(reason = 'stopped') {
    const previous = tracking;
    tracking = null;
    following = false;
    current = null;
    failure = reason === 'stopped' ? '' : reason;
    if (previous) {
      clearTimeout(previous.timer);
      previous.cancel?.();
      previous.reject(new Error(message(reason)));
    }
    if (map) { map.setLocation(null); render(); }
    if (previous) emit();
  }

  function follow(value) {
    following = !!tracking && !!value;
    if (current) map.setLocation(current, following);
    render();
  }

  function locate(options = {}) {
    if (tracking) {
      if (options.follow !== undefined) follow(options.follow);
      return current ? Promise.resolve(current) : tracking.first;
    }
    // The guest page is plain HTTP on a LAN IP. Leave the choice to switch
    // origins to the user. Never send coordinates or include them in a link.
    const origin = document.querySelector('meta[name="pocket-lan-account-origin"]')?.content;
    if (origin) {
      const url = new URL(origin);
      if (url.protocol === 'https:' && url.hostname === location.hostname) {
        url.hash = location.hash === '#transport' ? 'transport' : 'explore';
        $('gps-secure').href = url.href;
        stop('secure');
        return Promise.reject(new Error(message('secure')));
      }
    }
    const request = {};
    request.first = new Promise((resolve,reject) => Object.assign(request,{resolve,reject}));
    tracking = request;
    failure = '';
    following = !!options.follow;
    render();
    const receive = data => {
      if (tracking !== request) return;
      if (data.error) { stop(data.error); return; }
      const {lat,lng,accuracy} = data;
      if (![lat,lng,accuracy].every(Number.isFinite) || accuracy < 0) { stop('unavailable'); return; }
      const point = Object.freeze({lat,lng,accuracy});
      if (!map.setLocation(point,following)) { stop('outside'); return; }
      clearTimeout(request.timer);
      request.timer = null;
      current = point;
      request.resolve(point);
      render();
      emit();
    };
    request.timer = setTimeout(() => receive({error:'unavailable'}),45000);
    try {
      if (window.PocketWindowsLocation) {
        request.cancel = window.PocketWindowsLocation.watch(receive,window.PocketI18n.lang);
      } else if (window.isSecureContext && navigator.geolocation) {
        const provider = navigator.geolocation;
        const id = provider.watchPosition(({coords}) => receive({
          lat:coords.latitude,lng:coords.longitude,accuracy:coords.accuracy
        }), error => {
          if (tracking !== request) return;
          if (error.code === 1) receive({error:'denied'});
          else if (!current) receive({error:'unavailable'});
          // A GPS handoff may report a temporary failure immediately before
          // the next fix. Allow recovery without restarting the watch.
          else request.timer ??= setTimeout(() => receive({error:'unavailable'}),30000);
        },
        {enableHighAccuracy:true,maximumAge:0,timeout:20000});
        request.cancel = () => provider.clearWatch(id);
        if (tracking !== request) request.cancel();
      } else receive({error:'unavailable'});
    } catch { receive({error:'unavailable'}); }
    return request.first;
  }

  function init(instance) {
    if (map) return;
    map = instance;
    const controls = document.createElement('div');
    controls.id = 'gps-tools';
    const close = window.AtlasIcon('close');
    controls.innerHTML = `<button id="gps-location" type="button" aria-controls="map">
      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
        stroke-linejoin="round" aria-hidden="true"><path d="M3 11 21 3l-8 18-2.2-7.8z"/></svg></button>
      <div id="gps-readout" hidden><span id="gps-accuracy"></span>
        <button id="gps-stop" type="button">${close}<span id="gps-stop-text"></span></button></div>
      <div id="gps-error" hidden><span id="gps-message" role="status"></span>
        <a id="gps-secure" hidden></a><button type="button" id="gps-dismiss">${close}</button></div>`;
    $('map-fullscreen').after(controls);
    $('gps-location').onclick = () => {
      if (current) follow(!following);
      else if (!tracking) locate({follow:true}).catch(() => { /* localized message on map */ });
    };
    $('gps-stop').onclick = () => { stop(); $('gps-location').focus({preventScroll:true}); };
    $('gps-dismiss').onclick = () => { failure = ''; render(); $('gps-location').focus({preventScroll:true}); };
    $('map').addEventListener('map-pan', () => follow(false));
    window.addEventListener('pocket-preferences',render);
    for (const name of ['pagehide','pocket-account-changed']) window.addEventListener(name,() => stop());
    render();
  }
  window.PocketGPS = {init,locate,stop:() => stop(),current:() => current,follow,following:() => following};
})();
