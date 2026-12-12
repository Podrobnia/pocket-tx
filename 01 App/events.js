window.DobrichEvents = (function createEventDirectory() {
  const visit = 'https://visit.dobrich.bg/event/';
  const programme = 'https://www.dobrich.bg/bg/kulturen-kalendar/kulturen-kalendar-za-sedmitsata-07-dekemvri-13-dekemvri-2026-godina';
  const town = 'Municipality of Dobrich';
  const hall = {lat:43.567699,lng:27.824303,address:'Dobrich Concert Hall, 7 Nezavisimost St'};
  const oldTown = {lat:43.571320,lng:27.830013,address:'Old Dobrich ethnographic complex'};
  const mirror = {lat:43.567159,lng:27.826033,address:'Neli Bozhkova Mirror Hall, 5 Bulgaria St'};
  const artisanSource = visit+'stariya-dobrich-koledno-gradche/';
  const scheduled = [
    {id:'christmas-market-2026', name:'Dobrich Christmas Market', nativeName:'Коледен базар 2026', kind:'Seasonal market',
      lat:43.567037,lng:27.830801,address:'25-ti Septemvri Blvd, pedestrian zone',
      start:'2026-12-01T00:00:00+02:00', end:'2027-01-02T23:59:59+02:00', when:'Through 2 Jan',
      source:'https://www.dobrich.bg/bg/novini/obshtina-dobrich-organizira-koleden-bazar-2026',sourceLabel:town,
      description:'Browse the festive gift stalls along the pedestrian boulevard through 2 January. The pin marks the market area.', photo:'market'},
    {id:'anniversary-choir-2026', name:'125 Years of Dobrudzhanski Zvutsi', nativeName:'125 години Смесен хор „Добруджански звуци“', kind:'Choral concert', ...hall,
      start:'2026-12-11T18:00:00+02:00', end:'2026-12-11T19:30:00+02:00', source:visit+'yubileen-kontsert-125-godini-smesen-hor-dobrudzhanski-zvutsi/',
      description:'Dobrich’s mixed choir marks its 125th anniversary with guest soloists, violin, saxophone and percussion. Admission is free.', photo:'music'},
    {id:'old-dobrich-artisans-2026', name:'Old Dobrich Christmas Village', nativeName:'„Стария Добрич“ – Коледно градче', kind:'Craft workshops', ...oldTown,
      start:'2026-12-12T13:30:00+02:00', end:'2026-12-12T18:00:00+02:00', source:artisanSource,
      description:'Celebrate Artisans’ Day with candle making, embroidery, music and a traditional horo around the tree. Book the craft workshops in advance using the organizer’s listing.', photo:'market'},
    {id:'kose-bose-2026', name:'Kose Bose Puppet Show', nativeName:'Куклен спектакъл „Косе Босе“', kind:'Puppet theatre',
      lat:43.568016,lng:27.831043,address:'Dora Gabe State Puppet Theatre',
      start:'2026-12-13T11:00:00+02:00', end:null, source:programme,sourceLabel:town,
      description:'The Dora Gabe troupe performs Ran Bosilek’s Bulgarian folk tale with staging and set design by Leonard Capon.', photo:'theatre'},
    {id:'voiceroom-2026', name:'VoiceRoom Christmas Concert', nativeName:'Коледен концерт на Вокална школа VoiceRoom Nelly Gregory', kind:'Choral concert', ...mirror,
      start:'2026-12-13T13:00:00+02:00', end:'2026-12-13T14:30:00+02:00', source:visit+'koleden-kontsert-na-vokalna-shkola-voiceroom-nelly-gregory/',
      description:'Students of the VoiceRoom Nelly Gregory vocal school perform a Christmas programme led by Maria-Gabriela Ruseva. Admission is free.', photo:'music'},
    {id:'wind-orchestra-2026',name:'Wind Orchestra Christmas Concert',nativeName:'Коледен концерт на Духов оркестър – Добрич', kind:'Orchestral concert', ...hall,
      start:'2026-12-16T18:00:00+02:00',end:'2026-12-16T19:30:00+02:00',source:visit+'koleden-kontsert-na-duhov-orkestar-dobrich-solist-svetoslav-todorov-piano/',
      description:'Pianist Svetoslav Todorov joins Dobrich’s wind orchestra for a festive concert featuring Gershwin’s Rhapsody in Blue. Tickets are available at the concert hall.',photo:'music'},
    {id:'children-choir-2026', name:'Children’s Choir Christmas Concert', nativeName:'Коледен концерт на Детски хор „Маестро Захари Медникаров“',kind:'Choral concert',...mirror,
      start:'2026-12-17T18:00:00+02:00',end:'2026-12-17T19:30:00+02:00',source:visit+'koleden-kontsert-na-detski-hor-maestro-zahari-mednikarov/',
      description:'The Maestro Zahari Mednikarov children’s choir gives its annual Christmas concert at Mirror Hall. Admission is free.',photo:'music'},
    {id:'old-dobrich-crafts-2026',name:'Christmas Craft Afternoon',nativeName:'Занаятчийски работилници',kind:'Craft workshops',...oldTown,
      start:'2026-12-19T14:30:00+02:00',end:'2026-12-19T16:30:00+02:00',source:artisanSource,
      description:'Try working with leather, wool or wax at the Old Dobrich Christmas Village. Advance registration is required for the workshops.',photo:'market'}
  ];
  const dateLabel = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Sofia',day:'numeric',month:'short'});
  const curated = scheduled.map(p=>({...p,category:'events',when:p.when||dateLabel.format(new Date(p.start)),sourceLabel:p.sourceLabel||'Visit Dobrich',image:'assets/photos/'+p.photo+'.jpg'}));
  const key = 'dobrich-atlas:calendar:v1';
  const programmeTitles = {
    'visit-3603': 'Christmas Charity Concert',
    'visit-3536': 'In the Footsteps of Tradition',
    'visit-3525': 'Christmas Carols with Sinfonietta Shumen',
    'visit-3548': 'Dobrudzha Folk Ensemble Christmas Concert'
  };
  let online = [];
  function valid(p) {
    return p && typeof p.id==='string' && typeof p.name==='string' && p.category==='events' &&
      Number.isFinite(p.lat) && Number.isFinite(p.lng) && Number.isFinite(Date.parse(p.start)) &&
      typeof p.source==='string' && p.source.startsWith('https://');
  }
  try {
    const cached = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(cached)) online=cached.filter(valid);
  } catch {}
  function current() {
    const now = Date.now();
    const remaining = new Map(online.map(p=>[p.source.replace(/\/$/,''),p]));
    const merged = curated.map(place=>{
      // A single-event programme can change its date or venue after publication.
      // Keep the guide's stable bookmark ID and translation when updating it.
      const source = place.source.replace(/\/$/,'');
      const fresh = remaining.get(source);
      if (!fresh || place.source === artisanSource || place.source === programme) return place;
      remaining.delete(source);
      return {...place, start:fresh.start, end:fresh.end, when:fresh.when, lat:fresh.lat, lng:fresh.lng, address:fresh.address};
    });
    for (const p of remaining.values()) {
      merged.push(programmeTitles[p.id] ? {...p,nativeName:p.name,name:programmeTitles[p.id]} : p);
    }
    return merged.filter(p=>{
      // When the programme gives only a start time, stop advertising it once it starts.
      return (Date.parse(p.end) || Date.parse(p.start)) >= now;
    }).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
  }
  async function refresh() {
    if (location.protocol==='file:') return current();
    try {
      const response=await fetch('./api/events',{signal:AbortSignal.timeout(18000),cache:'no-store'});
      if (!response.ok) return current();
      const result=await response.json();
      const records=Array.isArray(result) ? result : result.events;
      if (Array.isArray(records)) {
        online=records.filter(valid);
        try { localStorage.setItem(key,JSON.stringify(online)); } catch {}
      }
    } catch {}
    return current();
  }
  return {current,refresh};
})();
