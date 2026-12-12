window.PocketGoogleRatings = (function createGoogleRatings(){
  'use strict';
  let sdk;
  let catalog = new Map();
  const matches = new Map();
  const widgets = new Map();
  const browserKey = () => document.querySelector('meta[name="google-maps-browser-key"]')?.content.trim();

  function placesLibrary() {
    if (window.google?.maps?.importLibrary) return window.google.maps.importLibrary('places');
    if (!sdk) {
      sdk = new Promise((resolve,reject) => {
        const script = document.createElement('script');
        const timer = setTimeout(fail,15000);
        function fail() {
          clearTimeout(timer);
          script.remove();
          reject(new Error('Google Maps could not load'));
        }
        window.pocketRatingsMapsReady = () => {
          clearTimeout(timer);
          resolve(window.google.maps.importLibrary('places'));
        };
        script.onerror = fail;
        script.async = true;
        const params = new URLSearchParams({key:browserKey(),callback:'pocketRatingsMapsReady',loading:'async',
          v:'weekly',language:document.documentElement.lang,region:'BG'});
        script.src = 'https://maps.googleapis.com/maps/api/js?' + params;
        document.head.append(script);
      });
    }
    return sdk;
  }

  function nameKey(value) {
    return (value || '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replace(/&/g,'and').replace(/[^\p{L}\p{N}]/gu,'');
  }

  // Resolve only exact venue names/aliases near the known entrance. A single
  // nearby business is insufficient evidence unless its name also matches.
  async function findPlace(venue) {
    const {Place} = await placesLibrary();
    const latDelta = 95 / 111200;
    const lngDelta = latDelta / Math.cos(venue.lat * Math.PI / 180);
    const {places} = await Place.searchByText({
      textQuery:venue.name + ', ' + venue.address + ', Dobrich, Bulgaria',
      locationRestriction:{north:venue.lat + latDelta,south:venue.lat - latDelta,
        east:venue.lng + lngDelta,west:venue.lng - lngDelta},
      fields:['id','displayName','location'],maxResultCount:5,region:'bg',language:'bg'
    });
    const aliases = new Set([venue.name,...(venue.nativeName || '').split('·'),
      window.PocketPlaceLanguage.localize(venue,'bg').name].map(nameKey).filter(Boolean));
    const exact = places.filter(place => {
      if (!place.id || !place.location || !aliases.has(nameKey(place.displayName))) return false;
      const dx = (place.location.lng() - venue.lng) / lngDelta;
      const dy = (place.location.lat() - venue.lat) / latDelta;
      return Math.hypot(dx,dy) <= 1;
    });
    return exact.length === 1 ? exact[0].id : null;
  }

  function googlePlaceId(venue) {
    if (!matches.has(venue.id)) matches.set(venue.id,findPlace(venue).catch(() => null));
    return matches.get(venue.id);
  }

  function makeWidget(placeId,language) {
    const element = document.createElement('gmp-place-details-compact');
    const request = document.createElement('gmp-place-details-place-request');
    const state = {element,ready:false};
    element.lang = language;
    element.setAttribute('orientation','horizontal');
    element.addEventListener('gmp-load',() => {
      state.ready = true;
      if (element.parentElement) element.parentElement.dataset.ready = 'true';
    });
    element.addEventListener('gmp-error',() => {
      state.ready = false;
      if (element.parentElement) delete element.parentElement.dataset.ready;
      element.remove();
    });
    // Google renders its own rating, review count, and attribution. Raw Google
    // scores are never persisted or combined with the open directory's score.
    request.place = new window.google.maps.places.Place({id:placeId, requestedLanguage:language, requestedRegion:'bg'});
    element.append(request,document.createElement('gmp-place-rating'),document.createElement('gmp-place-attribution'));
    return state;
  }

  async function attach(slot,venue,language,generation) {
    const placeId = await googlePlaceId(venue);
    if (!placeId || !slot.isConnected || generation !== catalog || document.documentElement.lang !== language) return;
    const key = [venue.id, language, slot.closest('dialog') ? 'detail' : 'card'].join('/');
    if (!widgets.has(key)) widgets.set(key,makeWidget(placeId,language));
    const widget = widgets.get(key);
    if (slot.firstElementChild !== widget.element) {
      slot.removeAttribute('data-ready');
      slot.replaceChildren(widget.element);
    }
    if (widget.ready) slot.dataset.ready = 'true';
  }

  function mount(root = document) {
    if (!browserKey() || !catalog.size || location.protocol === 'file:') return;
    const language = document.documentElement.lang;
    for (const slot of root.querySelectorAll('[data-google-rating]')) {
      const venue = catalog.get(slot.dataset.googleRating);
      if (venue) attach(slot,venue,language,catalog).catch(() => { delete slot.dataset.ready; });
    }
  }

  function refresh(venues) {
    catalog = new Map(venues.map(venue => [venue.id,venue]));
    matches.clear();
    widgets.clear();
    for (const slot of document.querySelectorAll('[data-google-rating]')) {
      slot.replaceChildren();
      delete slot.dataset.ready;
    }
    mount();
  }
  return {mount,refresh};
})();
