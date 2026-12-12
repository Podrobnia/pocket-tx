// Ratings travel independently of venue names, photos and editorial source links.
window.PocketRatings = (() => {
  const snapshots = window.DOBRICH_VENUES.map(place => {
    const listing = {...place, ratingLookup:'pending'};
    if (!Number.isFinite(place.rating)) return listing;
    return {...listing, ratingCheckedAt:'2026-12-11', ratingSaved:true,
      ratingSource:place.source, ratingSourceLabel:place.sourceLabel};
  });
  let current = snapshots;

  function valid(record) {
    return record && typeof record.id === 'string' &&
      Number.isFinite(record.rating) && record.rating >= 0 && record.rating <= 5 &&
      Number.isSafeInteger(record.reviews) && record.reviews > 0 &&
      typeof record.checkedAt === 'string' && Number.isFinite(Date.parse(record.checkedAt)) &&
      typeof record.sourceLabel === 'string' && record.sourceLabel.trim() &&
      typeof record.source === 'string' && /^https:\/\//i.test(record.source);
  }

  async function refresh() {
    let rows = [], unrated = [];
    let lookupCheckedAt;
    if (location.protocol !== 'file:') {
      try {
        const response = await fetch('./api/ratings', {cache:'no-store', signal:AbortSignal.timeout(30000)});
        if (response.ok) {
          const payload = await response.json();
          if (typeof payload?.checkedAt === 'string' && Number.isFinite(Date.parse(payload.checkedAt))) {
            lookupCheckedAt = payload.checkedAt;
          }
          if (Array.isArray(payload?.ratings)) {
            rows = payload.ratings.map(record => ({
              ...record, checkedAt:record?.checkedAt ?? payload.checkedAt,
              sourceLabel:record?.sourceLabel ?? payload.provider
            })).filter(valid);
          }
          if (Array.isArray(payload?.unrated)) unrated = payload.unrated;
        }
      } catch { /* A previously checked rating is still available for each venue. */ }
    }
    const byId = new Map(rows.map(row => [row.id, row]));
    current = snapshots.map((place,index) => {
      const row = byId.get(place.id);
      if (!row) {
        if (unrated.includes(place.id)) return {...place, ratingLookup:'unrated', lookupCheckedAt};
        return {...current[index], ratingSaved:Number.isFinite(current[index].rating), ratingLookup:'unavailable'};
      }
      return {...place, rating:row.rating, reviews:row.reviews, ratingCheckedAt:row.checkedAt,
        ratingSaved:row.stale === true, ratingLookup:row.stale ? 'unavailable' : 'matched',
        ratingSource:row.source, ratingSourceLabel:row.sourceLabel};
    });
    return current;
  }

  return {current:() => current, refresh};
})();
