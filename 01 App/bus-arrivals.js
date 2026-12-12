// Prefer the stop and time for this vehicle's own trip. GPS matching is a fallback
// for feeds which only report a position, and never borrows another bus's timetable.
(() => {
  const transit = window.PocketTransit;
  const motion = window.PocketBusMotion;
  const stops = new Map(transit.stops.map(stop => [stop.id,stop]));
  const directionCache = new WeakMap();
  const xy = (lat,lng) => [(lng-27.830)*80630,(43.568-lat)*111110];
  const meters = (a,b) => Math.hypot((a.lat-b.lat)*111110,(a.lng-b.lng)*80630);
  const normalize = name => (name || '').toLocaleLowerCase('bg').replace(/[^\p{L}\p{N}]+/gu,' ').trim();

  function geometry(direction) {
    if (directionCache.has(direction)) return directionCache.get(direction);
    const [path] = motion.compilePaths([direction.shape.map(pair => xy(...pair))]);
    const platforms = [];
    let offset = 0;
    for (const [index,id] of direction.stopIds.entries()) {
      const stop = stops.get(id);
      if (!path || !stop) continue;
      const position = motion.nearest(path,...xy(stop.lat,stop.lng),95,Math.max(0,offset));
      if (!position) continue;
      offset = position.offset;
      platforms.push({stop,offset,index,seconds:direction.segmentSeconds?.[index]});
      offset += 1; // A circular line can return to the same platform later.
    }
    const value = {path,platforms};
    directionCache.set(direction,value);
    return value;
  }

  // Return the original directory index, including on routes with added map variants.
  function matchDirection(bus, route) {
    if (!route || (route.id && bus.routeId && route.id !== bus.routeId)) return -1;
    const directions = route.directions.filter(d => d.variant === 'feed');
    if (!directions.length) return -1;
    const label = bus.direction || '';
    const destinations = new Set([normalize(label),normalize(label.split(/[-–—→]/u).at(-1))]);
    destinations.delete('');
    const named = directions.filter(d => {
      const last = stops.get(d.stopIds.at(-1));
      const aliases = [d.nativeName,d.name?.split(' · ')[0],d.searchAlias,last?.nativeName,last?.name];
      return aliases.some(name => destinations.has(normalize(name)));
    });
    const id = bus.nextStop?.stopId;
    const byPlatform = id ? directions.filter(d => d.stopIds.includes(id)) : [];
    // A common platform (including on line 10A's short working) is ambiguous.
    // Contradictory headsign and platform reports cannot establish a direction.
    let candidates = byPlatform.length ? byPlatform : directions;
    if (named.length) candidates = candidates.filter(d => named.includes(d));
    return candidates.length === 1 ? route.directions.indexOf(candidates[0]) : -1;
  }

  function resolvePlatform(reported,directions) {
    if (stops.has(reported.stopId)) return stops.get(reported.stopId);
    const ids = new Set(directions.flatMap(d => d.stopIds));
    const name = normalize(reported.name);
    const hasCoords = Number.isFinite(reported.lat) && Number.isFinite(reported.lng);
    const ranked = [];
    for (const id of ids) {
      const stop = stops.get(id);
      if (!stop) continue;
      const sameName = name && normalize(stop.nativeName) === name;
      const distance = hasCoords ? meters(stop,reported) : 0;
      if ((sameName && (!hasCoords || distance <= 140)) || (hasCoords && distance <= 35)) {
        ranked.push({stop,score:distance+(sameName ? 0 : 35)});
      }
    }
    ranked.sort((a,b) => a.score-b.score);
    return ranked.length && (!ranked[1] || ranked[1].score-ranked[0].score > 5) ? ranked[0].stop : null;
  }

  function gpsTarget(bus, directions, known) {
    const candidates = [];
    for (const direction of directions) {
      const {path,platforms} = geometry(direction);
      if (!path) continue;
      const here = motion.nearest(path,...xy(bus.lat,bus.lng),65);
      if (!here) continue;
      let score = here.error;
      const previous = bus.previousFix;
      if (previous && meters(previous,bus) >= 15) {
        const before = motion.nearest(path,...xy(previous.lat,previous.lng),65);
        if (before && here.offset < before.offset-10) continue;
        if (before) score += before.error/2;
      }
      if (Number.isFinite(bus.bearing) && bus.speedMps !== 0) {
        const angle = bus.bearing*Math.PI/180;
        const alignment = here.dx*Math.sin(angle)-here.dy*Math.cos(angle);
        if (alignment < -0.3) continue;
        score += (1-alignment)*15;
      }
      const i = platforms.findIndex(p => p.offset >= here.offset-12 && (!known || p.stop.id === known.id));
      if (i < 0) continue;
      const platform = platforms[i], remaining = Math.max(0,platform.offset-here.offset);
      const prior = platforms[i-1];
      // Missing platforms or an inconsistent trip/shape match cannot reliably give an ETA.
      if (remaining > 2500 || (prior && prior.offset > here.offset+20)) continue;
      let seconds = null;
      if (remaining <= 15) seconds = 0;
      else if (prior && platform.index === prior.index+1 && platform.seconds > 0) {
        seconds = platform.seconds * Math.min(1,remaining/(platform.offset-prior.offset));
      } else if (bus.speedMps >= 1 && bus.speedMps <= 25) seconds = remaining/bus.speedMps;
      candidates.push({stop:platform.stop, seconds, score});
    }
    candidates.sort((a,b) => a.score-b.score);
    const best = candidates[0];
    if (!best || candidates.some(c => c.score-best.score <= 15 && c.stop.id !== best.stop.id)) return null;
    return best;
  }

  function describe(bus, route, now = Date.now()) {
    const empty = {stopName:'',stopId:null,arrivalAt:null,kind:null};
    const bg = window.PocketI18n?.lang === 'bg';
    const age = now-Date.parse(bus.updatedAt);
    const fresh = Number.isFinite(age) && age >= -30_000 && age <= 100_000;
    const reported = bus.nextStop;
    const direction = matchDirection(bus,route);
    const directions = (direction >= 0 ? [route.directions[direction]] : route?.directions || [])
      .filter(d => d.variant === 'feed' && d.shape?.length);
    const platform = reported && resolvePlatform(reported,directions);
    const reportedName = reported?.name?.trim();
    const result = {...empty};
    if (platform || reportedName) {
      if (reported.event === 'departure') result.event = 'departure';
      result.stopId = platform?.id || null;
      result.stopName = platform ? (bg ? platform.nativeName : platform.name) :
        (bg ? reportedName : transit.englishStopName(reportedName));
      const time = Date.parse(reported.arrivalAt);
      if (fresh && Number.isFinite(time) && time >= now-45_000 && time <= now+12*3600_000 &&
          ['live','estimated','scheduled'].includes(reported.kind)) {
        return {...result,arrivalAt:time,kind:reported.kind};
      }
    }
    if (bus.stopState === 'terminus') return {...result,reason:'terminal'};
    if (bus.stopState === 'awaiting' || bus.status === 'layover' || bus.status === 'assigned') return {...result,reason:'layover'};
    if (!fresh || result.event === 'departure' || (reportedName && !platform)) return {...result,reason:'unavailable'};
    const inferred = gpsTarget(bus,directions,platform);
    if (!inferred) return {...result,reason:'unavailable'};
    result.stopId = inferred.stop.id;
    result.stopName = bg ? inferred.stop.nativeName : inferred.stop.name;
    if (Number.isFinite(inferred.seconds)) {
      const time = Date.parse(bus.updatedAt) + inferred.seconds*1000;
      if (time >= now-45_000) { result.arrivalAt = time; result.kind = 'estimated'; }
    }
    return result;
  }

  window.PocketBusArrivals = {describe,matchDirection};
})();
