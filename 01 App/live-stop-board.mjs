// LiveTransport's Dobrich stop board uses Unix milliseconds for both the
// scheduled instant and the signed delay. It provides no GPS observation time.
const boardBase = 'https://api.livetransport.eu/dobrich/virtual-board/';
const statuses = ['scheduled', 'live', 'previous-trip', 'cancelled'];
const boards = new Map();
const cacheMs = 15_000;

function isoInstant(value) {
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function normalizeStopBoard(payload, checkedAt) {
  if (!Array.isArray(payload?.departures)) throw new Error('Invalid departure board');
  const departures = [];
  for (const row of payload.departures) {
    if (!Array.isArray(row)) continue;
    const [trip, timing] = row;
    if (!Array.isArray(trip) || !Array.isArray(timing) || trip[1] !== 'dobrich') continue;
    const route = trip[2];
    if (!Array.isArray(route) || route[1] !== 'dobrich' || route[3] !== 3) continue;
    const routeId = String(route[5] ?? '').trim().toUpperCase().replace(/А/g, 'A');
    const [scheduled, delay, statusCode] = timing;
    const scheduledAt = isoInstant(scheduled);
    if (!routeId || !scheduledAt || !Number.isInteger(statusCode) || !statuses[statusCode]) continue;
    const status = statuses[statusCode];
    const estimated = status === 'live' || status === 'previous-trip';
    const expectedAt = estimated && Number.isSafeInteger(delay) ? isoInstant(scheduled + delay) : null;
    const destination = trip[3];
    const headsign = typeof destination?.en === 'string' ? destination.en : '';
    const nativeHeadsign = typeof destination?.bg === 'string' ? destination.bg : '';
    departures.push({routeId, headsign:headsign || nativeHeadsign, nativeHeadsign:nativeHeadsign || headsign,
      scheduledAt, expectedAt, status});
  }
  if (payload.departures.length && !departures.length) throw new Error('Unrecognised departure board');
  return {checkedAt:new Date(checkedAt).toISOString(), departures};
}

export function getLiveStopBoard(stopId) {
  if (!/^\d{1,8}$/.test(stopId)) throw new Error('Invalid stop ID');
  const now = Date.now();
  for (const [id, entry] of boards) {
    if (entry.expiresAt <= now) boards.delete(id);
  }
  if (boards.has(stopId)) return boards.get(stopId).request;
  if (boards.size >= 128) throw new Error('Stop board busy');
  const entry = {expiresAt:Infinity, request:null};
  entry.request = (async () => {
    try {
      const response = await fetch(boardBase + stopId + '?limit=8', {
        headers:{Accept:'application/json'}, signal:AbortSignal.timeout(8000)
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('Stop board unavailable');
      const payload = await response.json();
      const board = normalizeStopBoard(payload, Date.now());
      return board;
    } catch (error) {
      entry.expiresAt = Date.now() + 4000;
      throw error;
    } finally {
      if (entry.expiresAt === Infinity) entry.expiresAt = Date.now() + cacheMs;
    }
  })();
  boards.set(stopId, entry);
  return entry.request;
}
