// Mangrove publishes reviews under CC BY 4.0. https://docs.mangrove.reviews/
const api = 'https://api.mangrove.reviews';
const inFlight = new WeakMap();
const pageSize = 100;
const matchMetres = 50;

const normalizeName = name => name.normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]/gu,'');

function matchesVenue(subject, venues) {
  const coordinates = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)\?(.+)$/i.exec(subject || '');
  if (!coordinates) return;
  const [, latitude, longitude, query] = coordinates;
  const name = normalizeName(new URLSearchParams(query).get('q') || '');
  if (!name) return;
  return venues.find(({lat,lng,names}) => names.has(name) &&
    Math.hypot((lat - latitude) * 111200, (lng - longitude) * 111200 * Math.cos(lat * Math.PI / 180)) <= matchMetres);
}

async function request(path, signal, options) {
  const response = await fetch(api + path, {signal, cache:'no-store', ...options});
  if (!response.ok) throw new Error('Mangrove Reviews returned HTTP ' + response.status);
  return response.json();
}

async function load(venues) {
  const targets = venues.map(venue => ({
    id:venue.id, lat:venue.lat, lng:venue.lng,
    names:new Set([venue.name, ...(venue.nativeName || '').split('·')].filter(Boolean).map(normalizeName)),
    matched:new Map()
  }));
  const signal = AbortSignal.timeout(12000);
  // Query this part of Dobrich once for the whole catalogue. The named subjects
  // in the actual reviews distinguish co-located businesses and language aliases.
  const params = new URLSearchParams({bbox:'27.744,43.492,27.885,43.616', latest_edits_only:'true', limit:String(pageSize)});
  for (let offset=0; ; offset += pageSize) {
    params.set('offset',String(offset));
    const page = await request('/reviews?' + params,signal);
    if (!Array.isArray(page.reviews)) throw new Error('Invalid Mangrove reviews response');
    for (const review of page.reviews) {
      if (!review?.signature || !review.payload?.sub) throw new Error('Invalid Mangrove review');
      const subject = review.original_sub || review.payload.sub;
      const target = matchesVenue(subject,targets);
      if (!target) continue;
      const score = review.payload.rating;
      if (score != null && (!Number.isFinite(score) || score < 0 || score > 100)) throw new Error('Invalid Mangrove score');
      target.matched.set(review.signature,{subject,score});
    }
    if (page.reviews.length < pageSize) break;
  }

  const subjects = [...new Set(targets.flatMap(target => Array.from(target.matched.values(), r => r.subject)))];
  const aggregates = subjects.length ? (await request('/batch',signal,{
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({subs:subjects,pems:[]})
  })).subjects : {};
  if (!aggregates || typeof aggregates !== 'object' || Array.isArray(aggregates)) throw new Error('Invalid Mangrove aggregates');
  const checkedAt = new Date().toISOString();
  const ratings = [], unrated = [];
  for (const target of targets) {
    const reviews = [...target.matched.values()];
    const scored = reviews.filter(r => r.score != null);
    if (!scored.length) {
      unrated.push(target.id);
      continue;
    }
    const subject = scored[0].subject;
    const aggregate = aggregates[subject];
    // The provider can also match unnamed neighbours. Use its aggregate when
    // the count agrees with our identified reviews for a single subject. For
    // multiple aliases, compute the average once per distinct signed review.
    const useAggregate = reviews.every(r => r.subject === subject) && aggregate?.count === reviews.length &&
      Number.isFinite(aggregate.rating) && aggregate.rating >= 0 && aggregate.rating <= 100;
    const mean = useAggregate ? aggregate.rating : scored.reduce((sum,r) => sum + r.score,0) / scored.length;
    ratings.push({id:target.id, rating:Math.round(mean / 2) / 10, reviews:reviews.length, checkedAt, sourceLabel:'Mangrove Reviews',
      source:'https://mangrove.reviews/search?' + new URLSearchParams({sub:subject})});
  }
  return {provider:'Mangrove Reviews', source:'https://mangrove.reviews/', license:'https://creativecommons.org/licenses/by/4.0/',
    checkedAt, ratings, unrated};
}

export function getRatings(venues) {
  if (!inFlight.has(venues)) {
    inFlight.set(venues, load(venues).finally(() => inFlight.delete(venues)));
  }
  return inFlight.get(venues);
}
