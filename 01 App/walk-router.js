// Offline walking estimates from the same OpenStreetMap geometry as map.js.
// The drawing has no sidewalk, access or crossing tags. Use only its shared
// vertices as junctions. Exclude service roads, yards and area outlines.
(() => {
  'use strict';
  const weights = {pedestrian:1, path:1, street:1.08, avenue:1.2, major:1.4};
  const xy = p => ({x:(p.lng-27.830)*80630, y:(43.568-p.lat)*111110});
  const coordinate = p => [43.568-p.y/111110, 27.830+p.x/80630];
  const length = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
  const valid = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) &&
    Math.abs(p.lat)<=90 && Math.abs(p.lng)<=180;
  const cell = value => Math.floor(value/100);
  let graph;

  function distance(a,b) {
    if (!valid(a) || !valid(b)) return Infinity;
    const rad = Math.PI/180;
    const h = Math.sin((b.lat-a.lat)*rad/2)**2 +
      Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lng-a.lng)*rad/2)**2;
    return 12742000*Math.asin(Math.min(1,Math.sqrt(h)));
  }

  function build(city, region) {
    const vertices = new Map(), grid = new Map();
    function connect(a,b,weight) {
      // The regional and central layers overlap.
      if (a===b || a.edges.some(edge => edge.a===b || edge.b===b)) return;
      const edge = {a,b,weight,dx:b.x-a.x,dy:b.y-a.y,meters:length(a,b)};
      a.edges.push(edge);
      b.edges.push(edge);
      for (let x=cell(Math.min(a.x,b.x));x<=cell(Math.max(a.x,b.x));x++) {
        for (let y=cell(Math.min(a.y,b.y));y<=cell(Math.max(a.y,b.y));y++) {
          const key = x+','+y;
          if (!grid.has(key)) grid.set(key,[]);
          grid.get(key).push(edge);
        }
      }
    }
    for (const [layer,weight] of Object.entries(weights)) {
      for (const data of [city,region]) {
        // The two local SVG encodings use Mx,y x,y and Mx yLx y.
        const path = data?.paths?.[layer] || '';
        let last;
        for (const [,command,sx,sy] of path.matchAll(/([ML]?)(-?\d+)[, ](-?\d+)/g)) {
          const key = sx+','+sy;
          let node = vertices.get(key);
          if (!node) {
            node = {id:vertices.size,x:+sx,y:+sy,edges:[]};
            vertices.set(key,node);
          }
          if (last && command!=='M') connect(last,node,weight);
          last = node;
        }
      }
    }
    // Detect isolated paths once so a short disconnected walk doesn't search
    // the whole city on every change of bus.
    let mainComponent;
    for (const root of vertices.values()) {
      if (root.component !== undefined) continue;
      const queue = [root];
      root.component = root.id;
      for (const node of queue) {
        for (const edge of node.edges) {
          const next = edge.a===node ? edge.b : edge.a;
          if (next.component !== undefined) continue;
          next.component = root.id;
          queue.push(next);
        }
      }
      if (queue.length>vertices.size*0.9) mainComponent=root.id;
    }
    return {city, region, grid, mainComponent, costs:new Float64Array(vertices.size), previous:new Array(vertices.size)};
  }

  function nearest(point,component) {
    const cx=cell(point.x), cy=cell(point.y);
    let best;
    for (let x=cx-1;x<=cx+1;x++) {
      for (let y=cy-1;y<=cy+1;y++) {
        for (const edge of graph.grid.get(x+','+y) || []) {
          const {a,dx,dy,meters} = edge;
          if (component!==undefined && a.component!==component) continue;
          const projection = ((point.x-a.x)*dx+(point.y-a.y)*dy)/(meters*meters);
          const t = Math.max(0, Math.min(1,projection));
          const px=a.x+dx*t, py=a.y+dy*t;
          const d2=(point.x-px)**2+(point.y-py)**2;
          if (d2<=10000 && (!best || d2<best.d2)) best={x:px,y:py,d2,edge};
        }
      }
    }
    return best;
  }

  // A building pin can be a few metres closer to an isolated courtyard
  // path than to the street. Try a short, explicitly estimated approach to
  // the city network in this case, without connecting unrelated paths.
  function streetAccess(point,near) {
    if (near.d2<1 || near.edge.a.component===graph.mainComponent) return near;
    const street=nearest(point,graph.mainComponent);
    return street && Math.sqrt(street.d2)<=Math.min(60,Math.sqrt(near.d2)+16) ? street : near;
  }

  // Binary min-heap for the A* frontier.
  function push(heap,item) {
    let i=heap.length;
    while (i) {
      const parent=(i-1)>>1;
      if (heap[parent].rank<=item.rank) break;
      heap[i]=heap[parent];
      i=parent;
    }
    heap[i]=item;
  }
  function pop(heap) {
    const first=heap[0], tail=heap.pop();
    if (!heap.length) return first;
    let i=0;
    while (2*i+1<heap.length) {
      let next=2*i+1;
      if (next+1<heap.length && heap[next+1].rank<heap[next].rank) next++;
      if (heap[next].rank>=tail.rank) break;
      heap[i]=heap[next];
      i=next;
    }
    heap[i]=tail;
    return first;
  }

  function search(start,end) {
    if (start.edge===end.edge) return [];
    const {costs,previous} = graph;
    costs.fill(Infinity);
    const heap=[];
    function offer(node,cost,parent) {
      if (cost>=costs[node.id]) return;
      costs[node.id]=cost;
      previous[node.id]=parent;
      push(heap,{node,cost,rank:cost+length(node,end)});
    }
    for (const node of [start.edge.a,start.edge.b]) offer(node,start.edge.weight*length(node,start),null);
    let finish, best=Infinity;
    while (heap.length) {
      const {node,cost,rank}=pop(heap);
      if (rank>=best) break;
      if (cost!==costs[node.id]) continue;
      if (node===end.edge.a || node===end.edge.b) {
        const total = cost+end.edge.weight*length(node,end);
        if (total<best) { finish=node; best=total; }
      }
      for (const edge of node.edges) {
        offer(edge.a===node ? edge.b : edge.a,cost+edge.meters*edge.weight,node);
      }
    }
    const nodes=[];
    for (let node=finish;node;node=previous[node.id]) nodes.push(node);
    return nodes.reverse();
  }

  function route(from,to) {
    const direct = distance(from,to);
    if (!Number.isFinite(direct)) return {shape:[],meters:Infinity,approximate:true,fallback:true};
    const first=[from.lat,from.lng], last=[to.lat,to.lng];
    if (direct<0.5) return {shape:[first,last],meters:0,approximate:false,fallback:false};
    const city=window.DobrichGeography, region=window.PocketRegion;
    if (!graph || graph.city!==city || graph.region!==region) graph=build(city,region);
    const origin=xy(from), destination=xy(to);
    let start=nearest(origin), end=nearest(destination);
    const disconnected=start && end && start.edge.a.component!==end.edge.a.component;
    if (disconnected && graph.mainComponent!==undefined) {
      start=streetAccess(origin,start);
      end=streetAccess(destination,end);
    }
    if (!start || !end || start.edge.a.component!==end.edge.a.component) {
      return {shape:[first,last],meters:Math.round(direct),approximate:true,fallback:true};
    }
    const shape=[first];
    let meters=0, previous=origin;
    for (const point of [start,...search(start,end),end]) {
      const step=length(previous,point);
      if (step<0.01 || length(point,destination)<0.01) continue;
      shape.push(coordinate(point));
      meters+=step;
      previous=point;
    }
    shape.push(last);
    meters+=length(previous,destination);
    return {shape,meters:Math.round(meters),approximate:disconnected || start.d2>35**2 || end.d2>35**2,fallback:false};
  }

  window.PocketWalk = {distance,route,routes:(from,targets) => targets.map(to=>route(from,to))};
})();
