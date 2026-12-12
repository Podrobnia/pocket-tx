import { createHash } from 'node:crypto';
import { attachLiveTripArrivals, getLiveTransport, positionLifetime } from './transport-feed.mjs';

// Public GPS snapshot loaded by the Dobrich passenger map at bus.selectit.bg.
// 'time' is the device fix in Unix seconds. Use the raw coordinates, including
// at layovers; interpolating against a timetable would hide signal loss.
const gpsURL = 'https://bus.selectit.bg/data/live.json';
const linesURL = 'https://bus.selectit.bg/data/lines.json';
const gpsSource = 'dobrich-bus-map';
const liveSource = 'livetransport';
const gpsLifetime = 180_000; // Dobrich Bus Map expires device fixes after three minutes.
const maxFixInterval = 120_000;
const sofiaTime = new Intl.DateTimeFormat('sv-SE',{
  timeZone:'Europe/Sofia', hourCycle:'h23', hour:'2-digit', minute:'2-digit', second:'2-digit'
});
const sofiaDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Sofia',year:'numeric',month:'2-digit',day:'2-digit'});
const normalizeLine = value => String(value ?? '').trim().toUpperCase().replace(/А/g,'A');

function freshFix(at, now, lifetime) {
  return Number.isFinite(at) && at >= now - lifetime && at <= now + 30_000;
}

function plateKey(value) {
  if (typeof value !== 'string') return '';
  // LiveTransport uses "<vehicle type>/<registration>". Normalize the
  // visually equivalent Bulgarian/Latin letters only in registration plates.
  const letters = {А:'A',В:'B',Е:'E',К:'K',М:'M',Н:'H',О:'O',Р:'P',С:'C',Т:'T',У:'Y',Х:'X'};
  const plate = value.replace(/^\d+\//, '').toUpperCase().replace(/\s|-/g,'')
    .replace(/[АВЕКМНОРСТУХ]/g, c => letters[c]);
  return /^[A-Z]{1,2}\d{4}[A-Z]{1,2}$/.test(plate)
    ? 'bus-' + createHash('sha256').update(plate).digest('hex').slice(0,20) : '';
}

// The public map joins live.routeId to a single direction and live.courseId to
// that direction's exact run. stopIndex points at its current/last stop (zero-based).
export function indexGpsDirections(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 200) throw new Error('Invalid Dobrich route directory');
  const directions = new Map();
  for (const line of lines) {
    for (const dir of Array.isArray(line?.directions) ? line.directions : []) {
      if (!Number.isSafeInteger(dir?.routeId) || !Array.isArray(dir.stops) || !dir.stops.length || dir.stops.length > 500) continue;
      const courses = new Map();
      for (const course of Array.isArray(dir.courses) ? dir.courses : []) {
        if (Number.isSafeInteger(course?.id) && Array.isArray(course.stopTimes)) courses.set(course.id,course.stopTimes);
      }
      directions.set(dir.routeId,{line:normalizeLine(line.number),stops:dir.stops,courses});
    }
  }
  if (!directions.size) throw new Error('Empty Dobrich route directory');
  return directions;
}

function scheduledInstant(seconds, fix) {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds >= 172800) return NaN;
  const clockSeconds = sofiaTime.format(fix).split(':').reduce((n,part) => n*60+Number(part),0);
  // Choose the occurrence nearest this GPS observation, including trips crossing midnight.
  const delta = seconds-clockSeconds;
  return fix + (delta - Math.round(delta/86400)*86400)*1000;
}

function applyStop(vehicle, row, directions, now) {
  const dir = directions?.get(row.routeId);
  const waiting = row.status === 'WAIT_STOP' || row.status === 'COURSE_JOIN';
  if (waiting) vehicle.stopState = 'awaiting';
  if (!dir || dir.line !== vehicle.routeId || !Number.isInteger(row.stopIndex) ||
      row.stopIndex < 0 || row.stopIndex >= dir.stops.length) return;
  const fix = row.time*1000;
  const times = dir.courses.get(row.courseId);
  const firstDeparture = scheduledInstant(times?.[0],fix);
  const metres = stop => Math.hypot((stop?.lat-row.lat)*111110,(stop?.lon-row.lon)*80630);
  const nearOrigin = metres(dir.stops[0]) <= 100 && (row.stopIndex === 0 || metres(dir.stops[0]) <= metres(dir.stops[row.stopIndex])+10);
  const beforeDeparture = row.stopIndex <= 1 && firstDeparture >= now - 60_000 &&
    ((waiting && (nearOrigin || firstDeparture > now)) ||
     (nearOrigin && (row.status === 'COURSE_PAUSE' || row.status === 'COURSE_STOP')));
  if (waiting && !beforeDeparture) return;
  // Some devices advance their stop index while still at the preceding platform.
  // In transit, preserve the reported index unless the GPS disagreement is large.
  let current = row.stopIndex;
  if (!beforeDeparture) {
    let nearest = current, reportedDistance = metres(dir.stops[current]), nearestDistance = reportedDistance;
    // At crossings the opposite leg may have a platform at the same coordinates.
    // Only reconcile locally against the preceding and following occurrences.
    for (let i=Math.max(0,current-1); i<=Math.min(dir.stops.length-1,current+1); i++) {
      const d = metres(dir.stops[i]);
      if (d < nearestDistance) { nearest = i; nearestDistance = d; }
    }
    const stopped = row.status === 'COURSE_STOP' || row.status === 'COURSE_PAUSE' || row.speed === 0;
    if (nearestDistance <= 100 && (reportedDistance-nearestDistance > 300 ||
        (stopped && nearestDistance < 45 && reportedDistance-nearestDistance > 80))) current = nearest;
  }
  const next = beforeDeparture ? 0 : current+1;
  if (next === dir.stops.length) { vehicle.stopState = 'terminus'; return; }
  const stop = dir.stops[next];
  if (!stop || typeof stop.name !== 'string' || !stop.name.trim() || stop.name.length > 200) return;
  const detail = {name:stop.name.trim()};
  if (Number.isSafeInteger(stop.id) && stop.id > 0) detail.stopId = 'bus-stop-'+stop.id;
  if (Number.isFinite(stop.lat) && Number.isFinite(stop.lon)) { detail.lat=stop.lat; detail.lng=stop.lon; }
  if (beforeDeparture) {
    vehicle.stopState = 'awaiting';
    Object.assign(detail,{event:'departure',arrivalAt:new Date(firstDeparture).toISOString(),kind:'scheduled'});
  } else {
    const hasDelay = Number.isFinite(row.delay) && Math.abs(row.delay) < 12*3600;
    const time = scheduledInstant(times?.[next],fix) + (hasDelay ? row.delay*1000 : 0);
    if (time >= now-60_000 && time <= now+3600_000) {
      detail.arrivalAt = new Date(time).toISOString();
      detail.kind = hasDelay ? 'estimated' : 'scheduled';
    }
  }
  vehicle.nextStop = detail;
}

export function normalizeGpsSnapshot(rows, published, now, directions) {
  if (!Array.isArray(rows) || rows.length > 2000) throw new Error('Invalid Dobrich GPS feed');
  const vehicles = [];
  let latest = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    if (!row || !Number.isSafeInteger(row.time) || row.time <= 0) continue;
    const fix = row.time * 1000;
    if (fix <= now + 30_000) latest = Math.max(latest, fix);
    if (!freshFix(fix, now, gpsLifetime) || !Number.isSafeInteger(row.vehicleId) ||
        !Number.isFinite(row.lat) || !Number.isFinite(row.lon) ||
        row.lat < 43.492 || row.lat > 43.616 || row.lon < 27.744 || row.lon > 27.885 ||
        row.status === 'OFFLINE' || row.status === 'NO_DUTY') continue;
    const label = normalizeLine(row.lineNumber);
    const routeId = /^\d{1,3}[A-Z]?$/.test(label) ? label : null;
    const status = ['COURSE_PAUSE','WAIT_STOP'].includes(row.status) ? 'layover'
      : row.status === 'COURSE_JOIN' ? 'assigned' : null;
    const vehicle = {id:plateKey(row.plate) || 'gps-' + row.vehicleId, routeId, lat:row.lat, lng:row.lon,
      updatedAt:new Date(fix).toISOString(), source:gpsSource};
    if (status) vehicle.status = status;
    if (typeof row.direction === 'string' && row.direction.trim().length <= 128 && row.direction.trim()) {
      vehicle.direction = row.direction.trim();
    }
    // The passenger map displays the GPS device's instantaneous speed in km/h.
    if (Number.isFinite(row.speed) && row.speed >= 0 && row.speed <= 126) vehicle.speedMps = row.speed / 3.6;
    applyStop(vehicle,row,directions,now);
    vehicles.push(vehicle);
  }
  const modified = Date.parse(published);
  if (Number.isFinite(modified) && modified <= now + 30_000) latest = Math.max(latest, modified);
  if (!Number.isFinite(latest)) throw new Error('Dobrich GPS feed has no usable timestamp');
  return {updatedAt:new Date(latest).toISOString(), vehicles};
}

let gpsDirectory, directoryPending, retryDirectoryAt = 0, directoryDay;
async function getGpsDirectory() {
  const now = Date.now(), today = sofiaDay.format(now);
  if (!directoryPending && (today !== directoryDay || now >= retryDirectoryAt)) {
    if (today !== directoryDay) gpsDirectory = undefined;
    directoryDay = today;
    directoryPending = fetch(linesURL,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(4500)})
      .then(async response => {
        if (!response.ok) throw new Error('Dobrich route directory unavailable');
        gpsDirectory = indexGpsDirections(await response.json());
        retryDirectoryAt = Date.now()+30*60_000;
      }).catch(() => { retryDirectoryAt = Date.now()+30_000; })
      .finally(() => { directoryPending = null; });
  }
  await directoryPending;
  return gpsDirectory;
}

async function fetchGps() {
  const [response, directions] = await Promise.all([
    fetch(gpsURL, {headers:{Accept:'application/json'}, cache:'no-store', signal:AbortSignal.timeout(6000)}), getGpsDirectory()
  ]);
  if (!response.ok) throw new Error('Dobrich GPS feed unavailable');
  return normalizeGpsSnapshot(await response.json(), response.headers.get('last-modified'), Date.now(), directions);
}

export function combinePositions(live, gps, now) {
  const snapshots = [[liveSource, live], [gpsSource, gps]].filter(([,s]) => s && Number.isFinite(Date.parse(s.updatedAt)));
  if (!snapshots.length) throw new Error('Live transport unavailable');
  const unique = new Map();
  for (const [source, snapshot] of snapshots) {
    for (const vehicle of snapshot.vehicles) {
      const fix = Date.parse(vehicle.updatedAt);
      if (!freshFix(fix, now, source === gpsSource ? gpsLifetime : positionLifetime)) continue;
      const id = source === liveSource ? plateKey(vehicle.id) || 'lt-' + vehicle.id : vehicle.id;
      const existing = unique.get(id);
      const current = {...vehicle,id,routeId:vehicle.routeId ?? existing?.routeId ?? null,source};
      if (!existing || Date.parse(existing.updatedAt) < fix) {
        if (existing) retainStop(current,existing);
        unique.set(id, current);
      } else {
        if (!existing.routeId && vehicle.routeId) existing.routeId = vehicle.routeId;
        retainStop(existing,current);
      }
    }
  }
  const vehicles = [...unique.values()];
  const sources = [...new Set(vehicles.map(bus => bus.source))];
  const newestFirst = snapshots.sort((a,b) => Date.parse(b[1].updatedAt) - Date.parse(a[1].updatedAt));
  const [preferred] = newestFirst.find(([name]) => sources.includes(name)) || newestFirst[0];
  return {updatedAt:newestFirst[0][1].updatedAt, source:preferred, sources:sources.length ? sources : [preferred], vehicles};
}

function retainStop(newer, other) {
  if (newer.nextStop || newer.stopState || !other.nextStop?.arrivalAt || other.stopState ||
      !newer.routeId || newer.routeId !== other.routeId ||
      (newer.direction && other.direction && newer.direction !== other.direction)) return;
  const at = Date.parse(newer.updatedAt);
  const distance = Math.hypot((newer.lat-other.lat)*111110,(newer.lng-other.lng)*80630);
  if (at-Date.parse(other.updatedAt) <= 20_000 && distance < 100 && Date.parse(other.nextStop.arrivalAt) >= at) {
    newer.nextStop = other.nextStop;
  }
}

export function createBusPositions({readLive = getLiveTransport, readGps = fetchGps, now = Date.now, enrichTrips} = {}) {
  let pendingGps, lastGps, nextGpsCheck = 0;
  const history = new Map();
  function attachPreviousFixes(snapshot) {
    const present = new Set(snapshot.vehicles.map(bus => bus.id));
    for (const id of history.keys()) if (!present.has(id)) history.delete(id);
    for (const bus of snapshot.vehicles) {
      const last = history.get(bus.id);
      const at = Date.parse(bus.updatedAt);
      if (last && last.at > at) continue;
      const sameJourney = last && bus.routeId && bus.routeId === last.routeId &&
        (!last.direction || !bus.direction || bus.direction === last.direction) &&
        !last.status && !bus.status;
      if (sameJourney) {
        const elapsed = at - last.at;
        if (elapsed === 0 && last.fix.lat === bus.lat && last.fix.lng === bus.lng) {
          if (last.previousFix) bus.previousFix = last.previousFix;
        } else if (elapsed > 0 && elapsed <= maxFixInterval) {
          const metres = Math.hypot((bus.lat - last.fix.lat) * 111110, (bus.lng - last.fix.lng) * 80630);
          if (metres <= 35 * elapsed / 1000) bus.previousFix = last.fix;
        }
      }
      history.set(bus.id, {at, routeId:bus.routeId, direction:bus.direction, status:bus.status,
        fix:{lat:bus.lat, lng:bus.lng, updatedAt:bus.updatedAt}, previousFix:bus.previousFix});
    }
    return snapshot;
  }
  function gps() {
    if (!pendingGps && now() >= nextGpsCheck) {
      pendingGps = Promise.resolve().then(readGps).then(snapshot => {
        lastGps = snapshot;
        nextGpsCheck = now() + 10_000;
      }, () => {
        nextGpsCheck = now() + 4000;
      }).finally(() => { pendingGps = null; });
    }
    return Promise.resolve(pendingGps).then(() => lastGps);
  }
  return async () => {
    const [live, secondary] = await Promise.all([Promise.resolve().then(readLive).catch(() => null), gps()]);
    // Keep a last known fix through brief network gaps, never past its own timestamp.
    const usable = secondary && freshFix(Date.parse(secondary.updatedAt), now(), gpsLifetime) ? secondary : null;
    const snapshot = attachPreviousFixes(combinePositions(live, usable, now()));
    if (enrichTrips && live?.vehicles.length) {
      await enrichTrips(snapshot, live.vehicles, id => plateKey(id) || 'lt-'+id);
    }
    return snapshot;
  };
}

export const getBusPositions = createBusPositions({enrichTrips:attachLiveTripArrivals});
