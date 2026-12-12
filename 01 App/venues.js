// Where present, saved ratings and review counts are Google Maps snapshots reported by Kude.bg.
const dobrichVenues = [
  {
    id: 'cafe-caprice',
    name: 'Café Caprice',
    nativeName: 'Кафе Каприз · Cafe Caprize',
    category: 'coffee',
    lat: 43.569834,
    lng: 27.823703,
    kind: 'Coffee & desserts',
    address: '4 Vasil Levski St',
    description: 'Pair a coffee with dessert at this café on Vasil Levski Street. The kitchen also serves burgers.',
    rating: 4.7,
    reviews: 350,
    source: 'https://kude.bg/obekti/kafe-kapriz/',
    sourceLabel: 'Kude.bg',
    image: 'assets/photos/cappuccino.jpg'
  },
  {
    id: 'coffee-and-friends', name: 'Coffee and Friends', nativeName: 'Кафе и приятели · Coffee and Friends',
    category: 'coffee', kind: 'Coffee & homemade cakes', lat: 43.5690411, lng: 27.8308077,
    address: '2 Dame Gruev St',
    description: 'Pair your coffee with a slice of house-made cake. In summer, there are a few tables outside on Dame Gruev Street.',
    source: 'https://kude.bg/obekti/coffee-and-friends/', sourceLabel: 'Kude.bg',
    website: 'https://visit.dobrich.bg/restoranti/kafe-sladkarnitsa-coffee-and-friends/'
  },
  {
    id: 'fontana-cafe', name: 'Fontana Café', nativeName: 'Кафе Фонтана',
    category: 'coffee', kind: 'Café on the square', lat: 43.568018, lng: 27.826335,
    address: 'Demokratsia Square',
    description: 'Stop for coffee by the fountain on Demokratsia Square after a visit to the art gallery.',
    source: 'https://kude.bg/obekti/kafe-fontana/', sourceLabel: 'Kude.bg'
  },
  {
    id: 'cafe-kodiak', name: 'Kodiak Café', nativeName: 'Кафе Кодиак · Kodiak',
    category: 'coffee', kind: 'Neighbourhood café', lat: 43.563765, lng: 27.818205,
    address: 'Panayot Hitov St',
    description: 'For a coffee break west of the centre, turn onto Panayot Hitov Street and look for Kodiak.',
    source: 'https://kude.bg/obekti/kodiak/', sourceLabel: 'Kude.bg'
  },
  {
    id: 'londrata', name: 'Londrata', nativeName: 'Лондрата',
    category: 'coffee', kind: 'Coffee & tea', lat: 43.565179, lng: 27.827733,
    address: '5 Maksim Gorki St',
    description: 'Choose between coffee and a selection of teas at this café-bar on Maksim Gorki Street.',
    source: 'https://kude.bg/obekti/londrata/', sourceLabel: 'Kude.bg'
  },
  {
    id: 'kukla-cafe', name: 'Kukla Café-Bar', nativeName: 'Кафе-бар Кукла',
    category: 'coffee', kind: 'Café-bar', lat: 43.5680052, lng: 27.8309524,
    address: '42B 25-ti Septemvri Blvd',
    description: 'Kukla sits beside the passage to the Dora Gabe Puppet Theatre, a handy spot for coffee before a show.',
    source: 'https://kude.bg/obekti/kafe-bar-kukla/', sourceLabel: 'Kude.bg'
  },
  {
    id: 'martini-cafe-bar', name: 'Martini Bar', nativeName: 'Кафе-бар Мартини',
    category: 'coffee', kind: 'Coffee & fresh juice', lat: 43.56997, lng: 27.819344,
    address: '28 Vasil Petleshkov St',
    description: 'This neighbourhood café-bar west of the centre serves coffee and freshly squeezed apple juice.',
    source: 'https://kude.bg/obekti/martini-bar/', sourceLabel: 'Kude.bg'
  },
  {
    id: 'cafe-didi', name: 'Café Didi', nativeName: 'Кафене Диди',
    category: 'coffee', kind: 'Coffee & breakfast', lat: 43.565672, lng: 27.819963,
    address: '6A San Stefano St',
    description: 'For breakfast on San Stefano Street, stop at Didi for a coffee and a sandwich.',
    source: 'https://kude.bg/obekti/cafene-didi/', sourceLabel: 'Kude.bg'
  },
  {
    id: 'escape-cafe', name: 'Escape Café', nativeName: 'Ескейп',
    category: 'coffee', kind: 'Boulevard café', lat: 43.56194, lng: 27.820936,
    address: '40D 3-ti Mart Blvd',
    description: 'Pause for coffee on 3-ti Mart Boulevard, around the corner from Mazimo on San Stefano Street.',
    source: 'https://kude.bg/obekti/eskejp/', sourceLabel: 'Kude.bg'
  },
  {
    id: 'romana-pizza',
    name: 'Romana Italian Pizza',
    nativeName: 'Романа Италианска пица',
    category: 'food',
    lat: 43.568656,
    lng: 27.82653,
    kind: 'Roman-style pizza',
    address: '5 Nezavisimost St',
    description: 'Come for the crisp Roman-style pizza, or try a panuozzo, a sandwich made with pizza dough.',
    rating: 4.9,
    reviews: 67,
    source: 'https://kude.bg/obekti/romana-italian-pizza/',
    sourceLabel: 'Kude.bg',
    website: 'https://romanapizza.bg/',
    image: 'assets/photos/pizza.jpg'
  },
  {
    id: 'old-dobrich-cafe',
    name: 'Old Dobrich Café',
    nativeName: 'Кафене Стария Добрич',
    category: 'coffee',
    lat: 43.571403,
    lng: 27.830199,
    kind: 'Traditional coffee',
    address: '2 Dr. Konstantin Stoilov St',
    description: 'In the old artisan quarter, order Turkish coffee brewed in hot sand and served with byalo sladko, a traditional white sweet.',
    rating: 4.6,
    reviews: 152,
    source: 'https://www.kude.bg/obekti/kafene-stariya-dobrich/',
    sourceLabel: 'Kude.bg',
    website: 'https://visit.dobrich.bg/zabelezhitelnosti/etnografski-kompleks-stariya-dobrich/',
    image: 'assets/photos/cafe.jpg'
  },
  {
    id: 'vip-doner',
    name: 'VIP Döner & Burgers',
    nativeName: 'ВИП Дюнери и Бургери',
    category: 'food',
    lat: 43.5653877,
    lng: 27.8314485,
    kind: 'Döner & burgers',
    address: '26 25-ti Septemvri Blvd',
    description: 'Stop on the boulevard for a döner wrap, a chicken or pork burger, or a side of house fries.',
    rating: 4.6,
    reviews: 447,
    source: 'https://www.kude.bg/obekti/vip-dyuneri-i-burgeri-2/',
    sourceLabel: 'Kude.bg',
    website: 'https://www.vip-doner.bg/',
    image: 'assets/photos/burger.jpg'
  },
  {
    id: 'valdini',
    name: 'ValDiNi',
    nativeName: 'Кафетерия ВалДиНи',
    category: 'coffee',
    lat: 43.569745,
    lng: 27.831857,
    kind: 'Specialty coffee',
    address: '13 Dame Gruev St',
    description: 'A café and shop on Dame Gruev Street offering specialty coffee, tea and boutique sweets.',
    rating: 5.0,
    reviews: 22,
    source: 'https://www.kude.bg/obekti/kafeteriya-valdini-e-kombinacziya-mezhdu-kafene-i-magazin-kadeto-se/',
    sourceLabel: 'Kude.bg',
    image: 'assets/photos/coffeebeans.jpg'
  },
  {
    id: 'cookies-coffee',
    name: 'Cookies & Coffee',
    nativeName: 'Бисквитки и кафе',
    category: 'coffee',
    lat: 43.5660539,
    lng: 27.8309573,
    kind: 'Coffee & cookies',
    address: '7A 25-ti Septemvri Blvd',
    description: 'Take a seat on the terrace for coffee, homemade cookies and cakes on the central boulevard.',
    rating: 4.7,
    reviews: 69,
    source: 'https://kude.bg/obekti/biskvitki-i-kafe/',
    sourceLabel: 'Kude.bg',
    image: 'assets/photos/cookies.jpg'
  },
  {
    id: 'neshtoto',
    name: 'Neshtoto',
    nativeName: 'Нещото',
    category: 'food',
    lat: 43.5691879,
    lng: 27.827315,
    kind: 'Quick bites',
    address: '2 Stratsin St',
    description: 'A quick lunch stop in central Dobrich with outdoor tables and takeaway.',
    rating: 4.4,
    reviews: 605,
    source: 'https://www.kude.bg/obekti/neshtoto/',
    sourceLabel: 'Kude.bg',
    image: 'assets/photos/sandwich.jpg'
  },
  {
    id: 'ms-kebab',
    name: 'MS Kebab',
    nativeName: 'МС Кебап',
    category: 'food',
    lat: 43.574023,
    lng: 27.846483,
    kind: 'Kebabs',
    address: '30 Op. Dimitar Kovachev St',
    description: 'A neighborhood kebab stop on Dimitar Kovachev Street in Balik, east of the city centre.',
    rating: 4.9,
    reviews: 93,
    source: 'https://www.kude.bg/obekti/ms-kebab/',
    sourceLabel: 'Kude.bg',
    image: 'assets/photos/kebab.jpg'
  },
  {
    id: 'el-mundo', name: 'El Mundo', nativeName: 'Ел Мундо',
    category: 'restaurant', kind: 'Sushi, seafood & barbecue',
    lat: 43.56856, lng: 27.82859, address: '4B Bulgaria St',
    description: 'Sushi, seafood and barbecue share the menu at this restaurant on Bulgaria Street in the city centre.',
    source: 'https://visit.dobrich.bg/restoranti/restorant-el-mundo/', sourceLabel: 'Visit Dobrich',
    website: 'https://elmundo.bg/'
  },
  {
    id: 'old-dobrich-tavern', name: 'Old Dobrich Tavern', nativeName: 'Гостилница Стария Добрич',
    category: 'restaurant', kind: 'Traditional Dobrudzha cuisine',
    lat: 43.57145, lng: 27.83000, address: '18 Dr. Konstantin Stoilov St',
    description: 'Stop for traditional Dobrudzha cooking among the craft workshops of the Old Dobrich ethnographic complex.',
    source: 'https://kude.bg/obekti/gostilnitsa-stariya-dobrich/', sourceLabel: 'Kude.bg',
    website: 'https://visit.dobrich.bg/zabelezhitelnosti/etnografski-kompleks-stariya-dobrich/'
  },
  {
    id: 'mazimo', name: 'Mazimo Bar & Dinner', nativeName: 'Мазимо',
    category: 'restaurant', kind: 'Contemporary Bulgarian cuisine',
    lat: 43.562537, lng: 27.821033, address: '30 San Stefano St',
    description: 'Mazimo gives traditional Bulgarian dishes a modern twist. Choose a table in one of its three dining rooms or on the summer terrace.',
    source: 'https://visit.dobrich.bg/restoranti/mazimo-bardinner/', sourceLabel: 'Visit Dobrich'
  },
  {
    id: 'pizzeria-uno', name: 'Pizzeria UNO', nativeName: 'Пицария „УНО“',
    category: 'restaurant', kind: 'Pizzeria', address: '3 Bulgaria St',
    lat: 43.567563, lng: 27.826662,
    description: 'Stop on Bulgaria Street for oven-baked pizza or the lunch menu. Families can use the children’s corner, and the terrace opens in summer.',
    source: 'https://visit.dobrich.bg/restoranti/pitsariya-uno/', sourceLabel: 'Visit Dobrich'
  },
  {
    id: 'tabiet-tavern', name: 'Tabiet Tavern', nativeName: 'Механа „Табиет“',
    category: 'restaurant', kind: 'Bulgarian tavern', address: '2 Vasil Levski St',
    lat: 43.570443, lng: 27.824535,
    description: 'This tavern on Vasil Levski Street serves traditional Bulgarian food and hosts evenings with live music and dancing.',
    source: 'https://www.kude.bg/obekti/mehana-tabiet/', sourceLabel: 'Kude.bg'
  },
  {
    id: 'central-pizzeria', name: 'Central Restaurant & Pizzeria', nativeName: 'Ресторант-пицария Централ',
    category: 'restaurant', kind: 'Italian pizza & main courses',
    lat: 43.5690065, lng: 27.8267728, address: '4 Nezavisimost St',
    description: 'This sit-down pizzeria pairs Italian recipes with Bulgarian ingredients. The menu includes starters and main courses, and there is a children’s play area.',
    source: 'https://visit.dobrich.bg/restoranti/restorant-pitsaria-tsentral/', sourceLabel: 'Visit Dobrich',
    website: 'https://www.pizza-central.bg/'
  },
  {
    id: 'walnuts-life-food', name: 'Walnuts Life & Food', nativeName: 'Walnuts Life & Food',
    category: 'restaurant', kind: 'Seasonal Bulgarian & European cuisine',
    lat: 43.55875, lng: 27.82264, address: 'Pat I St, Gaazi Baba Park',
    description: 'In Gaazi Baba Park, the kitchen serves seasonal meat and fish dishes. The terrace looks out over the park.',
    source: 'https://visit.dobrich.bg/restoranti/walnuts-life-food/', sourceLabel: 'Visit Dobrich'
  },
  {
    id: 'lebed-restaurant', name: 'Lebed Restaurant', nativeName: 'Комплекс Лебед',
    category: 'restaurant', kind: 'Bulgarian & international cuisine',
    lat: 43.56121, lng: 27.82986, address: 'St George’s City Park',
    description: 'A garden restaurant inside St George’s City Park, serving Bulgarian and international dishes.',
    source: 'https://kude.bg/obekti/kompleks-lebed/', sourceLabel: 'Kude.bg',
    website: 'https://www.facebook.com/lebed2015/'
  },
  {
    id: 'mechoka-ben', name: 'Mechoka Ben', nativeName: 'Мечока Бен',
    category: 'restaurant', kind: 'European cuisine & grill',
    lat: 43.563104, lng: 27.827388, address: '6 Georgi Izmirliev St',
    description: 'A park restaurant on Georgi Izmirliev Street. The menu includes grilled salmon salad with couscous and grilled courgettes with basil pesto.',
    source: 'https://kadeda.com/restoranti/restorant-mechoka-ben/dobrich/9962', sourceLabel: 'Kade Da?',
    website: 'https://www.facebook.com/Restorant.Mechoka.Ben/'
  },
  {
    id: 'zahir-patisserie', name: 'Zahir Patisserie', nativeName: 'Кафе-сладкарница Захир',
    category: 'coffee', kind: 'Patisserie & ice cream',
    lat: 43.570359, lng: 27.831099, address: 'Vazrazhdane Square',
    description: 'Stop on Vazrazhdane Square for a slice of cake, pancakes or ice cream.',
    source: 'https://opoznai.bg/zavedenia/view/kafe-sladkarnitza-zahir-dobrich', sourceLabel: 'Opoznai.bg'
  },
  {
    id: 'torte-cafe', name: 'TortE', nativeName: 'ТортЕ',
    category: 'coffee', kind: 'Coffee & cheesecake',
    lat: 43.567327, lng: 27.822022, address: '6 Lyuben Karavelov St',
    description: 'Order coffee with a slice of cheesecake or chocolate cake at this small patisserie on Lyuben Karavelov Street.',
    source: 'https://www.oink.bg/biz/torte', sourceLabel: 'Oink.bg'
  },
  {
    id: 'nedelya-dobrich', name: 'Nedelya Cake Shop', nativeName: 'Сладкарница Неделя',
    category: 'coffee', kind: 'Coffee & cake',
    lat: 43.568253, lng: 27.828735, address: '8 Svoboda Square',
    description: 'Take a break from the pedestrian centre for coffee and a slice of cake at the Nedelya branch near Hotel Bulgaria.',
    source: 'https://www.kude.bg/obekti/nedelya-9/', sourceLabel: 'Kude.bg',
    website: 'https://nedelya.com/page/sladkarnici'
  },
  {
    id: 'kristi-balik', name: 'Kristi Cake Shop · Balik', nativeName: 'Сладкарница Кристи · Sweetshop Kristi',
    category: 'coffee', kind: 'Neighbourhood cake café',
    lat: 43.5737171, lng: 27.8503627, address: '40 Temenuga St, Balik',
    description: 'The Balik branch of Kristi has a garden where you can sit with a slice of cake.',
    source: 'https://www.oink.bg/biz/sweetshop_kristi', sourceLabel: 'Oink.bg'
  },
  {
    id: 'hit-patisserie', name: 'Hit Café & Patisserie', nativeName: 'Кафе-сладкарница Хит',
    category: 'coffee', kind: 'Cake & ice cream',
    lat: 43.567338, lng: 27.831255, address: '38 25-ti Septemvri Blvd',
    description: 'This café near the Dora Gabe Puppet Theatre serves cakes and ice cream and has a garden seating area.',
    source: 'https://opoznai.bg/zavedenia/view/kafe-sladkarnitza-hit-dobrich', sourceLabel: 'Opoznai.bg'
  },
  {
    id: 'radi-bread-dobrotitsa', name: 'Radi Bread · Dobrotitsa', nativeName: 'Ради Бред',
    category: 'food', kind: 'Sourdough bakery',
    lat: 43.5517025, lng: 27.8285876, address: 'Beside block 24, Dobrotitsa',
    description: 'Pick up a sourdough loaf or a savoury breakfast pastry at the neighbourhood bakery beside block 24.',
    source: 'https://localstore.bg/store/dobrich-radi-bred', sourceLabel: 'LocalStore.bg'
  },
  {
    id: 'old-dobrich-gevrek', name: 'Old Dobrich Gevrek Bakery', nativeName: 'Геврекчийница Старият Добрич',
    category: 'food', kind: 'Traditional ring breads',
    lat: 43.5708348, lng: 27.8299674, address: 'Old Dobrich ethnographic complex',
    description: 'Stop between the craft workshops for a gevrek, a ring of bread baked in the oven here using a traditional local recipe.',
    source: 'https://visit.dobrich.bg/zabelezhitelnosti/etnografski-kompleks-stariya-dobrich/', sourceLabel: 'Visit Dobrich'
  }
];

if (typeof window !== 'undefined') window.DOBRICH_VENUES = dobrichVenues;
if (typeof module !== 'undefined' && module.exports) module.exports = dobrichVenues;
