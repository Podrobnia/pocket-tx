(function initializeDayPlanStore() {
  'use strict';
  const prefix = 'pocket-tx:day-plan:v1:';
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const sofiaCalendar = new Intl.DateTimeFormat('sv-SE', {
    timeZone:'Europe/Sofia', year:'numeric', month:'2-digit', day:'2-digit'
  });

  function calendarDate(day) {
    const date = new Date(day + 'T00:00:00Z');
    if (!datePattern.test(day) || day.startsWith('0000') || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
      throw new RangeError('Invalid planner date');
    }
    return date;
  }

  function shiftDate(day, delta) {
    const date = calendarDate(day);
    if (!Number.isInteger(delta)) throw new RangeError('Invalid day offset');
    date.setUTCDate(date.getUTCDate() + delta);
    if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return day;
    return date.toISOString().slice(0, 10);
  }

  function checkTime(time) {
    if (time !== '' && !timePattern.test(time)) throw new RangeError('Invalid visit time');
  }

  function dayPrefix(day) {
    calendarDate(day);
    return prefix + day + ':';
  }

  function storageKeys() {
    const result = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) result.push(key);
    }
    return result;
  }

  function dates() {
    const days = new Set();
    for (const key of storageKeys()) {
      const [day, type] = key.slice(prefix.length).split(':');
      if (type === 'visit' && datePattern.test(day)) days.add(day);
    }
    return [...days].sort();
  }

  // One key per visit lets tabs add stops or edit different stops independently.
  // Reordering changes only the ID list. Stops added later follow that list.
  function read(day) {
    const base = dayPrefix(day);
    const order = JSON.parse(localStorage.getItem(base + 'order') || '[]');
    const ranks = new Map(order.map((id, rank) => [id, rank]));
    const visits = [];
    for (const key of storageKeys()) {
      if (!key.startsWith(base + 'visit:')) continue;
      const value = localStorage.getItem(key);
      if (value !== null) visits.push(JSON.parse(value));
    }
    return visits.sort((a, b) => {
      const rankA = ranks.get(a.id) ?? Infinity;
      const rankB = ranks.get(b.id) ?? Infinity;
      if (rankA !== rankB) return rankA - rankB;
      return a.addedAt - b.addedAt || a.id.localeCompare(b.id);
    });
  }

  function add(day, place, time = '') {
    const base = dayPrefix(day);
    if (!place || typeof place.id !== 'string' || !place.id || !place.name) throw new TypeError('Invalid planner place');
    checkTime(time);
    const visits = read(day);
    const addedAt = visits.reduce((next, visit) => Math.max(next, visit.addedAt + 1), Date.now());
    const visit = {
      id:crypto.randomUUID(), placeId:place.id, name:place.name,
      nameEn:place.nameEn || place.name, nameBg:place.nameBg || place.name,
      lat:Number.isFinite(place.lat) ? place.lat : null, lng:Number.isFinite(place.lng) ? place.lng : null,
      category:place.category || '', time, addedAt
    };
    localStorage.setItem(base + 'visit:' + visit.id, JSON.stringify(visit));
    return visit;
  }

  function setTime(day, id, time) {
    checkTime(time);
    const key = dayPrefix(day) + 'visit:' + id;
    const value = localStorage.getItem(key);
    if (value === null) return;
    const visit = JSON.parse(value);
    visit.time = time;
    localStorage.setItem(key, JSON.stringify(visit));
  }

  function move(day, id, delta) {
    if (!Number.isInteger(delta)) throw new RangeError('Invalid visit offset');
    const ids = read(day).map(visit => visit.id);
    const index = ids.indexOf(id);
    const target = Math.min(ids.length - 1, Math.max(0, index + delta));
    if (index === -1 || target === index) return;
    ids.splice(index, 1);
    ids.splice(target, 0, id);
    localStorage.setItem(dayPrefix(day) + 'order', JSON.stringify(ids));
  }

  function remove(day, id) {
    const base = dayPrefix(day);
    localStorage.removeItem(base + 'visit:' + id);
    if (!storageKeys().some(key => key.startsWith(base + 'visit:'))) localStorage.removeItem(base + 'order');
  }

  function removeIfTime(day, id, time) {
    const stored = localStorage.getItem(dayPrefix(day) + 'visit:' + id);
    if (stored === null) return true;
    if (JSON.parse(stored).time !== time) return false;
    remove(day, id);
    return true;
  }

  window.PocketPlanStore = { today:() => sofiaCalendar.format(new Date()), shiftDate, dates, read, add, setTime, move, remove, removeIfTime };
})();
