// Times are minutes of the selected service day in Europe/Sofia.
(() => {
  const minutes = value => value ? Number(value.slice(0,2))*60 + Number(value.slice(3,5)) : null;
  const clock = value => {
    const n = Math.round(value);
    return String(Math.floor(n/60)).padStart(2,'0') + ':' + String(n%60).padStart(2,'0');
  };
  // Only reverse runs of flexible visits. Timed appointments stay in place.
  function shorten(start, stops) {
    const distance = window.PocketWalk.distance;
    const result = [start,...stops];
    for (let pass=0; pass<6; pass++) {
      let improved = false;
      for (let i=1; i<result.length-1; i++) {
        if (result[i].time) continue;
        for (let j=i+1; j<result.length && !result[j].time; j++) {
          const a=result[i-1], b=result[i], c=result[j], d=result[j+1];
          const saved = distance(a,b)-distance(a,c) + (d ? distance(c,d)-distance(b,d) : 0);
          if (saved > 1) {
            result.splice(i,j-i+1,...result.slice(i,j+1).reverse());
            improved = true;
          }
        }
      }
      if (!improved) break;
    }
    return result.slice(1);
  }
  async function compute({start,stops,settings,date,active=()=>true,progress=()=>{}}) {
    const {mode,when,time,stay,optimize} = settings;
    const backwards = when === 'arrive';
    const order = optimize ? shorten(start,stops) : stops.slice();
    const points = [start,...order];
    const legs = [];
    let cursor = minutes(time);
    if (!backwards && start.time) cursor = Math.max(cursor,minutes(start.time)+stay);
    const check = () => { if (!active()) throw new Error('cancelled'); };
    for (let i=0; i<order.length; i++) {
      const index = backwards ? order.length-1-i : i;
      const from=points[index], to=points[index+1], target=minutes(to.time);
      progress(i+1,order.length);
      await new Promise(resolve=>setTimeout(resolve,0));
      check();
      const route = async (value,arriveBy) => {
        if (value < 0 || value >= 1440) throw new Error('day-boundary');
        const leg = await window.PocketRouter.plan({from,to,date,mode,time:clock(value),arriveBy});
        check();
        return leg;
      };
      let leg;
      if (backwards) {
        leg = await route(Math.min(cursor,target ?? cursor),true);
      } else {
        if (target !== null && target > cursor) leg = await route(target,true);
        if (!leg || leg.depart < cursor) leg = await route(cursor,false);
      }
      if (leg.depart < 0 || leg.arrive >= 1440) throw new Error('day-boundary');
      const late = target !== null && leg.arrive > target;
      const conflict = backwards && from.time && minutes(from.time)+stay > leg.depart;
      legs[index] = {...leg,from,to,late,conflict};
      cursor = backwards ? leg.depart-stay : Math.max(leg.arrive,target ?? 0)+stay;
    }
    return legs;
  }
  window.PocketDayTrips = {compute,clock,minutes,shorten};
})();
