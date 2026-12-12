// All routing is done on this device. Only public stop board IDs go to the server.
(() => {
  'use strict';
  const transit = window.PocketTransit;
  const feed = window.POCKET_TRANSIT_FEED;
  const stops = new Map(transit.stops.map(stop => [stop.id, stop]));
  const motion = window.PocketBusMotion;
  const geometries = new WeakMap();
  const boardMargin = 2, changeMargin = 3, metresPerMinute = 75;
  const xy = (lat,lng) => [(lng-27.830)*80630,(43.568-lat)*111110];
  const coords = point => [point.lat,point.lng];
  const timeZone = 'Europe/Sofia';
  const clock = new Intl.DateTimeFormat('sv-SE', {
    timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  });
  const minutes = value => Number(value.slice(0,2))*60 + Number(value.slice(3,5));
  const near = (a,b) => window.PocketWalk.distance(a,b);
  const segment = (a,b) => {
    const path = window.PocketWalk.route(a,b);
    return {...path, type:'walk', duration:Math.ceil(path.meters/metresPerMinute)};
  };
  const timedWalk = (walk,depart) => ({...walk,depart,arrive:depart+walk.duration});

  // Stop offsets must increase so the return part of a loop isn't clipped to its first pass.
  function geometry(direction) {
    if (geometries.has(direction)) return geometries.get(direction);
    const [path] = motion.compilePaths([direction.shape.map(pair => xy(...pair))]);
    let offset = 0;
    const offsets = direction.stopIds.map(id => {
      const stop = stops.get(id);
      const match = path && motion.nearest(path,...xy(stop.lat,stop.lng),120,offset);
      if (!match) return null;
      offset = match.offset+1;
      return match.offset;
    });
    const value = {path,offsets};
    geometries.set(direction,value);
    return value;
  }

  function busStep(ride) {
    const {edge,depart,arrive,live} = ride;
    const {dir,i,j,routeId,direction} = edge;
    const ids = dir.stopIds.slice(i,j+1);
    const {path,offsets} = geometry(dir);
    const start = offsets[i], end = offsets[j];
    let shape, meters;
    const fallback = start == null || end == null || end <= start;
    if (fallback) {
      shape = ids.map(id => coords(stops.get(id)));
      meters = ids.slice(1).reduce((sum,id,k) => sum + near(stops.get(ids[k]),stops.get(id)),0);
    } else {
      shape = [coords(stops.get(ids[0]))];
      for (let k=0;k<path.points.length;k++) {
        if (path.offsets[k] <= start || path.offsets[k] >= end) continue;
        const [x,y] = path.points[k];
        shape.push([43.568-y/111110,27.830+x/80630]);
      }
      shape.push(coords(stops.get(ids.at(-1))));
      meters = end-start;
    }
    return {type:'bus',depart,arrive,routeId,direction,fromId:ids[0],toId:ids.at(-1),
      stopCount:j-i,viaIds:ids.slice(1),shape,meters:Math.round(meters),
      approximate:edge.approximate || fallback || ride.projected,live,scheduledDepart:ride.scheduledDepart};
  }

  // Weekends publish platform departure boards rather than complete vehicle trips.
  // Match departures for this headsign and service using the route's running times.
  // Leave unsupported branches out. A terminus has no departure board, so estimate
  // its arrival from the operator's usual running time and mark weekend rides as estimates.
  function weekendBoards(dir,number,dayMask) {
    return dir.stops.map(id => (feed.weekend[id] || [])
      .filter(([days,line,headsign]) => (days & dayMask) && line === number && headsign === dir.name)
      .flatMap(row => row[3]));
  }
  function rides(raw,i,j,operating,boards) {
    const result = [];
    if (boards) {
      const offsets = raw.runs[0].offset;
      const duration = Math.max(1,Math.ceil((offsets[j]-offsets[i])/60));
      for (const dep of boards[i]) {
        const target = dep + duration;
        const arr = j === raw.stops.length-1 ? target : boards[j]
          .filter(value => value > dep && Math.abs(value-target) <= 3)
          .sort((a,b) => Math.abs(a-target)-Math.abs(b-target))[0];
        if (arr !== undefined) result.push([dep,arr]);
      }
    } else {
      for (const run of operating) {
        for (const start of run.starts) {
          result.push([Math.floor((start+run.offset[i])/60), Math.ceil((start+run.offset[j])/60),start]);
        }
      }
    }
    return result;
  }

  function access(point,finishing) {
    const nearby = transit.stops.filter(stop => stop.routeIds.length)
      .map(stop => ({stop,metres:near(point,stop)}))
      .filter(item => item.metres <= 1100)
      .sort((a,b) => a.metres-b.metres).slice(0,16);
    const walks = new Map();
    for (const {stop} of nearby) {
      const path = finishing ? segment(stop,point) : segment(point,stop);
      if (!path.fallback && path.meters <= 1400) walks.set(stop.id,path);
    }
    return walks;
  }

  function pathsFor(date,from,to) {
    const {weekday,dayMask} = transit.serviceDay(date);
    const start = access(from,false), finish = access(to,true);
    const first = new Map(), last = new Map(), paths = [];
    const add = (index,id,edge) => {
      if (!index.has(id)) index.set(id,[]);
      index.get(id).push(edge);
    };
    if (!start.size || !finish.size) return paths;
    for (const [r,route] of transit.routes.entries()) {
      for (const [direction,dir] of route.directions.entries()) {
        const raw = feed.routes[r].directions[direction];
        if (dir.variant !== 'feed' || !raw.runs.length) continue;
        const operating = raw.runs.filter(run => {
          const calendar = feed.services[run.service];
          return calendar.days[weekday] && date >= calendar.from && date <= calendar.until;
        });
        if (!dayMask && !operating.length) continue;
        const boards = dayMask ? weekendBoards(raw,route.number,dayMask) : null;
        const ids = dir.stopIds;
        for (let i=0;i<ids.length-1;i++) {
          if (boards && !boards[i].length) continue;
          if (!transit.canBoard(route.id,ids[i])) continue;
          const entry = start.get(ids[i]);
          for (let j=i+1;j<ids.length;j++) {
            const exit = finish.get(ids[j]);
            if (!entry && !exit) continue;
            const times = rides(raw,i,j,operating,boards);
            if (!times.length) continue;
            const edge = {dir,i,j,routeId:route.id,direction,times,entry,exit,approximate:!!boards};
            if (entry && exit) paths.push({a:edge,entry,exit});
            if (entry) add(first,ids[j],edge);
            if (exit) add(last,ids[i],edge);
          }
        }
      }
    }
    // Join the two sets of reachable platforms. A nearby transfer must be
    // connected by the pedestrian network, not just close in a straight line.
    for (const [idA,arrivals] of first) {
      for (const [idB,departures] of last) {
        const stopA = stops.get(idA), stopB = stops.get(idB);
        if (near(stopA,stopB) > 180) continue;
        let change;
        for (const a of arrivals) for (const b of departures) {
          if (a.routeId === b.routeId || a.dir.stopIds[a.i] === b.dir.stopIds[b.j]) continue;
          change ||= segment(stopA,stopB);
          if (!change.fallback && change.meters <= 250) paths.push({a,b,entry:a.entry,change,exit:b.exit});
        }
      }
    }
    return paths;
  }

  function applyBoard(updates,ride,board) {
    const {edge} = ride;
    updates.set(edge.dir.stopIds[edge.i],board);
    // On weekdays the feed identifies the same run across platforms by
    // direction and start time. Don't reselect a cancelled trip one stop away.
    for (const [dep,,start] of edge.times) {
      if (start === undefined) continue;
      const correction = board.get(edge.routeId+'|'+edge.dir.nativeName+'|'+dep);
      if (correction === undefined) continue;
      if (!updates.has(edge.dir)) updates.set(edge.dir,new Map());
      updates.get(edge.dir).set(start,correction);
    }
  }

  function findRide(edge,limit,reverse,updates) {
    let best;
    const board = updates.get(edge.dir.stopIds[edge.i]);
    const runUpdates = updates.get(edge.dir);
    for (const [scheduledDepart,scheduledArrival,start] of edge.times) {
      const observed = board?.get(edge.routeId+'|'+edge.dir.nativeName+'|'+scheduledDepart);
      const correction = observed === undefined ? runUpdates?.get(start) : observed;
      if (correction === null) continue;
      const depart = scheduledDepart+(correction || 0), arrive = scheduledArrival+(correction || 0);
      if (reverse ? arrive > limit || (best && best.depart >= depart)
        : depart < limit || (best && best.arrive <= arrive)) continue;
      best = {edge,depart,arrive,live:observed !== undefined,projected:observed===undefined && correction!==undefined,scheduledDepart};
    }
    return best;
  }

  function select(paths,minute,reverse,mode,updates,walk) {
    let best;
    for (const path of paths) {
      const {entry,exit,change,a,b} = path;
      const walking = entry.meters+exit.meters+(change?.meters || 0);
      if (!walk.fallback && walking >= walk.meters) continue;
      const gap = changeMargin+(change?.duration || 0);
      let first,second;
      if (reverse) {
        const latest = minute-exit.duration;
        if (b) {
          second = findRide(b,latest,true,updates);
          if (!second) continue;
        }
        first = findRide(a,b ? second.depart-gap : latest,true,updates);
        if (!first) continue;
      } else {
        first = findRide(a,minute+entry.duration+boardMargin,false,updates);
        if (!first) continue;
        if (b) {
          second = findRide(b,first.arrive+gap,false,updates);
          if (!second) continue;
        }
      }
      const depart = reverse ? first.depart-boardMargin-entry.duration : minute;
      const arrive = (second || first).arrive+exit.duration;
      const cost = reverse ? minute-depart : arrive-minute;
      if (cost > 180 || depart < 0) continue;
      const score = mode === 'least-walk' ? walking*200+cost :
        mode === 'fewest-transfers' ? cost+(b ? 200 : 0) : cost;
      if (!best || score < best.score || (score === best.score && (Number(!!b)-Number(!!best.second) ||
        walking-best.walking) < 0)) best = {first,second,entry,exit,change,depart,arrive,score,walking,cost};
    }
    if (mode === 'fastest' && best && !walk.fallback && walk.duration <= best.cost) return null;
    return best;
  }

  // Match a fresh board by platform, route, destination and scheduled local
  // minute. Ignore ambiguous or stale estimates and all previous-trip reports.
  async function liveBoard(id,date) {
    try {
      const response = await fetch('/api/transport/stops/'+id.slice('bus-stop-'.length)+'/live',
        {cache:'no-store',signal:AbortSignal.timeout(2200)});
      if (!response.ok) return;
      const {checkedAt,departures} = await response.json();
      if (!(Math.abs(Date.now()-Date.parse(checkedAt)) < 60_000)) return;
      const board = new Map();
      for (const row of departures) {
        const scheduled = Date.parse(row.scheduledAt);
        if (!Number.isFinite(scheduled)) continue;
        const local = clock.format(scheduled);
        if (!local.startsWith(date)) continue;
        const key = row.routeId+'|'+row.nativeHeadsign+'|'+minutes(local.slice(-5));
        if (board.has(key)) { board.set(key,undefined); continue; }
        const delay = Math.round((Date.parse(row.expectedAt)-scheduled)/60_000);
        if (row.status === 'cancelled') board.set(key,null);
        else if (row.status === 'live' && Math.abs(delay) <= 60) board.set(key,delay);
      }
      return board;
    } catch { return undefined; }
  }

  async function plan({from,to,date,time,arriveBy=false,mode='fastest',live=true}) {
    if (![from,to].every(p => Number.isFinite(p?.lat) && Number.isFinite(p?.lng)) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new RangeError('Invalid trip coordinates or time');
    }
    const minute = minutes(time);
    const walk = segment(from,to);
    const onFoot = warning => {
      const depart = arriveBy ? minute-walk.duration : minute;
      return {depart,arrive:depart+walk.duration,steps:[timedWalk(walk,depart)],warning};
    };
    if (mode === 'walk') return onFoot();
    if (date < transit.validFrom || date > transit.validThrough) return onFoot('outside-schedule');
    const paths = pathsFor(date,from,to);
    const updates = new Map();
    const choose = () => select(paths,minute,arriveBy,mode,updates,walk);
    let trip = choose();
    const localNow = clock.format(Date.now());
    if (trip && live && localNow.startsWith(date)) {
      const now = minutes(localNow.slice(-5));
      const rides = [trip.first,trip.second].filter(ride => ride && ride.depart >= now-5 && ride.depart <= now+60);
      await Promise.all(rides.map(async ride => {
        const {edge} = ride;
        const board = await liveBoard(edge.dir.stopIds[edge.i],date);
        if (board?.size) applyBoard(updates,ride,board);
      }));
      if (updates.size) trip = choose();
    }
    if (!trip) return onFoot(mode === 'fastest' && paths.length ? undefined : 'no-service');
    const {depart,arrive,entry,exit,change,first,second} = trip;
    const steps = [];
    if (entry.duration) steps.push(timedWalk(entry,depart));
    steps.push(busStep(first));
    if (change?.duration) steps.push(timedWalk(change,first.arrive));
    if (second) steps.push(busStep(second));
    if (exit.duration) steps.push(timedWalk(exit,arrive-exit.duration));
    return {depart,arrive,steps};
  }

  async function departure(step,date) {
    const dir = transit.routes.find(route=>route.id===step.routeId)?.directions[step.direction];
    if (!dir || !clock.format(Date.now()).startsWith(date)) return;
    const board = await liveBoard(step.fromId,date);
    const delay = board?.get(step.routeId+'|'+dir.nativeName+'|'+step.scheduledDepart);
    return delay == null ? delay : step.scheduledDepart+delay;
  }
  window.PocketRouter = {plan,departure};
})();
