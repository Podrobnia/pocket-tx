// Dobrich bus network and scheduled departures in Europe/Sofia.
window.PocketTransit = (function createTransitDirectory(feed) {
  'use strict';
  const municipality = 'https://www.dobrich.bg/bg/transportni-komunikatsii/obshtinska-transportna-shema/';
  const publisher = 'https://gtfs.livetransport.eu/';
  const stopId = id => 'bus-stop-' + id;
  const alphabet = {
    а:'a', б:'b', в:'v', г:'g', д:'d', е:'e', ж:'zh', з:'z', и:'i', й:'y', к:'k', л:'l', м:'m', н:'n', о:'o',
    п:'p', р:'r', с:'s', т:'t', у:'u', ф:'f', х:'h', ц:'ts', ч:'ch', ш:'sh', щ:'sht', ъ:'a', ь:'y', ю:'yu', я:'ya'
  };
  function latin(name) {
    return name.replace(/ия(?=$|[^\p{L}])/giu,'ia').replace(/[а-я]/giu,letter=>{
      const value=alphabet[letter.toLowerCase()] ?? letter;
      return letter===letter.toLowerCase() ? value : value[0].toUpperCase()+value.slice(1);
    });
  }

  // Keep the original stop names for search and signage. Translate conventional
  // transport, street and landmark terms when displaying an English itinerary.
  const englishNames = new Map(Object.entries({
    '2-та цдг - боряна':'Kindergarten No. 2 – Boryana', '26 цдг - каменица':'Kindergarten No. 26 – Kamenitsa',
    'автогара':'Bus Station','автосалони':'Car Dealerships','алея балик':'Balik Walk','арест добрич':'Dobrich Detention Centre',
    'билла':'BILLA','бл 12 - христо ботев':'Block 12 – Hristo Botev','бл 9 - мезонет':'Block 9 – Mezonet',
    'бл 9 мезонет':'Block 9 – Mezonet','бл. 37 жк добротица':'Block 37, Dobrotitsa Estate',
    'бул. 25-ти септември':'25th September Blvd','бул. 3-ти март':'3rd March Blvd',
    'ветеринарна гимназия':'Veterinary High School','вила ди полета':'Villa di Poletta',
    'военно гробище':'Military Cemetery','гара север':'North Railway Station','гара юг':'South Railway Station',
    'градски парк':'City Park','гробищен парк':'Cemetery Park','депо':'Depot','дкц 2':'Medical Centre No. 2',
    'добр. епопея':'Dobrichka Epopeya','дом паметник й. йовков':'Yordan Yovkov Memorial House',
    'дон за възрастни хора':'Residential Care Home','драматичен театър':'Drama Theatre','дя първи юни':'Parvi Yuni Nursery',
    'езикова гимназия':'Foreign Language High School','енерго про':'Energo-Pro','ж.к. хр. ботев':'Hristo Botev Estate',
    'ж.к. добротица резиденция':'Dobrotitsa Residence','жк добротица бл. 24а':'Dobrotitsa Estate, Block 24A',
    'изгоряло у-ще':'Former School','исторически музей':'History Museum','кат':'Traffic Police','кауфланд':'Kaufland',
    'кв. север 2':'Sever 2 District','кулата':'The Tower','летен театър':'Summer Theatre','лидъл':'Lidl',
    'магазин':'Shop','магазини практикер':'Praktiker Stores','мбал добрич':'Dobrich General Hospital',
    'моста':'The Bridge','нова поща':'New Post Office','обувен завод':'Footwear Factory','общежитие №4':'Dormitory No. 4',
    'оу й. йовков':'Yordan Yovkov School','оу й. йовков каменица':'Yordan Yovkov School, Kamenitsa',
    'оу никола вапцаров':'Nikola Vaptsarov School','оу п.волов боряна':'Panayot Volov School, Boryana',
    'оу п.волов христо ботев':'Panayot Volov School, Hristo Botev','оу хр. ботев':'Hristo Botev School',
    'пазар балик':'Balik Market','пазар балик 1':'Balik Market 1','подстанция':'Substation','помпена станция':'Pumping Station',
    'пром. зона изток':'Eastern Industrial Zone','птицекланица':'Poultry Processing Plant','пътно строителство':'Road Construction',
    'рзи':'Regional Health Inspectorate','ритейл парк добрич':'Dobrich Retail Park','с. богдан':'Bogdan Village',
    'с. богдан - център':'Bogdan Village Centre','сметище 1':'Landfill 1','сметище 2':'Landfill 2',
    'соу д. габе':'Dora Gabe Secondary School','соу д. талев':'Dimitar Talev Secondary School',
    'соу п славейков':'Petko Slaveykov Secondary School','спортна зала':'Sports Hall',
    'стадион дружба':'Druzhba Stadium','стадион пионер':'Pioner Stadium','старчески дом':'Residential Care Home',
    'стоматология':'Dental Clinic','су кл. охридски':'Kliment Ohridski School','супермаркет младост':'Mladost Supermarket',
    'супермаркет младост теменуга':'Mladost Supermarket, Temenuga','тр.обръщало':'Trolleybus Terminus',
    'тролейбусно обръщало':'Trolleybus Terminus','ул. 6-ти септември':'6th September St',
    'ул. околовръстен път':'Ring Road','ул. околоръстен път':'Ring Road','хиподрум':'Racecourse',
    'храм света троица':'Holy Trinity Church','хуманитарна гимназия':'Humanities High School','център':'City Centre',
    'център кв. рилци':'Riltsi District Centre','читалище':'Community Cultural Centre','шуменски университет':'Shumen University',
    'спортно училище':'Sports School','добротица (самолет)':'Dobrotitsa (Aeroplane)','практикер':'Praktiker'
  }));
  function englishStopName(name) {
    const key = name.trim().replace(/\s+/g,' ').toLocaleLowerCase('bg');
    const known = englishNames.get(key);
    if (known) return known;
    const nursery = /^(\d+)-та цдг$/.exec(key);
    if (nursery) return 'Kindergarten No. '+nursery[1];
    const block = /^бл\.?\s*(\d+)$/.exec(key);
    if (block) return 'Block '+block[1];
    const named = /^(ул\.?|бул\.|пл\.|площад|кв\.|ж\.?к\.?|обръщало)\s+(.+)$/iu.exec(name.trim().replace(/\s+/g,' '));
    if (named) {
      const suffix = {ул:'St',бул:'Blvd',пл:'Square',площад:'Square',кв:'District',жк:'Estate',обръщало:'Terminus'};
      return latin(named[2])+' '+suffix[named[1].toLowerCase().replace(/\./g,'')];
    }
    return latin(name);
  }

  const stations = [
    {id:'dobrich-railway-station',name:'Dobrich Railway Station',nativeName:'ЖП гара Добрич · Гара Юг',category:'rail',kind:'Railway station',lat:43.566175,lng:27.815608,address:'Dobrichka Epopeya Blvd',
      nearbyStopIds:[stopId(41588),stopId(41589)],
      description:'The main station serves passenger trains to Varna and Kardam. The BDZ board shows departures. Change at Gara Yug for city buses 2, 3, 4A, 8 and 9. Ticket office +359 884 363 047.',
      source:'https://live.bdz.bg/bg/dobrich/departures',sourceLabel:'BDZ departure board',website:'https://www.bdz.bg/bg/a/gari'},
    {id:'dobrich-north-railway-station',name:'Dobrich North Railway Station',nativeName:'ЖП гара Добрич Север',category:'rail',kind:'Railway station',lat:43.591599,lng:27.839989,address:'Northern industrial zone',
      nearbyStopIds:[stopId(41586),stopId(41587)],
      description:'Dobrich Sever serves the line towards General Toshevo and Kardam. City bus 7 stops at Gara Sever. Look up “Добрич - север” when planning a train journey.',
      source:'https://transit.bg/bdz/stops/297119',sourceLabel:'Station timetable',website:'https://razpisanie.bdz.bg/'},
    {id:'dobrich-coach-station',name:'Dobrich Bus Station',nativeName:'Автогара Добрич',category:'bus',kind:'Intercity bus station',lat:43.569419,lng:27.837673,address:'59 Rusiya Blvd',
      nearbyStopIds:[stopId(41536),stopId(41537)],
      description:'The coach station publishes destinations, boarding platforms and regional and intercity bus times. Nearby Avtogara stops serve city lines 2, 7 and 10. Ticket office +359 58 690 120.',
      source:'https://avtogaradobrich.com/',sourceLabel:'Coach departures',website:'https://www.dobrich.bg/bg/transportni-komunikatsii/avtogara-grad-dobrich/'}
  ];
  const routesByStop = new Map(), boardingByStop = new Map();
  const line10Platforms = new Set([41828,41829,41923,41733,41734,41767,41768].map(stopId));
  const routeNotes = {
    '3':'The city’s weekend attachment is labelled as a weekday timetable. Check the operator map for weekend service.',
    '4':'Saturday and Sunday have separate timetables. See the municipal sheet for Zarneni Hrani trips.',
    '4A':'Weekend trips from 13:30 turn at Dobrotitsa (the airplane). See the municipal timetable for the short route.',
    '8':'Weekend trips serve the cemetery until 13:30, then Praktiker. The municipal timetable lists the Zarneni Hrani trips.',
    '10':'The December feed uses Dobrudzha Blvd. The council approved a route via Rilski Blokove and Drava on Khan Tervel Street, effective upon a carrier agreement. Confirm the boarding point with the operator. The amendment’s map trace is approximate.'
  };
  const routeNotesBg = {
    '3':'Файлът на общината за почивните дни е озаглавен „Делнично разписание“. Проверете съботните и неделните курсове на картата на превозвача.',
    '4':'В събота и неделя важат различни разписания. Курсовете до „Зърнени храни“ са посочени в разписанието на общината.',
    '4A':'В почивните дни курсовете от 13:30 ч. нататък обръщат при самолета в кв. „Добротица“. Вижте скъсения маршрут в общинското разписание.',
    '8':'В почивните дни автобусите пътуват до Гробищния парк до 13:30 ч., а след това до „Практикер“. Курсовете до „Зърнени храни“ са посочени в общинското разписание.',
    '10':'В декемврийските данни на превозвача линията минава по бул. „Добруджа“. Общинският съвет одобри маршрут през „Рилски блокове“ и „Драва“ по ул. „Хан Тервел“. Промяната влиза в сила след споразумение с превозвача. Проверете точната спирка при него. Одобреното трасе е нанесено приблизително.'
  };
  const routes = feed.routes.map(route=>{
    const routeNumber = route.number;
    const slug = routeNumber.toLowerCase();
    const sheet = 'https://www.dobrich.bg/uploads/posts/2024/razpisanie-avtobusna-liniya-' + slug;
    const directions = route.directions.map(direction=>{
      const stopIds = direction.stops.map(stopId);
      stopIds.forEach((id,index)=>{
        if (!routesByStop.has(id)) routesByStop.set(id,new Set());
        routesByStop.get(id).add(routeNumber);
        // Final stops still belong to their route, but there is no onward departure.
        if (index === stopIds.length-1 || !direction.runs.length || (routeNumber==='10' && line10Platforms.has(id))) return;
        if (!boardingByStop.has(id)) boardingByStop.set(id,[]);
        boardingByStop.get(id).push({index,direction,number:routeNumber});
      });
      const variant = routeNumber==='10' ? ' · '+(direction.variant || 'December feed') : '';
      const segmentSeconds = stopIds.map((_,i) => {
        const times = direction.runs.map(run => run.offset[i] - run.offset[i-1])
          .filter(seconds => seconds > 0 && seconds <= 1800).sort((a,b) => a-b);
        return times[Math.floor(times.length/2)] ?? null;
      });
      return {name:englishStopName(direction.name)+variant,nativeName:direction.name,searchAlias:latin(direction.name),variant:direction.variant?'council':'feed',stopIds,shape:feed.shapes[direction.shape],segmentSeconds};
    });
    const main = route.directions.slice(0,2).map(d=>englishStopName(d.name));
    const name = main.length>1 ? main.join(' ↔ ') : 'Circular to '+main[0];
    const revised = 'https://www.dobrich.bg/uploads/posts/2025/pril_';
    return {id:routeNumber,number:routeNumber,name,color:route.color,agency:route.agency,notice:routeNotes[routeNumber]||'',
      source:municipality,website:'https://transit.bg/dobrich/lines/bus-'+slug,
      weekdayUrl:routeNumber==='10'?revised+'22_razpisanie_avtobusna_linia_10_delnik.pdf':sheet+'-delnik.xlsx',
      weekendUrl:routeNumber==='10'?revised+'23_razpisanie_avtobusna_linia_10_praznik.pdf':['7','9'].includes(routeNumber)?null:sheet+'-praznik.xlsx',
      mapUrl:routeNumber==='10'?revised+'21_napravlenie_avtobusna_linia_10_nova_compressed.pdf':'https://www.dobrich.bg/uploads/posts/2025/l'+slug+'.pdf',directions};
  });

  const stops = feed.stops.map(([rawId,code,nativeName,lat,lng])=>{
    const id = stopId(rawId);
    const routeIds = [...(routesByStop.get(id)||[])];
    return {id,name:englishStopName(nativeName),nativeName,category:'bus',kind:'Bus stop',lat,lng,
      stopCode:code,address:'Stop '+code+' · Dobrich',routeIds,
      description:routeIds.length ? 'City bus platform '+code+' for '+(routeIds.length===1 ? 'line ' : 'lines ')+routeIds.join(', ')+'.'+(line10Platforms.has(id)?' The December feed and council amendment differ on line 10 here. Confirm its boarding point with the operator.':'') :
        'Stop '+code+' is in the published stop catalogue. The current timetable assigns no journeys to this platform.',
      source:publisher,sourceLabel:'LiveTransport.eu',
      website:routeIds.length ? 'https://transit.bg/dobrich/stops/'+rawId : 'https://traffic.dobrich.bg/'};
  });
  const places = [...stations.map(p=>({...p,routeIds:[]})),...stops];
  const byId = new Map(places.map(p=>[p.id,p]));
  const stationTextBg = {
    'dobrich-railway-station':{
      name:'Жп гара Добрич', kind:'Железопътна гара', address:'бул. „Добричка епопея“', sourceLabel:'Табло за заминаващи влакове на БДЖ',
      description:'От гарата тръгват пътнически влакове към Варна и Кардам. Таблото на БДЖ показва заминаванията. На спирките „Гара Юг“ можете да се прекачите на автобусни линии 2, 3, 4А, 8 и 9. Билетна каса: +359 884 363 047.'
    },
    'dobrich-north-railway-station':{
      name:'Жп гара Добрич Север', kind:'Железопътна гара', address:'Северна промишлена зона', sourceLabel:'Разписание на гарата',
      description:'Гара Добрич Север обслужва направлението към Генерал Тошево и Кардам. На спирките „Гара Север“ спира автобус № 7. В разписанието на БДЖ потърсете „Добрич - север“.'
    },
    'dobrich-coach-station':{
      name:'Автогара Добрич', kind:'Автогара', address:'бул. „Русия“ 59', sourceLabel:'Заминаващи автобуси',
      description:'Автогарата публикува направленията, секторите за качване и часовете на регионалните и междуградските автобуси. Близките градски спирки „Автогара“ се обслужват от линии 2, 7 и 10. Билетна каса: +359 58 690 120.'
    }
  };
  // Resolve by stable ID so it is safe to pass previously localized objects.
  function localizePlace(input,lang) {
    const p = byId.get(input.id);
    if (!p) return input;
    if (lang!=='bg') return {...p,alternateName:p.nativeName,searchAlias:latin(p.nativeName)};
    const station = stationTextBg[p.id];
    if (station) return {...p,...station,nativeName:station.name,alternateName:p.name,searchAlias:latin(p.nativeName)};
    const numbers = p.routeIds.map(n=>n.replace('A','А'));
    const service = numbers.length===1 ? 'линия '+numbers[0] : 'линии '+numbers.join(', ');
    const description = numbers.length ? 'Спирка № '+p.stopCode+' на '+service+'.'+(line10Platforms.has(p.id)?' За линия 10 има разлика между декемврийското разписание и одобрената от общината промяна. Уточнете спирката с превозвача.':'') : 'Спирка № '+p.stopCode+' фигурира в публикувания списък. В настоящото разписание за нея няма посочени курсове.';
    return {...p,name:p.nativeName,alternateName:p.name,searchAlias:latin(p.nativeName),kind:'Автобусна спирка',address:'Спирка № '+p.stopCode+' · Добрич',description};
  }
  const routesById = new Map(routes.map(route=>[route.id,route]));
  const agencyNamesEn = {
    '"Градски транспорт Добрич" ЕООД':'Dobrich City Transport Ltd',
    'Пътнически Превози ЕООД':'Passenger Transport Ltd'
  };
  function localizeRoute(input,lang) {
    const route = routesById.get(input.id) || input;
    const bg = lang==='bg';
    const directions = route.directions.map(d=>{
      let label=bg ? d.nativeName : englishStopName(d.nativeName);
      if (route.id==='10') label+=' · '+(d.variant==='council' ? (bg?'промяна на общината':'Council amendment') : (bg?'данни за декември':'December feed'));
      return {...d,name:label};
    });
    const ends = route.directions.slice(0,2).map(d=>bg?d.nativeName:englishStopName(d.nativeName));
    return {...route,number:bg?route.number.replace('A','А'):route.number,directions,
      name:ends.length>1 ? ends.join(' ↔ ') : (bg?'Кръгов маршрут до ':'Circular to ')+ends[0],
      agency:bg?route.agency:(agencyNamesEn[route.agency]||latin(route.agency)),notice:bg?(routeNotesBg[route.id]||''):route.notice};
  }
  const calendar = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Sofia',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const holidays = new Set(['2026-12-24','2026-12-25','2026-12-26','2026-12-28']);

  function serviceDay(localDate) {
    const weekday = new Date(localDate+'T12:00:00Z').getUTCDay();
    const dayMask = holidays.has(localDate) || weekday===0 ? 2 : weekday===6 ? 1 : 0;
    return {weekday, dayMask};
  }

  function departures(id, date=new Date(), limit=8) {
    if (!routesByStop.has(id) || !(date instanceof Date) || !Number.isFinite(date.getTime()) || !(limit>0)) return [];
    const parts=Object.fromEntries(calendar.formatToParts(date).map(p=>[p.type,p.value]));
    const localDate=[parts.year,parts.month,parts.day].join('-');
    if (localDate<feed.from || localDate>feed.until) return [];
    const {weekday,dayMask}=serviceDay(localDate);
    const now=Number(parts.hour)*3600+Number(parts.minute)*60+Number(parts.second);
    const results=[];
    function add(number,nativeHeadsign,second) {
      if (second<now) return;
      const time=String(Math.floor(second/3600)).padStart(2,'0')+':'+String(Math.floor(second/60)%60).padStart(2,'0');
      results.push({routeId:number,number,headsign:englishStopName(nativeHeadsign),nativeHeadsign,time,date:localDate});
    }
    if (dayMask) {
      for (const [days,number,headsign,minutes] of feed.weekend[id.slice('bus-stop-'.length)] || []) {
        if (days & dayMask) minutes.forEach(minute=>add(number,headsign,minute*60));
      }
    }
    for (const {index,direction,number} of dayMask ? [] : boardingByStop.get(id)||[]) {
      for (const run of direction.runs) {
        const service=feed.services[run.service];
        if (!service.days[weekday] || localDate<service.from || localDate>service.until) continue;
        for (const start of run.starts) {
          add(number,direction.name,start+run.offset[index]);
        }
      }
    }
    return results.sort((a,b)=>a.time.localeCompare(b.time)||a.number.localeCompare(b.number,'en',{numeric:true})).slice(0,limit);
  }
  return {
    places,stops,routes,departures,serviceDay,localizePlace,localizeRoute,englishStopName,
    canBoard: (number,id) => boardingByStop.get(id)?.some(item => item.number === number) || false,
    validFrom:feed.from,validThrough:feed.until,source:publisher,license:'https://creativecommons.org/licenses/by/4.0/',
    operatorMap:'https://traffic.dobrich.bg/',municipalScheme:municipality
  };
})(window.POCKET_TRANSIT_FEED);
