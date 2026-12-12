import { gunzipSync } from 'node:zlib';

// The Dobrich view at https://livetransport.eu/#/dobrich subscribes to this
// public city socket. API v4 sends incremental vehicle columns and a polyline
// of [latitude, longitude] pairs. Both timestamps are Unix milliseconds.
const socketUrl = 'wss://api.livetransport.eu/dobrich';
const catalogUrl = 'https://api.livetransport.eu/dobrich/data';
export const positionLifetime = 5 * 60_000; // Same expiry as the provider's map.
const quietTimeout = 45_000;
const limit = 1024 * 1024;
const unavailable = () => new Error('Dobrich live transport is unavailable');

function decodeLocations(encoded, count) {
  let index = 0, lat = 0, lng = 0;
  function delta() {
    let value = 0;
    for (let shift = 0; index < encoded.length && shift <= 25; shift += 5) {
      const byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) break;
      value |= (byte & 31) << shift;
      if (byte < 32) return value & 1 ? ~(value >>> 1) : value >>> 1;
    }
    throw unavailable();
  }
  const locations = [];
  for (let i = 0; i < count; i++) {
    lat += delta();
    lng += delta();
    locations.push([lat / 100_000, lng / 100_000]);
  }
  if (index !== encoded.length) throw unavailable();
  return locations;
}

function routeNumber(route) {
  if (!Array.isArray(route) || route[1] !== 'dobrich') return null;
  const value = typeof route[5] === 'string' ? route[5] : route[5]?.en || route[5]?.bg;
  return typeof value === 'string' && value.length <= 16 ? value.trim().toUpperCase().replace(/А/g, 'A') || null : null;
}

function decodeFrame(data) {
  if (typeof data !== 'string') {
    if (!(data instanceof ArrayBuffer) || data.byteLength > limit) throw unavailable();
    data = gunzipSync(Buffer.from(data), {maxOutputLength:limit}).toString('utf8');
  }
  if (data.length > limit) throw unavailable();
  const frame = JSON.parse(data);
  const cols = frame.vehicles;
  if ((frame.version ?? 4) !== 4 || !Number.isSafeInteger(frame.timestamp) ||
      !Array.isArray(cols) || cols.length !== 12 || !Array.isArray(cols[0]) || cols[0].length > 1500 ||
      typeof cols[8] !== 'string' || !cols.every((c, i) => i === 8 || Array.isArray(c) && c.length === cols[0].length)) {
    throw unavailable();
  }
  return {frame, cols, locations:decodeLocations(cols[8], cols[0].length)};
}

export function createLiveTransport({connect = url => new WebSocket(url), fetcher = fetch, now = Date.now} = {}) {
  const records = new Map(), routeNames = new Map();
  let socket, pending, idleTimer, catalogPending;
  let feedTime = 0, lastMessage = 0, retryAt = 0, catalogRetryAt = 0;

  function addRoutes(routes) {
    for (const route of routes) {
      const number = routeNumber(route);
      if (number && typeof route[0] === 'string') routeNames.set(route[0], number);
    }
  }

  async function refreshCatalog() {
    if (catalogPending || now() < catalogRetryAt) return catalogPending;
    catalogPending = (async () => {
      try {
        const response = await fetcher(catalogUrl, {signal:AbortSignal.timeout(6000)});
        if (!response.ok) throw unavailable();
        const {routes} = await response.json();
        if (!Array.isArray(routes) || !routes.length || routes.length > 200) throw unavailable();
        addRoutes(routes);
        catalogRetryAt = now() + 6 * 3600_000;
      } catch {
        // GPS coordinates remain usable if only the route-name directory fails.
        catalogRetryAt = now() + 60_000;
      } finally { catalogPending = null; }
    })();
    return catalogPending;
  }

  function merge(data) {
    const {frame, cols, locations} = decodeFrame(data);
    const at = now();
    if (frame.timestamp < at - positionLifetime || frame.timestamp > at + 30_000) throw unavailable();
    if (frame.timestamp < feedTime) return;
    if (Array.isArray(frame.routes)) addRoutes(frame.routes);
    for (let i = 0; i < locations.length; i++) {
      const id = cols[0][i], fix = cols[11][i], route = cols[3][i];
      if (typeof id !== 'string' || !id || id.length > 128 || !Number.isSafeInteger(fix) ||
          fix < at - positionLifetime || fix > Math.min(at, frame.timestamp) + 30_000 || records.get(id)?.fix > fix) continue;
      const [lat, lng] = locations[i];
      if (lat < 43.492 || lat > 43.616 || lng < 27.744 || lng > 27.885 ||
          (Array.isArray(route) && route[1] !== 'dobrich')) {
        records.delete(id);
        continue;
      }
      const bearing = cols[9][i];
      const vehicle = {id, lat, lng, updatedAt:new Date(fix).toISOString()};
      if (Number.isFinite(bearing) && bearing >= 0 && bearing < 360) vehicle.bearing = bearing;
      const destination = cols[5][i];
      const names = typeof destination === 'string' ? [destination] : [destination?.bg, destination?.en];
      const headsign = names.find(name => typeof name === 'string' && name.trim() && name.trim().length <= 128);
      if (headsign) vehicle.direction = headsign.trim();
      // The reference passenger map displays this device reading directly in km/h.
      const speed = cols[10][i];
      if (Number.isFinite(speed) && speed >= 0 && speed <= 126) vehicle.speedMps = speed / 3.6;
      records.set(id, {fix, route, vehicle});
    }
    feedTime = frame.timestamp;
    lastMessage = at;
  }

  function close() {
    clearTimeout(idleTimer);
    const active = socket;
    socket = null;
    active?.close();
  }

  function subscribe() {
    const active = connect(socketUrl);
    socket = active;
    active.binaryType = 'arraybuffer';
    return new Promise((resolve, reject) => {
      function stop() {
        clearTimeout(timeout);
        if (socket === active) {
          socket = null;
          retryAt = now() + 5000;
          active.close();
        }
        reject(unavailable());
      }
      const timeout = setTimeout(stop, 8000);
      active.onclose = stop;
      active.onerror = stop;
      active.onmessage = ({data}) => {
        if (socket !== active) return;
        try {
          merge(data);
          clearTimeout(timeout);
          resolve();
        } catch { stop(); }
      };
    });
  }

  async function read() {
    if (!pending && socket && now() - lastMessage > quietTimeout) close();
    clearTimeout(idleTimer);
    idleTimer = setTimeout(close, 90_000);
    idleTimer.unref();
    if (!pending && !socket && now() >= retryAt) {
      pending = subscribe().catch(() => {}).finally(() => { pending = null; });
    }
    await Promise.all([pending, refreshCatalog()]);
    const at = now();
    if (!feedTime || at - feedTime > positionLifetime) throw unavailable();
    const vehicles = [];
    for (const [id, {fix, route, vehicle}] of records) {
      if (at - fix > positionLifetime) { records.delete(id); continue; }
      const routeId = typeof route === 'string' ? routeNames.get(route) : routeNumber(route);
      vehicles.push({...vehicle, routeId:routeId || null});
    }
    return {updatedAt:new Date(feedTime).toISOString(), vehicles};
  }

  return {read, close};
}

const cityFeed = createLiveTransport();
export const getLiveTransport = cityFeed.read;

// The passenger trip page uses the encoded vehicle ID (including its slash).
// Its nextStop indexes both the public itinerary and the arrival/departure updates.
function nextTripStop(trip, vehicle, now) {
  const index = trip?.nextStop;
  const itinerary = trip?.itinerary?.[0], updates = trip?.stops;
  if (trip?.vehicle?.[0] !== vehicle.id || trip.trip?.[1] !== 'dobrich' ||
      routeNumber(trip.trip?.[2]) !== vehicle.routeId || !Number.isInteger(index) || index < 0 ||
      !Array.isArray(itinerary) || !Array.isArray(updates) || itinerary.length !== updates.length ||
      index >= itinerary.length) return null;
  const headsign = trip.trip[3];
  if (vehicle.direction && headsign) {
    const normalize = value => value.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
    const observed = normalize(vehicle.direction);
    const names = typeof headsign === 'string' ? [headsign] : [headsign.bg,headsign.en];
    const sameScript = names.filter(name => typeof name === 'string' && name.trim() &&
      /\p{Script=Cyrillic}/u.test(name) === /\p{Script=Cyrillic}/u.test(observed));
    if (sameScript.length && !sameScript.some(name => normalize(name) === observed)) return null;
  }
  const stop = itinerary[index]?.[0], updatesAtStop = updates[index];
  if (!Array.isArray(stop) || stop[1] !== 'dobrich' || !/^\d{1,8}$/.test(String(stop[0]))) return null;
  const names = typeof stop[3] === 'string' ? [stop[3]] : [stop[3]?.bg,stop[3]?.en];
  const name = names.find(value => typeof value === 'string' && value.trim() && value.length <= 160);
  if (!name) return null;
  // At the origin, the passenger is waiting for departure. Elsewhere report arrival.
  const departure = index === 0;
  const timing = updatesAtStop?.[departure ? 1 : 0];
  if (timing?.[2] === 3) return null;
  const nextStop = {stopId:'bus-stop-'+stop[0], name:name.trim()};
  const coords = stop[5];
  if (Array.isArray(coords) && Number.isFinite(coords[0]) && Number.isFinite(coords[1])) {
    [nextStop.lat,nextStop.lng] = coords;
  }
  if (departure) nextStop.event = 'departure';
  if (Array.isArray(timing)) {
    const [scheduled,delay,status] = timing;
    const kind = Number.isInteger(status) ? ['scheduled','live','estimated'][status] : null;
    const time = status === 0 ? scheduled : Number.isSafeInteger(delay) ? scheduled+delay : null;
    if (Number.isSafeInteger(scheduled) && Number.isSafeInteger(time) && kind &&
        time >= now-30_000 && time <= now+3*3600_000) {
      nextStop.arrivalAt = new Date(time).toISOString();
      nextStop.kind = kind;
    }
  }
  return nextStop;
}

export function createLiveTripArrivals({fetcher=fetch, now=Date.now} = {}) {
  const cache = new Map();
  let inFlight = 0;
  return async function attach(snapshot, primaryVehicles, idFor) {
    if (!primaryVehicles.length) return snapshot;
    const time = now(), candidates = [], pending = [];
    for (const [key,entry] of cache) if (!entry.pending && entry.expires+120_000 <= time) cache.delete(key);
    const combined = new Map(snapshot.vehicles.map(bus => [bus.id,bus]));
    for (const vehicle of primaryVehicles) {
      const bus = combined.get(idFor(vehicle.id));
      const fix = Date.parse(vehicle.updatedAt);
      if (!bus || !vehicle.routeId || bus.routeId !== vehicle.routeId ||
          bus.status === 'layover' || bus.stopState || bus.nextStop?.arrivalAt ||
          !Number.isFinite(fix) || time-fix > 90_000 || fix-time > 30_000) continue;
      const key = JSON.stringify([vehicle.id,vehicle.routeId,vehicle.direction]);
      candidates.push({key,bus,vehicle});
    }
    // Let previously unqueried buses go first when a city has many active vehicles.
    candidates.sort((a,b) => (cache.get(a.key)?.expires || 0)-(cache.get(b.key)?.expires || 0));
    for (const {key,vehicle} of candidates) {
      let entry = cache.get(key);
      if (!entry || (!entry.pending && entry.expires <= time)) {
        if (inFlight >= 4 || (!entry && cache.size >= 128)) continue;
        entry = {pending:null, expires:0, stop:null};
        cache.set(key,entry);
        inFlight++;
        const url = 'https://api.livetransport.eu/dobrich/vehicle/'+encodeURIComponent(vehicle.id)+'/trip';
        entry.pending = Promise.resolve().then(async () => {
          const response = await fetcher(url, {headers:{Accept:'application/json'}, signal:AbortSignal.timeout(2200)});
          if (response.ok) entry.stop = nextTripStop(await response.json(),vehicle,now());
        }).catch(() => {}).finally(() => {
          entry.pending = null;
          entry.expires = now() + 30_000;
          inFlight--;
        });
      }
      if (entry.pending) pending.push(entry.pending);
    }
    if (pending.length) {
      // Slow trip lookups can warm the cache for the next GPS poll.
      let timer;
      try {
        await Promise.race([Promise.all(pending),new Promise(resolve => { timer = setTimeout(resolve,350); })]);
      } finally { clearTimeout(timer); }
    }
    for (const {bus,key} of candidates) {
      const entry = cache.get(key);
      if (!entry?.stop || entry.expires <= now()) continue;
      const existing = bus.nextStop;
      if (!existing) bus.nextStop = {...entry.stop};
      else if (entry.stop.arrivalAt && (existing.stopId === entry.stop.stopId || existing.name === entry.stop.name) &&
          existing.event === entry.stop.event) bus.nextStop = {...existing,...entry.stop};
    }
    return snapshot;
  };
}

export const attachLiveTripArrivals = createLiveTripArrivals();
