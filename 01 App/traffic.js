// The provider renders its traffic data on its own map.
// PocketTraffic.open({ lat, lng, name, resolveName }) also accepts a restricted googleMapsKey.
window.PocketTraffic = (() => {
  const city = { lat: 43.5695, lng: 27.8277, zoom: 14 };
  const lang = () => window.PocketI18n?.lang || (document.documentElement.lang === 'bg' ? 'bg' : 'en');
  const t = (en, bg) => lang() === 'bg' ? bg : en;
  let dialog;
  let focus = city;
  let mapsKey;
  let cancelGoogleLoad;
  let layer;
  let revision = 0;
  let provider = 'waze';

  function url(base, parameters) {
    const target = new URL(base);
    target.search = new URLSearchParams(parameters);
    return target.href;
  }

  function focusName() {
    return focus.resolveName?.(lang()) || focus.name || t('Dobrich, Bulgaria', 'Добрич, България');
  }

  function googleError() {
    status(t('Google Maps could not load. Open Google traffic below or switch to Waze.',
      'Картата на Google не се зареди. Отворете Google Карти от връзката по-долу или изберете Waze.'));
  }

  async function googleMapHost(container, request) {
    if (!mapsKey) return {host: container, library: await window.google.maps.importLibrary('maps')};
    // The SDK fixes its language at startup. Each frame has its own SDK and map controls.
    const frame = document.createElement('iframe');
    frame.title = t('Google Maps traffic near ', 'Трафик в Google Карти в района на ') + focusName();
    frame.allowFullscreen = true;
    container.append(frame);
    const doc = frame.contentDocument;
    const frameWindow = frame.contentWindow;
    doc.documentElement.lang = lang();
    doc.body.style.margin = '0';
    const host = doc.createElement('div');
    host.style.height = '100vh';
    doc.body.append(host);
    frameWindow.gm_authFailure = () => { if (request === revision) googleError(); };
    await new Promise((resolve, reject) => {
      const script = doc.createElement('script');
      const fail = () => { clearTimeout(timer); reject(new Error('Maps SDK unavailable')); };
      const timer = setTimeout(fail, 15000);
      cancelGoogleLoad = fail;
      frameWindow.pocketTrafficReady = () => { clearTimeout(timer); resolve(); };
      script.async = true;
      script.onerror = fail;
      script.src = url('https://maps.googleapis.com/maps/api/js', {
        key: mapsKey, callback: 'pocketTrafficReady', language: lang(), region: 'BG', loading: 'async', v: 'weekly'
      });
      doc.head.append(script);
    });
    return {host, library: await frameWindow.google.maps.importLibrary('maps')};
  }

  function resetMap() {
    ++revision;
    cancelGoogleLoad?.();
    cancelGoogleLoad = null;
    layer?.setMap(null);
    layer = null;
    dialog.querySelector('.traffic-map').replaceChildren();
  }

  function status(message) {
    dialog.querySelector('.traffic-status').textContent = message;
  }

  async function showMap(nextProvider) {
    resetMap();
    provider = nextProvider;
    const request = revision;
    const container = dialog.querySelector('.traffic-map');
    for (const button of dialog.querySelectorAll('[data-provider]')) {
      button.setAttribute('aria-pressed', String(button.dataset.provider === provider));
    }
    dialog.querySelector('.traffic-attribution').textContent = provider === 'waze'
      ? t('Traffic reports from Waze drivers.', 'Сигнали за трафика от шофьорите в Waze.')
      : t('Road speeds from Google Maps.', 'Данни за скоростта на движение от Google Карти.');
    status('');
    if (!navigator.onLine) {
      status(t('Connect to the internet to see current traffic.', 'Свържете се с интернет, за да видите трафика в момента.'));
      return;
    }
    if (provider === 'waze') {
      const frame = document.createElement('iframe');
      frame.title = t('Waze live traffic near ', 'Трафик на живо в Waze в района на ') + focusName();
      frame.src = url(t('https://embed.waze.com/iframe', 'https://embed.waze.com/bg/iframe'),
        { zoom: focus.zoom, lat: focus.lat, lon: focus.lng });
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.addEventListener('error', () => {
        if (request === revision) status(t('The Waze map could not load. Use one of the map links below.',
          'Картата на Waze не се зареди. Отворете някоя от връзките по-долу.'));
      });
      container.append(frame);
      return;
    }
    status(t('Loading Google Maps…', 'Зареждане на Google Карти…'));
    try {
      const { host, library: { Map, TrafficLayer } } = await googleMapHost(container, request);
      if (request !== revision || !dialog.open) return;
      const map = new Map(host, {
        center: { lat: focus.lat, lng: focus.lng }, zoom: focus.zoom,
        colorScheme: window.PocketI18n?.theme === 'dark' ? 'DARK' : 'LIGHT',
        streetViewControl: false, mapTypeControl: false, fullscreenControl: true
      });
      layer = new TrafficLayer({ autoRefresh: true });
      layer.setMap(map);
      status('');
    } catch {
      if (request === revision) googleError();
    }
  }

  function buildDialog() {
    const panel = document.createElement('dialog');
    const icon = window.AtlasIcon || (() => '');
    panel.id = 'traffic-dialog';
    panel.setAttribute('aria-labelledby', 'traffic-title');
    panel.innerHTML = `
      <header class="traffic-head">
        <div><h2 id="traffic-title"></h2><p class="traffic-location">${icon('pin')}<span></span></p></div>
        <button type="button" class="traffic-close">${icon('close')}</button>
      </header>
      <div class="traffic-switch" role="group" hidden>
        <button type="button" data-provider="waze">Waze</button>
        <button type="button" data-provider="google"></button>
        <a class="traffic-google-provider" target="_blank" rel="noopener noreferrer"><span></span> ${icon('external')}</a>
      </div>
      <div class="traffic-canvas">
        <div class="traffic-map"></div>
        <p class="traffic-status" role="status"></p>
      </div>
      <footer class="traffic-footer">
        <p class="traffic-attribution"></p>
        <div class="traffic-links">
          <a class="traffic-waze" target="_blank" rel="noopener noreferrer"><span></span> ${icon('external')}</a>
          <a class="traffic-google" target="_blank" rel="noopener noreferrer"><span></span> ${icon('external')}</a>
        </div>
      </footer>`;
    panel.querySelector('.traffic-close').onclick = () => panel.close();
    panel.querySelector('.traffic-switch').onclick = event => {
      const button = event.target.closest('[data-provider]');
      if (button && button.dataset.provider !== provider) showMap(button.dataset.provider);
    };
    panel.addEventListener('close', () => { if (!panel.open) resetMap(); });
    panel.addEventListener('click', event => {
      if (event.target !== panel) return;
      const box = panel.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) panel.close();
    });
    panel.addEventListener('keydown', event => { if (event.key === '/') event.stopPropagation(); });
    const connectionChanged = () => { if (panel.open) showMap(provider); };
    window.addEventListener('online', connectionChanged);
    window.addEventListener('offline', connectionChanged);
    window.addEventListener('pocket-preferences', ({ detail }) => {
      if (!panel.open) return;
      if (detail.languageChanged) updateDialog();
      if (detail.languageChanged || (detail.themeChanged && provider === 'google')) showMap(provider);
    });
    document.body.append(panel);
    return panel;
  }

  function setLink(selector, label, href) {
    const link = dialog.querySelector(selector);
    link.querySelector('span').textContent = label;
    link.setAttribute('aria-label', label + t(' (opens in a new tab)', ' (отваря се в нов раздел)'));
    link.href = href;
  }

  function updateDialog() {
    const coordinates = focus.lat + ',' + focus.lng;
    dialog.querySelector('#traffic-title').textContent = t('Live traffic', 'Трафик на живо');
    dialog.querySelector('.traffic-location span').textContent = focusName();
    dialog.querySelector('.traffic-close').setAttribute('aria-label', t('Close traffic', 'Затвори картата на трафика'));
    dialog.querySelector('.traffic-switch').setAttribute('aria-label', t('Traffic map provider', 'Доставчик на данни за трафика'));
    const inlineGoogle = Boolean(mapsKey || window.google?.maps?.importLibrary);
    const google = t('Google Maps', 'Google Карти');
    dialog.querySelector('.traffic-switch').hidden = false;
    dialog.querySelector('[data-provider="google"]').textContent = google;
    dialog.querySelector('[data-provider="google"]').hidden = !inlineGoogle;
    dialog.querySelector('.traffic-google-provider').hidden = inlineGoogle;
    setLink('.traffic-waze', t('Open Waze', 'Отвори Waze'),
      url('https://www.waze.com/ul', { ll: coordinates, zoom: focus.zoom }));
    const googleUrl = url('https://www.google.com/maps/@', {
      api: 1, map_action: 'map', center: coordinates, zoom: focus.zoom, layer: 'traffic', hl: lang()
    });
    setLink('.traffic-google', t('Open Google traffic', 'Виж трафика в Google Карти'), googleUrl);
    setLink('.traffic-google-provider', google, googleUrl);
  }

  function open(options = {}) {
    if (!dialog) dialog = buildDialog();
    const inDobrich = Number.isFinite(options?.lat) && options.lat >= 43.492 && options.lat <= 43.616 &&
      Number.isFinite(options.lng) && options.lng >= 27.744 && options.lng <= 27.885;
    focus = inDobrich ? {
      lat: options.lat, lng: options.lng, name: options.name, resolveName: options.resolveName, zoom: 16
    } : city;
    mapsKey = options?.googleMapsKey || document.querySelector('meta[name="google-maps-browser-key"]')?.content;
    updateDialog();
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('.traffic-close').focus({ preventScroll: true });
    showMap('waze');
  }
  return { open };
})();
