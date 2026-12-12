/* A local, north-up vector map. Coordinates are expressed in metres around central Dobrich. */
(() => {
  const scaleX = 80630;
  const scaleY = 111110;
  const home = { lat: 43.56705, lng: 27.82805 };
  const extent = { west: 27.744, east: 27.885, south: 43.492, north: 43.616 };
  const project = (lat, lng) => [(lng - 27.830) * scaleX, (43.568 - lat) * scaleY];
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const mapDataUrl = new URL('assets/map/dobrich.js', document.currentScript.src);
  if (!window.DobrichGeography) {
    const script = document.createElement('script');
    script.src = mapDataUrl;
    document.head.appendChild(script);
  }
  const landmarks = [
    ['St. George’s Park', 'Парк „Свети Георги“', 43.5629, 27.82662, 'park'],
    ['Svoboda Square', 'пл. „Свобода“', 43.56934, 27.82967, 'place'],
    ['Art Gallery', 'Художествена галерия', 43.56835, 27.82650, 'place'],
    ['Holy Trinity Church', 'Храм „Света Троица“', 43.56822, 27.82061, 'place'],
    ['Summer Theatre', 'Летен театър', 43.56333, 27.82729, 'place'],
    ['St. George’s Church', 'Храм „Свети Георги“', 43.56616, 27.83203, 'place'],
    ['St. Dimitar Park', 'Парк „Свети Димитър“', 43.56994, 27.84398, 'park']
  ];
  const fills = [
    ['industrial','#eae7e2','#292c34'], ['campus','#eae7e4','#303040'],
    ['park','#c5d9bb','#294337'], ['grass','#cfe1c5','#31483c'],
    ['forest','#b6d0ad','#233f32'], ['pitch','#bcd5b8','#3a5443'], ['parking','#e7e5df','#2f343d'],
    ['pedestrianArea','#efe4d4','#454047'], ['building','#ddd9d2','#373a46'], ['water','#accfd7','#284958']
  ];
  // Draw the wider road casings before the narrower street surfaces.
  const strokes = [
    ['stream','#a9cbd1','#3d6572',4,1.5], ['path','#fafaf2','#46534c',2,1.0],
    ['rail','#c7c3bb','#696774',3,1.5], ['service','#fffdf8','#464957',4.5,1.8],
    ['street','#d5d0c7','#262a34',10.7,3.8], ['avenue','#d1c9bc','#302f39',13.5,5],
    ['major','#d0bfa1','#403b3a',17.5,6.8], ['street','#fffefb','#515561',8.8,3],
    ['avenue','#fffaf0','#62616c',11,4.2], ['major','#f5e1b5','#8c7558',14.8,5.3],
    ['pedestrian','#fff7e7','#65606b',9.5,3]
  ];
  const palettes = {
    light: {base:'#efece5', halo:'rgba(251,249,242,.85)', city:'#756c79', district:'#796f7c',
      place:'#706778', park:'#466b4d', major:'#786952', street:'#756e69'},
    dark: {base:'#252932', halo:'rgba(31,35,43,.94)', city:'#e0d5ec', district:'#c9bdd3',
      place:'#cfbfd7', park:'#b2d8af', major:'#e5d4b8', street:'#c1c4cf'}
  };
  const t = (en, bg) => window.PocketI18n?.t(en, bg) ?? en;
  function create(container, options = {}) {
    const canvas = document.createElement('canvas');
    const markers = document.createElement('div');
    const vehicleLayer = document.createElement('div');
    const positionDot = document.createElement('span');
    positionDot.className = 'dm-location';
    positionDot.hidden = true;
    positionDot.setAttribute('role','img');
    const attribution = document.createElement('a');
    container.classList.add('dobrich-map');
    container.tabIndex = 0;
    container.setAttribute('role','region');
    canvas.setAttribute('aria-hidden','true');
    markers.className = 'dm-markers';
    vehicleLayer.className = 'dm-vehicles';
    attribution.className = 'dm-attribution';
    attribution.href = 'https://www.openstreetmap.org/copyright';
    attribution.target = '_blank';
    attribution.rel = 'noopener noreferrer';
    container.append(canvas,markers,vehicleLayer,positionDot,attribution);
    let picked = null, pinMarker;
    if (options.onPick) {
      container.classList.add('dm-picking');
      pinMarker = document.createElement('span');
      pinMarker.className = 'dm-picked';
      pinMarker.setAttribute('aria-hidden','true');
      pinMarker.hidden = true;
      container.append(pinMarker);
    }
    const ctx = canvas.getContext('2d');
    const labelFamily = getComputedStyle(canvas).fontFamily;
    const points = new Map(), pointers = new Map();
    const touch = window.matchMedia('(pointer: coarse)');
    const vehiclePins = new Map();
    const motion = window.PocketBusMotion;
    const shapeCache = new WeakMap();
    let vehicleFrame = 0;
    let pins = [], places = [], routeLines = [], journey = [], position = null;
    let regionPaths = null, coreBox = null, pinBand = null;
    let deferredFit = null;
    const [west, north] = project(extent.north, extent.west);
    const [east, south] = project(extent.south, extent.east);
    let [cx, cy] = project(home.lat, home.lng);
    let width = 0, height = 0, resolution = 1, zoom = 1, frame = 0, baseScale = 0.4;
    let selected = null, paths = null, drag = null;
    let dark = false, palette = palettes.light, streetNames = {};
    const pixels = () => baseScale * zoom;
    const screen = (x,y) => [(x-cx)*pixels()+width/2,(y-cy)*pixels()+height/2];
    function setPin(point) {
      if (!pinMarker) return;
      picked = point ? project(point.lat,point.lng) : null;
      pinMarker.hidden = true;
      repaint();
    }
    function pick(x=width/2,y=height/2) {
      if (!width || !height || !options.onPick) return;
      const wx = cx+(x-width/2)/pixels(), wy = cy+(y-height/2)/pixels();
      if (wx<west || wx>east || wy<north || wy>south) {
        options.onPick(null);
        return;
      }
      options.onPick({lat:Number((43.568-wy/scaleY).toFixed(6)),lng:Number((27.830+wx/scaleX).toFixed(6))});
    }
    function constrain() {
      const marginX = Math.min((east-west)/2,width/(2*pixels()));
      const marginY = Math.min((south-north)/2,height/(2*pixels()));
      cx=clamp(cx,west+marginX,east-marginX);
      cy=clamp(cy,north+marginY,south-marginY);
    }
    function repaint() {
      if (!frame) frame=requestAnimationFrame(draw);
    }
    function fitCanvas() {
      const box = container.getBoundingClientRect();
      width=Math.round(box.width); height=Math.round(box.height);
      if (!width || !height) return;
      baseScale=Math.min(width/1220,height/1250);
      resolution=Math.min(devicePixelRatio||1,2);
      canvas.width=Math.round(width*resolution);
      canvas.height=Math.round(height*resolution);
      if (deferredFit) {
        const coordinates = deferredFit;
        deferredFit = null;
        fitPoints(coordinates);
      } else {
        constrain(); repaint();
      }
    }
    const compilePaths = data => Object.fromEntries(
      Object.entries(data.paths).map(([name,d]) => [name, new Path2D(d)])
    );
    function loadPaths() {
      if (!regionPaths && window.PocketRegion) regionPaths = compilePaths(window.PocketRegion);
      if (!paths && window.DobrichGeography) {
        paths = compilePaths(window.DobrichGeography);
        const b = window.DobrichGeography.bounds;
        coreBox = [...project(b.maxlat, b.minlon), ...project(b.minlat, b.maxlon)];
      }
      repaint();
    }
    function drawGeography(layers) {
      for (const [layer,day,night] of fills) {
        if (!layers[layer]) continue;
        ctx.fillStyle=dark ? night : day; ctx.fill(layers[layer]);
      }
      const detail = Math.min(1, Math.max(.25, zoom * 1.65));
      ctx.lineJoin='round'; ctx.lineCap='round';
      for (const [name,day,night,metres,minimum] of strokes) {
        if (!layers[name]) continue;
        ctx.strokeStyle=dark ? night : day;
        ctx.lineWidth=Math.max(metres,minimum*detail/pixels());
        ctx.stroke(layers[name]);
      }
    }
    function compileLines(lines) {
      const compiled = [];
      for (const line of Array.isArray(lines) ? lines : []) {
        if (!Array.isArray(line?.shape)) continue;
        const path = new Path2D();
        let start = true, hasSegment = false, first, last;
        for (const pair of line.shape) {
          if (!Array.isArray(pair) || !pair.every(Number.isFinite) || pair.length !== 2) {
            start = true; continue;
          }
          const [x,y] = project(pair[0],pair[1]);
          first ||= [x,y];
          last = [x,y];
          if (start) path.moveTo(x,y);
          else { path.lineTo(x,y); hasSegment = true; }
          start = false;
        }
        if (hasSegment) compiled.push({path, first, last, walk:!!line.walk, color: line.color || '#366f9c', selected: !!line.selected});
      }
      return compiled;
    }
    function setLines(lines = []) {
      routeLines = compileLines(lines);
      routeLines.sort((a,b) => Number(a.selected) - Number(b.selected));
      repaint();
    }
    function setJourney(lines = []) {
      if (journey.length) deferredFit = null;
      journey = compileLines(lines);
      container.classList.toggle('dm-routing', !!journey.length);
      repaint();
    }
    function drawJourney(scale) {
      ctx.lineJoin = ctx.lineCap = 'round';
      for (const line of journey) {
        ctx.setLineDash(line.walk ? [4/scale, 8/scale] : []);
        ctx.strokeStyle = dark ? '#141823' : '#fff';
        ctx.lineWidth = (line.walk ? 7 : 9)/scale;
        ctx.stroke(line.path);
        ctx.strokeStyle = dark ? 'color-mix(in srgb,' + line.color + ' 64%, white)' : line.color;
        ctx.lineWidth = (line.walk ? 4 : 5.5)/scale;
        ctx.stroke(line.path);
      }
      ctx.setLineDash([]);
      for (const [i,line] of journey.entries()) {
        const ends = i ? [line.last] : [line.first, line.last];
        for (const point of ends) {
          const start = point === journey[0].first, finish = point === journey.at(-1).last;
          ctx.beginPath();
          ctx.arc(...point, (start || finish ? 7 : 4.5)/scale, 0, Math.PI*2);
          ctx.fillStyle = start ? '#197e68' : finish ? '#d23d51' : '#fff';
          ctx.fill();
          ctx.strokeStyle = start || finish ? '#fff' : line.color;
          ctx.lineWidth = 2.5/scale;
          ctx.stroke();
        }
      }
    }
    function setLocation(point, follow = false) {
      if (!point) { position = null; positionDot.hidden = true; repaint(); return true; }
      const {lat,lng,accuracy} = point;
      if (![lat,lng,accuracy].every(Number.isFinite) || lat < extent.south || lat > extent.north ||
          lng < extent.west || lng > extent.east || accuracy < 0) return false;
      const [x,y] = project(lat,lng);
      position = {x,y,accuracy,follow};
      if (follow) {
        cx=x; cy=y;
        deferredFit=null;
        zoom=Math.max(1.35,zoom);
        constrain();
      }
      repaint();
      return true;
    }
    function drawLocation(scale) {
      const [x,y] = screen(position.x,position.y);
      positionDot.hidden = x<0 || y<0 || x>width || y>height;
      positionDot.style.left = x+'px';
      positionDot.style.top = y+'px';
      if (positionDot.hidden) return;
      ctx.fillStyle = '#1e88ff22';
      ctx.strokeStyle = '#2381ec8a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x,y,position.accuracy*scale,0,Math.PI*2);
      ctx.fill();
      ctx.stroke();
    }
    function releaseFollow() {
      if (position?.follow) {
        position.follow = false;
        container.dispatchEvent(new Event('map-pan'));
      }
    }
    function drawRoutes(scale) {
      ctx.lineJoin='round'; ctx.lineCap='round';
      for (const route of routeLines) {
        ctx.globalAlpha=route.selected ? .96 : dark ? .8 : .55;
        if (route.selected) {
          ctx.strokeStyle=dark ? '#171a22' : '#fff'; ctx.lineWidth=7/scale; ctx.stroke(route.path);
        }
        ctx.strokeStyle=route.color;
        if (dark) ctx.strokeStyle='color-mix(in srgb,'+route.color+' 55%, #ece6f1)';
        ctx.lineWidth=(route.selected ? 4.5 : 2.5)/scale;
        ctx.stroke(route.path);
      }
      ctx.globalAlpha=1;
    }
    function draw() {
      frame=0;
      if (!width || !height) return;
      const scale=pixels();
      ctx.setTransform(resolution,0,0,resolution,0,0);
      ctx.fillStyle=palette.base; ctx.fillRect(0,0,width,height);
      ctx.save();
      ctx.translate(width/2-cx*scale,height/2-cy*scale); ctx.scale(scale,scale);
      const withinCore = coreBox && cx-width/(2*scale)>=coreBox[0] && cy-height/(2*scale)>=coreBox[1] &&
        cx+width/(2*scale)<=coreBox[2] && cy+height/(2*scale)<=coreBox[3];
      if (regionPaths && !withinCore) drawGeography(regionPaths);
      const showsCore = coreBox && cx+width/(2*scale)>=coreBox[0] && cy+height/(2*scale)>=coreBox[1] &&
        cx-width/(2*scale)<=coreBox[2] && cy-height/(2*scale)<=coreBox[3];
      if (paths && showsCore) {
        ctx.save();
        ctx.beginPath(); ctx.rect(coreBox[0],coreBox[1],coreBox[2]-coreBox[0],coreBox[3]-coreBox[1]); ctx.clip();
        ctx.fillStyle=palette.base; ctx.fillRect(coreBox[0],coreBox[1],coreBox[2]-coreBox[0],coreBox[3]-coreBox[1]);
        drawGeography(paths); ctx.restore();
      }
      if (journey.length) drawJourney(scale);
      else drawRoutes(scale);
      ctx.restore();
      if (scaleBand()!==pinBand) rebuildPins();
      const obstacles = journey.length ? [] : positionMarkers();
      if (!journey.length) positionVehicles(obstacles);
      function reserve(x, y) {
        const [sx,sy]=screen(x,y);
        obstacles.push([sx-12,sy-12,sx+12,sy+12]);
      }
      if (position) reserve(position.x,position.y);
      if (picked) {
        const [px,py]=screen(...picked);
        pinMarker.hidden=px<0 || px>width || py<0 || py>height;
        pinMarker.style.translate=px+'px '+py+'px';
        obstacles.push([px-16,py-40,px+16,py+4]);
      }
      if (journey.length) {
        reserve(...journey[0].first);
        for (const line of journey) reserve(...line.last);
      }
      if (paths || regionPaths) drawLabels(obstacles);
      if (position) drawLocation(scale);
    }
    function drawLabels(occupied) {
      if ('lang' in ctx) ctx.lang = document.documentElement.lang;
      function label(text,x,y,angle,face,size,color,padding=3) {
        ctx.font = `${face} ${size}px ${labelFamily}`;
        const span=ctx.measureText(text).width;
        const cos=Math.abs(Math.cos(angle)), sin=Math.abs(Math.sin(angle));
        const w=(span*cos+size*sin)/2+padding, tall=(size*cos+span*sin)/2+padding;
        if(x-w<2 || x+w>width-2 || y-tall<2 || y+tall>height-2) return false;
        const box=[x-w,y-tall,x+w,y+tall];
        if(occupied.some(b=>box[0]<b[2]&&box[2]>b[0]&&box[1]<b[3]&&box[3]>b[1])) return false;
        occupied.push(box);
        ctx.save();ctx.translate(x,y);ctx.rotate(angle);
        ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';
        ctx.strokeStyle=palette.halo;ctx.lineWidth=2.5;
        ctx.strokeText(text,0,0);ctx.fillStyle=color;ctx.fillText(text,0,0);ctx.restore();
        return true;
      }
      // Use the physical scale so a phone and a desktop distinguish the city
      // from its central neighbourhood at the same map detail.
      const cityOverview = pixels() < 0.12;
      if (cityOverview) {
        const [x,y] = screen(...project(43.5688397,27.8297415)); // OSM city node 31058173
        for (const [dx,dy] of [[0,0],[12,-22],[34,-16],[0,20],[-32,-22]]) {
          if (label(t('DOBRICH','ДОБРИЧ'),x+dx,y+dy,0,750,15,palette.city,5)) break;
        }
      }
      for (const district of window.PocketDistricts) {
        if (cityOverview && district.cityCentre) continue;
        const [x,y] = screen(...project(district.lat,district.lng));
        label(t(district.en,district.bg),x,y,0,720,12,palette.district,5);
      }
      for(const [english,bulgarian,lat,lng,kind] of landmarks) {
        const text=t(english,bulgarian);
        const [x,y]=screen(...project(lat,lng));
        if(kind==='park') label(text,x,y,0,'italic 600',13,palette.park,3);
        if(kind==='place' && zoom>=1.13) label(text,x,y,0,580,11,palette.place,3);
      }
      const drawn = new Map();
      const labelSets = [window.DobrichGeography?.streets,window.PocketRegion?.streets];
      for(const streets of labelSets) for(const [name,wx,wy,degrees,length,rank] of streets || []) {
        if(streets === window.PocketRegion?.streets && coreBox &&
          wx>=coreBox[0] && wy>=coreBox[1] && wx<=coreBox[2] && wy<=coreBox[3]) continue;
        if(rank===1 && zoom < 0.74) continue;
        const [x,y]=screen(wx,wy);
        if(x<0||y<0||x>width||y>height) continue;
        const text=streetNames[name] || name;
        const size=rank===3?11.5:rank===2?10.75:10;
        if(length*pixels()<Math.max(33,text.length*size*0.52)) continue;
        if((drawn.get(text)||[]).some(([px,py])=>Math.hypot(x-px,y-py)<310)) continue;
        if (label(text,x,y,degrees*Math.PI/180,550,size,rank===3?palette.major:palette.street,rank===1?10:5)) {
          if(!drawn.has(text)) drawn.set(text,[]);
          drawn.get(text).push([x,y]);
        }
      }
    }
    function positionMarkers() {
      const occupied=[], laid=[];
      for (const p of pins) {
        const [originalX,originalY]=screen(p.x,p.y);
        if (originalX < -50 || originalY < -50 || originalX > width+50 || originalY > height+50) {
          p.button.hidden=true; continue;
        }
        const radius=touch.matches ? 22 : p.transport ? 10 : 14.5;
        const offset=p.transport ? 0 : touch.matches ? 18 : 14;
        let x=originalX, y=originalY-offset;
        // Nearby venues and simultaneous events get separate clickable targets.
        for(let i=0; i<24 && laid.some(([a,b,r])=>Math.hypot(a-x,b-y)<radius+r);i++) {
          const angle=i*2.39996, shift=8*Math.sqrt(i+1);
          x=originalX+shift*Math.cos(angle); y=originalY-offset+shift*Math.sin(angle);
        }
        const visible=x>-20 && y>-20 && x<width+20 && y<height+20;
        p.button.hidden=!visible;
        if (!visible) continue;
        p.button.style.left=x+'px'; p.button.style.top=y+'px';
        laid.push([x,y,radius]); occupied.push([x-radius-2,y-radius-2,x+radius+2,y+radius+2]);
      }
      return occupied;
    }
    // Keep groups stable through a pan. Zooming in separates nearby touch targets.
    const scaleBand = () => Math.floor(Math.log2(pixels()) * 3);
    function rebuildPins() {
      points.clear(); pins=[]; markers.replaceChildren();
      pinBand = scaleBand();
      const bucketScale = 2 ** (pinBand / 3);
      const groupDistance = Math.max(8, (touch.matches ? 44 : 34)/bucketScale);
      for(const p of places) {
        if(!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
        const [x,y]=project(p.lat,p.lng);
        const transport=p.category==='bus' || p.category==='rail';
        const venue=touch.matches && !transport && p.category!=='events';
        const distance=p.category==='events' ? 10 : transport || venue ? groupDistance : 0;
        let pin=distance && pins.find(q=>{
          if (venue ? !q.venue : q.category!==p.category) return false;
          if (venue && (p.id===selected || q.places[0].id===selected)) return false;
          return Math.hypot(q.anchorX-x,q.anchorY-y)<distance;
        });
        if(!pin) {
          pin={x,y,anchorX:x,anchorY:y,category:p.category,transport,venue,places:[]};
          pins.push(pin);
        }
        pin.places.push(p); points.set(p.id,pin);
        if(transport || venue) {
          pin.x+=(x-pin.x)/pin.places.length;
          pin.y+=(y-pin.y)/pin.places.length;
        }
      }
      pins.sort((a,b)=>Number(a.transport)-Number(b.transport));
      for (const pin of pins) {
        const p=pin.places[0];
        const button=document.createElement('button');
        const iconName={coffee:'coffee',food:'burger',restaurant:'restaurant',events:'calendar',bus:'bus',rail:'rail',
          nightlife:'nightlife',sights:'sights',youth:'youth',fitness:'fitness'}[p.category]||'pin';
        button.type='button';button.className='dm-pin dm-'+p.category;
        if(pin.transport) button.classList.add('dm-transport');
        button.title=p.name;button.setAttribute('aria-label',p.name);
        button.dataset.placeId=p.id;
        button.innerHTML=window.AtlasIcon(iconName);
        if(pin.places.length>1) {
          const descriptions={
            rail:t(' railway stations near ',' жп гари в близост до ')+p.name,
            bus:t(' bus stops near ',' автобусни спирки в близост до ')+p.name,
            events:t(' events at ',' събития в ')+p.address
          };
          const count=pin.places.length+(descriptions[p.category] || t(' places near ',' места в близост до ')+p.name);
          if (pin.places.some(place=>place.category!==p.category)) button.classList.add('dm-mixed');
          button.title=count; button.setAttribute('aria-label',count);
          button.setAttribute('aria-haspopup','dialog');
          button.classList.add('dm-group');
          const badge=document.createElement('span');
          badge.className='dm-count'; badge.setAttribute('aria-hidden','true');
          badge.textContent=String(pin.places.length);button.append(badge);
          button.addEventListener('click',()=>options.onGroup?.(pin.places.map(place=>place.id)));
        } else button.addEventListener('click',()=>options.onSelect?.(p.id));
        pin.button=button; markers.append(button);
      }
      points.get(selected)?.button.classList.add('dm-selected');
    }
    function setPlaces(list) {
      places=list;
      rebuildPins();
      if(!position?.follow && !journey.length && width && height && pins.length && pins.every(pin=>{
        const [x,y]=screen(pin.x,pin.y);
        return x<18 || y<30 || x>width-18 || y>height-18;
      })) {
        const place=pins[0].places[0];
        flyTo(place.lat,place.lng);
      }
      repaint();
    }
    function motionPaths(shapes) {
      return shapes.flatMap(shape => {
        if (!shapeCache.has(shape)) shapeCache.set(shape,motion.compilePaths([shape.map(([lat,lng]) => project(lat,lng))]));
        return shapeCache.get(shape);
      });
    }
    function setVehicles(list = []) {
      if (!vehiclePins.size && !list.length) return false;
      const current = new Set();
      const now = Date.now();
      let moving = false;
      for (const vehicle of list) {
        if (vehicle?.id == null || !Number.isFinite(vehicle.lat) || !Number.isFinite(vehicle.lng)) continue;
        const id = String(vehicle.id);
        const route = String(vehicle.routeId ?? '');
        current.add(id);
        let pin = vehiclePins.get(id);
        // Keep the same node between GPS reports so updates preserve keyboard focus.
        if (!pin) {
          const node = document.createElement('button');
          node.dataset.vehicleId = id;
          node.type = 'button';
          node.setAttribute('aria-controls','transit-selected-bus');
          node.className = 'dm-vehicle';
          node.hidden = true;
          node.innerHTML = window.AtlasIcon('bus');
          const label = document.createElement('span');
          const eta = document.createElement('span');
          eta.className = 'dm-vehicle-eta';
          node.append(label,eta);
          vehicleLayer.append(node);
          pin = {node, label, eta};
          vehiclePins.set(id,pin);
        }
        const [x,y] = project(vehicle.lat,vehicle.lng);
        const fix = {x,y,time:Date.parse(vehicle.updatedAt),routeId:route, status:vehicle.status,
          speedMps:vehicle.speedMps, bearing:vehicle.bearing, direction:vehicle.direction, forward:vehicle.forward,
          suspended:vehicle.suspended};
        const previous = vehicle.previousFix;
        if (previous && Number.isFinite(previous.lat) && Number.isFinite(previous.lng)) {
          const [px,py] = project(previous.lat,previous.lng);
          fix.previousFix = {x:px,y:py,time:Date.parse(previous.updatedAt)};
        }
        pin.motion = motion.update(pin.motion,fix,motionPaths(vehicle.shapes || []),now);
        if (pin.motion.until > now) moving = true;
        pin.label.textContent = vehicle.routeLabel ?? route;
        pin.eta.textContent = vehicle.arrival?.markerEta || '';
        pin.node.style.setProperty('--vehicle-color', /^#[\da-f]{6}$/i.test(vehicle.color) ? vehicle.color : '#376d97');
        const title = vehicle.title || t('Bus','Автобус') + (route ? ' ' + route : '');
        pin.node.title = title;
        pin.node.setAttribute('aria-expanded',String(Boolean(vehicle.selected)));
        const opensRoute = route && vehicle.directionIndex >= 0;
        pin.node.setAttribute('aria-label', opensRoute ? title + ' · ' + t('View route','Вижте маршрута') : title);
        if (opensRoute) {
          pin.node.dataset.route = route;
          pin.node.dataset.routeDirection = String(vehicle.directionIndex);
        } else {
          delete pin.node.dataset.route;
          delete pin.node.dataset.routeDirection;
        }
      }
      for (const [id,pin] of vehiclePins) {
        if (current.has(id)) continue;
        pin.node.remove();
        vehiclePins.delete(id);
      }
      if (!moving && vehicleFrame) { cancelAnimationFrame(vehicleFrame); vehicleFrame = 0; }
      repaint();
      return moving;
    }
    function positionVehicles(obstacles) {
      if (journey.length) return;
      const now = Date.now();
      let moving = false;
      for (const pin of vehiclePins.values()) {
        const [x,y] = screen(...motion.sample(pin.motion,now));
        if (pin.motion.until > now) moving = true;
        pin.node.hidden = x < -25 || x > width+25 || y < 0 || y > height+36;
        if (pin.node.hidden) continue;
        pin.node.style.translate = x+'px '+y+'px';
        const halfWidth = pin.eta.textContent ? 47 : 25;
        obstacles?.push([x-halfWidth,y-36,x+halfWidth,y+4]);
      }
      // Move only the DOM pins between fixes. The streets and labels stay on the canvas.
      if (moving && width && height && !document.hidden && !vehicleFrame) {
        vehicleFrame = requestAnimationFrame(() => { vehicleFrame = 0; positionVehicles(); });
      }
    }
    function fitVehicles(id) {
      const now = Date.now();
      const pins = id === undefined ? vehiclePins.values() : [vehiclePins.get(id)].filter(Boolean);
      fitPoints(Array.from(pins,pin => {
        const [x,y] = motion.sample(pin.motion,now);
        return [43.568-y/scaleY,27.830+x/scaleX];
      }));
    }
    function select(id,config={}) {
      points.get(selected)?.button.classList.remove('dm-selected');
      const expand=points.get(id)?.venue && points.get(id).places.length>1;
      selected=id;
      if (expand) { rebuildPins(); repaint(); }
      const p=points.get(id);
      p?.button.classList.add('dm-selected');
      const place=p?.places.find(item=>item.id===id);
      if(place && config.pan!==false) flyTo(place.lat,place.lng);
    }
    function flyTo(lat,lng) {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      releaseFollow();
      deferredFit=null;
      [cx,cy]=project(lat,lng); zoom=Math.max(1.35,zoom);
      constrain(); repaint();
    }
    const minimumZoom = () => .84*Math.min(width/(east-west),height/(south-north))/baseScale;
    function fitPoints(coordinates) {
      if (!Array.isArray(coordinates) || !coordinates.length) return;
      releaseFollow();
      // Entering a journey can expand the panel before ResizeObserver fires.
      if ((journey.length || options.onPick) && (width !== container.clientWidth || height !== container.clientHeight)) {
        deferredFit = null;
        fitCanvas();
      }
      if (!width || !height || !container.clientWidth) { deferredFit=coordinates; return; }
      let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
      for (const pair of coordinates) {
        if(!Array.isArray(pair) || pair.length!==2 || !pair.every(Number.isFinite)) continue;
        const [x,y]=project(pair[0],pair[1]);
        left=Math.min(left,x); top=Math.min(top,y);
        right=Math.max(right,x); bottom=Math.max(bottom,y);
      }
      if (!Number.isFinite(left)) return;
      if (left===right && top===bottom) {
        flyTo(43.568-top/scaleY,27.830+left/scaleX);
        return;
      }
      const pad=Math.min(48,width*.1,height*.12);
      // Leave room for the floating search field and the right-hand controls.
      const {search,fullscreenButton}=options;
      const topPad=journey.length ? Math.min(125,height*.36) :
        search?.offsetHeight ? Math.min(height*.32,search.offsetTop+search.offsetHeight+40) : pad;
      const bottomPad=journey.length ? Math.min(85,height*.24) : pad;
      const rightPad=fullscreenButton?.offsetWidth ? width-fullscreenButton.offsetLeft+24 :
        journey.length ? Math.min(80,width*.25) : pad;
      const targetScale=Math.min((width-pad-rightPad)/Math.max(1,right-left),
        (height-topPad-bottomPad)/Math.max(1,bottom-top));
      zoom=clamp(targetScale/baseScale,minimumZoom(),4.8);
      cx=(left+right)/2+(rightPad-pad)/(2*pixels());
      cy=(top+bottom)/2+(bottomPad-topPad)/(2*pixels());
      constrain(); repaint();
    }
    function zoomAt(factor,x=width/2,y=height/2) {
      const old=pixels();
      zoom=clamp(zoom*factor,minimumZoom(),4.8);
      cx+=(x-width/2)*(1/old-1/pixels());
      cy+=(y-height/2)*(1/old-1/pixels());
      constrain(); repaint();
    }
    function reset() { releaseFollow(); deferredFit=null;[cx,cy]=project(home.lat,home.lng); zoom=1;constrain();repaint(); }
    function relative(e) {
      const box=container.getBoundingClientRect();
      return [e.clientX-box.left,e.clientY-box.top];
    }
    function gesture() {
      const [a,b]=pointers.values();
      if(!a)return null;
      return b?[(a[0]+b[0])/2,(a[1]+b[1])/2,Math.hypot(a[0]-b[0],a[1]-b[1])]:[...a,0];
    }
    let moved=false;
    function startDrag() {
      releaseFollow();
      moved=true;
      // The marker layer can be rebuilt during a pinch. Keep the gesture on the map.
      for (const id of pointers.keys()) container.setPointerCapture(id);
      container.classList.add('dm-moving');
    }
    container.addEventListener('pointerdown', e=>{
      if(e.button!==0 || e.target.closest('a')) return;
      if(!pointers.size) moved=false;
      pointers.set(e.pointerId,relative(e));
      drag=gesture();
      if(pointers.size>1) startDrag();
      else (e.target.closest('button') || canvas).setPointerCapture(e.pointerId);
    });
    container.addEventListener('pointermove', e=>{
      if(!pointers.has(e.pointerId))return;
      pointers.set(e.pointerId,relative(e));
      const next=gesture();
      if(!moved) {
        const threshold=e.pointerType==='touch' ? 7 : 3;
        if(Math.hypot(next[0]-drag[0],next[1]-drag[1])<threshold) return;
        startDrag();
      }
      cx-=(next[0]-drag[0])/pixels(); cy-=(next[1]-drag[1])/pixels();
      if(next[2]&&drag[2]) zoomAt(next[2]/drag[2],next[0],next[1]);
      constrain(); repaint(); drag=next;
    });
    function release(e) {
      if(!pointers.delete(e.pointerId))return;
      drag=gesture();
      if(!drag) container.classList.remove('dm-moving');
    }
    container.addEventListener('pointerup', release);
    container.addEventListener('pointercancel', release);
    container.addEventListener('lostpointercapture', e=>{
      if (!container.hasPointerCapture(e.pointerId)) release(e);
    });
    container.addEventListener('click', e=>{
      if(moved && e.detail && !e.target.closest('a')) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },true);
    container.addEventListener('wheel',e=>{
      releaseFollow();
      e.preventDefault(); zoomAt(Math.exp(-clamp(e.deltaY,-150,150)*0.0025),...relative(e));
    },{passive:false});
    // Click runs after drag / pinch suppression, so moving the map leaves a pin in place.
    if (options.onPick) canvas.addEventListener('click',e=>{
      if (e.button===0 && e.detail<=1) pick(...relative(e));
    });
    canvas.addEventListener('dblclick',e=>{releaseFollow(); zoomAt(1.5,...relative(e));});
    container.addEventListener('keydown',e=>{
      if(e.target!==container) return;
      if(options.onPick && (e.key==='Enter'||e.key===' ')) pick();
      else if(e.key==='+'||e.key==='=') zoomAt(1.35);
      else if(e.key==='-') zoomAt(1/1.35);
      else if(e.key==='Home') reset();
      else if(e.key==='ArrowRight') cx+=75/pixels();
      else if(e.key==='ArrowLeft') cx-=75/pixels();
      else if(e.key==='ArrowUp') cy-=75/pixels();
      else if(e.key==='ArrowDown') cy+=75/pixels();
      else return;
      if(e.key.startsWith('Arrow')) releaseFollow();
      e.preventDefault();constrain();repaint();
    });
    function updatePreferences() {
      dark=document.documentElement.dataset.theme==='dark';
      palette=dark ? palettes.dark : palettes.light;
      streetNames=window.PocketStreetNames?.[window.PocketI18n?.lang || 'en'] || {};
      attribution.textContent=t('© OpenStreetMap contributors','© Сътрудници на OpenStreetMap');
      positionDot.setAttribute('aria-label',t('My location','Моето местоположение'));
      container.setAttribute('aria-label',t('Interactive map of Dobrich','Интерактивна карта на Добрич'));
      rebuildPins(); repaint();
    }
    window.addEventListener('pocket-preferences',updatePreferences);
    touch.addEventListener('change',()=>{rebuildPins(); repaint();});
    // Remeasure labels after the active language's webfont subset becomes available.
    document.fonts?.addEventListener('loadingdone',repaint);
    updatePreferences();
    new ResizeObserver(fitCanvas).observe(container);
    window.addEventListener('dobrich-geography-ready',loadPaths,{once:true});
    fitCanvas();loadPaths();
    return {setPlaces,setLines,setJourney,setLocation,setPin,setVehicles,fitVehicles,fitPoints,select,zoomIn:()=>zoomAt(1.35),zoomOut:()=>zoomAt(1/1.35),reset,flyTo};
  }
  window.DobrichMap={create};
})();

