// Route geometry and vehicle observations use local metres (east, south) and Unix milliseconds.
(() => {
  const horizon = 65_000;
  const maxSpeed = 25; // metres per second
  const snapRadius = 45;
  const distance = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1]);
  const clamp = (n,low,high) => Math.max(low, Math.min(high,n));

  function compilePaths(shapes) {
    const paths = [];
    for (const shape of shapes) {
      const points = [], offsets = [];
      for (const point of shape) {
        if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) break;
        const step = points.length ? distance(points.at(-1),point) : 0;
        if (points.length && step < 0.1) continue;
        points.push(point);
        offsets.push((offsets.at(-1) || 0) + step);
      }
      if (points.length > 1) paths.push({points, offsets, length:offsets.at(-1)});
    }
    return paths;
  }

  function pointAt(path, offset) {
    const {points, offsets} = path;
    offset = clamp(offset,0,path.length);
    let lo = 1, hi = points.length-1;
    while (lo < hi) {
      const mid = (lo+hi) >>> 1;
      if (offsets[mid] < offset) lo = mid+1;
      else hi = mid;
    }
    const a = points[lo-1], b = points[lo];
    const fraction = (offset-offsets[lo-1]) / (offsets[lo]-offsets[lo-1]);
    return [a[0]+(b[0]-a[0])*fraction, a[1]+(b[1]-a[1])*fraction];
  }

  function nearest(path, x, y, radius = snapRadius, minOffset = 0) {
    let best = null;
    for (let i=1; i<path.points.length; i++) {
      if (path.offsets[i] < minOffset) continue;
      const a = path.points[i-1], b = path.points[i];
      const dx = b[0]-a[0], dy = b[1]-a[1];
      const length = path.offsets[i]-path.offsets[i-1];
      const t = clamp(((x-a[0])*dx+(y-a[1])*dy)/(length*length), 0, 1);
      const error = Math.hypot(a[0]+t*dx-x, a[1]+t*dy-y);
      const offset = path.offsets[i-1]+t*length;
      if (offset >= minOffset && error <= radius && (!best || error < best.error)) {
        best = {error, offset, dx:dx/length, dy:dy/length};
      }
    }
    return best;
  }

  function matchRoute(paths, fix, before) {
    const measured = Number.isFinite(fix.speedMps);
    const heading = Number.isFinite(fix.bearing) ? fix.bearing*Math.PI/180 : null;
    const candidates = [];
    for (const path of paths) {
      const here = nearest(path,fix.x,fix.y);
      if (!here) continue;
      const previous = before && nearest(path,before.x,before.y);
      const delta = previous ? here.offset-previous.offset : 0;
      const elapsed = before ? (fix.time-before.time)/1000 : 0;
      if (previous && Math.abs(delta) > maxSpeed*elapsed+10) continue;
      const alignment = heading === null ? 0 : here.dx*Math.sin(heading) - here.dy*Math.cos(heading);
      const sign = previous && Math.abs(delta) >= 8 ? Math.sign(delta) :
        fix.forward ? 1 : Math.abs(alignment) > 0.75 ? Math.sign(alignment) : 0;
      if (!sign || (fix.forward && sign < 0)) continue;
      const speed = measured ? fix.speedMps : Math.abs(delta)/elapsed;
      if (!Number.isFinite(speed) || speed < 0.8 || speed > maxSpeed) continue;
      let score = here.error + (previous?.error || 0);
      if (previous) score += Math.abs(Math.abs(delta)-Math.hypot(fix.x-before.x,fix.y-before.y))*0.035;
      if (heading !== null) score += 12*(1-sign*alignment);
      candidates.push({path, offset:here.offset, velocity:speed*sign, score});
    }
    candidates.sort((a,b) => a.score-b.score);
    const best = candidates[0];
    if (!best) return null;
    // Overlapping directions are common. Only conflicting onward trajectories matter.
    const ahead = c => pointAt(c.path,c.offset+Math.sign(c.velocity)*75);
    if (candidates.some(c => c !== best && c.score <= best.score+5 && distance(ahead(c),ahead(best)) > 35)) return null;
    return best;
  }

  function sample(state, now) {
    if (!state.path) {
      if (!state.from || now >= state.until) return [state.fix.x,state.fix.y];
      const t = clamp((now-state.start)/(state.until-state.start),0,1);
      return [state.from[0]+(state.fix.x-state.from[0])*t,state.from[1]+(state.fix.y-state.from[1])*t];
    }
    const time = Math.min(now,state.until);
    const elapsed = Math.max(0,time-state.fix.time)/1000;
    const correction = state.correction * clamp(1-(time-state.start)/state.blend,0,1);
    return pointAt(state.path,state.offset+state.velocity*elapsed+correction);
  }

  function update(last, fix, paths, now) {
    if (last && last.fix.routeId === fix.routeId) {
      if (fix.time < last.fix.time) return last;
      if ((!last.path || now-fix.time < horizon) &&
          fix.time === last.fix.time && fix.x === last.fix.x && fix.y === last.fix.y &&
          fix.status === last.fix.status && fix.suspended === last.fix.suspended &&
          fix.speedMps === last.fix.speedMps && fix.bearing === last.fix.bearing &&
          fix.direction === last.fix.direction) return last;
    }
    const state = {fix, start:now, until:now};
    if (!Number.isFinite(fix.time) || fix.suspended || fix.status === 'layover' ||
        now-fix.time >= horizon || fix.time-now > 30_000 ||
        (Number.isFinite(fix.speedMps) && (fix.speedMps < 0.8 || fix.speedMps > maxSpeed))) return state;
    const continuous = last && last.fix.routeId === fix.routeId && last.fix.status !== 'layover' &&
      (!last.fix.direction || !fix.direction || last.fix.direction === fix.direction);
    const before = continuous && last.fix.time < fix.time ? last.fix : fix.previousFix;
    const elapsed = before ? (fix.time-before.time)/1000 : 0;
    const recent = elapsed > 0 && elapsed <= 120;
    if (recent && Math.hypot(fix.x-before.x,fix.y-before.y) > maxSpeed*elapsed+10) return state;
    const match = matchRoute(paths,fix,recent ? before : null);
    if (match) {
      Object.assign(state,match,{until:fix.time+horizon, correction:0, blend:12_000});
      if (continuous && recent) {
        const shown = sample(last,now);
        const old = nearest(match.path,...shown);
        const predicted = match.offset + match.velocity*Math.max(0,now-fix.time)/1000;
        if (old && Math.abs(old.offset-predicted) < 150) {
          state.correction = old.offset-predicted;
          // A marker ahead of a new fix can slow until the bus catches up.
          state.blend = Math.max(state.blend, state.correction/match.velocity*1000);
        }
      }
    } else if (continuous && recent && !last.fix.suspended) {
      // Without a confident route match, only animate up to an observed location.
      const from = sample(last,now);
      const metres = distance(from,[fix.x,fix.y]);
      if (metres >= 3 && metres <= 250) {
        state.from = from;
        state.until = now + Math.min(15_000,elapsed*1000,Math.max(1000,metres/12*1000));
      }
    }
    return state;
  }

  globalThis.PocketBusMotion = {compilePaths, nearest, update, sample};
})();
