const origin = 'https://visit.dobrich.bg';
const dateLabel = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', timeZone: 'Europe/Sofia'
});
const venues = [
  [/младежки (?:център|дом)/i, 'Dobrich Youth Centre, 1 Stariya Oreh Square', 43.566435, 27.828340],
  [/концертна зала.*добрич/i, 'Dobrich Concert Hall, 7 Nezavisimost St', 43.567699, 27.824303],
  [/огледална зала|нели божкова/i, 'Neli Bozhkova Mirror Hall, 5 Bulgaria St', 43.567159, 27.826033],
  [/куклен театър|дкт.*дора габе/i, 'Dora Gabe State Puppet Theatre', 43.568016, 27.831043],
  [/стария(?:т)? добрич/i, 'Old Dobrich ethnographic complex', 43.571320, 27.830013]
];
let cached = null;
let refreshAfter = 0;
let pending;

function plain(value = '') {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', bdquo: '„', ldquo: '“', rdquo: '”' };
  return String(value || '').replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
      if (!entity.startsWith('#')) return entities[entity] ?? match;
      const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    }).replace(/\s+/g, ' ').trim();
}

function venuePosition(venue) {
  if (!venue || typeof venue !== 'object') return null;
  const name = plain(venue.venue || venue.name);
  const known = venues.find(([pattern]) => pattern.test(name));
  if (known) return { address: known[1], lat: known[2], lng: known[3] };
  const lat = Number(venue.geo_lat ?? venue.lat ?? venue.geo?.latitude);
  const lng = Number(venue.geo_lng ?? venue.lng ?? venue.geo?.longitude);
  if (!(lat > 43.53 && lat < 43.62 && lng > 27.77 && lng < 27.88)) return null;
  const street = plain(venue.address?.streetAddress ?? venue.address);
  return { address: [name, street].filter(Boolean).join(', '), lat, lng };
}

function formatListing({ id, title, source, start, end, venue, description }) {
  const name = plain(title);
  // Some organizers publish the venue after a "Място:" label in their
  // description and leave the calendar's structured venue field blank.
  const placeLabel = /Място\s*:\s*([^\n📅🎟️]{1,140})/iu.exec(plain(description));
  const position = venuePosition(venue) ?? (placeLabel && venuePosition({ name: placeLabel[1] }));
  if (!name || !position || !source || !source.startsWith(origin + '/')) return null;
  if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end ?? start))) return null;
  if (Date.parse(end ?? start) < Date.now()) return null;
  let kind = 'Local event', image = 'market';
  if (/концерт|оркестър|хор(?:ов|\s)|музик/i.test(name)) { kind = 'Music'; image = 'music'; }
  else if (/теат|спектакъл|постановка/i.test(name)) { kind = 'Theatre'; image = 'theatre'; }
  const summary = plain(description);
  const excerpt = summary.length > 230 ? summary.slice(0, 226).replace(/\s+\S*$/, '') + '…' : summary;
  return {
    id: 'visit-' + id, name, category: 'events', kind, ...position,
    description: excerpt, start, end, when: dateLabel.format(new Date(start)),
    source, sourceLabel: 'Visit Dobrich', image: 'assets/photos/' + image + '.jpg'
  };
}

async function loadCalendar() {
  const response = await fetch(origin + '/wp-json/tribe/events/v1/events?per_page=20', {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('Visit Dobrich returned HTTP ' + response.status);
  const { events } = await response.json();
  if (!Array.isArray(events)) throw new Error('Visit Dobrich calendar data unavailable');
  // The Events Calendar exposes UTC explicitly, so daylight-saving changes and
  // the server's own timezone cannot shift a performance on the map.
  const utc = value => value ? value.replace(' ', 'T') + 'Z' : null;
  return events.filter(event => event && event.status !== 'canceled' && event.event_status !== 'canceled')
    .map(event => formatListing({
      id: event.id, title: event.title, source: event.url, start: utc(event.utc_start_date),
      end: utc(event.utc_end_date), venue: Array.isArray(event.venue) ? event.venue[0] : event.venue,
      description: event.description
    })).filter(Boolean);
}

export async function getEvents() {
  if (Date.now() < refreshAfter && cached) return cached.filter(event => Date.parse(event.end ?? event.start) >= Date.now());
  if (!pending) pending = loadCalendar().then(events => {
    cached = events;
    refreshAfter = Date.now() + 30 * 60_000;
    return cached;
  }).catch(error => {
    if (!cached) throw error;
    refreshAfter = Date.now() + 60_000;
    return cached.filter(event => Date.parse(event.end ?? event.start) >= Date.now());
  }).finally(() => { pending = undefined; });
  return pending;
}
