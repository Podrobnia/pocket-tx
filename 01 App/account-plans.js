(function initializeAccountPlans() {
  'use strict';
  const session = window.PocketAccountSession;
  const legacy = window.PocketPlanStore;
  const importOwnerKey = 'pocket-tx:planner-import-owner';

  async function open(signedInUser) {
    const user = signedInUser || (await session.request('me')).user;
    if (!user) return {user:null, days:{}};
    const {days, travel = {}} = await session.request('plans', 'GET', undefined, user.username);
    return {user, days, travel};
  }

  async function change(username, operation) {
    const result = await session.request('plans', 'POST', operation, username);
    session.changed('plans', 'planner');
    return result;
  }

  async function logout(username) {
    await session.request('logout', 'POST', {}, username);
    session.changed('account', 'planner');
  }

  function hasLegacy(username) {
    try {
      const owner = localStorage.getItem(importOwnerKey);
      return (!owner || owner === username) && legacy.dates().length > 0;
    } catch { return false; }
  }

  function* importBatches(visits) {
    // Leave room for the JSON envelope under the account API's 32 KiB limit.
    const encoder = new TextEncoder();
    let batch = [], bytes = 0;
    for (const visit of visits) {
      const size = encoder.encode(JSON.stringify(visit)).byteLength + 1;
      if (batch.length && bytes + size > 30 * 1024) {
        yield batch;
        batch = [];
        bytes = 0;
      }
      batch.push(visit);
      bytes += size;
    }
    if (batch.length) yield batch;
  }

  function conflictFor(date, visit, saved) {
    return {date, id:visit.id, name:visit.name, nameEn:visit.nameEn, nameBg:visit.nameBg,
      browserTime:visit.time, accountTime:saved.time};
  }

  async function transfer(username) {
    // Check the expected account before claiming old plans from a shared browser.
    let result = await session.request('plans', 'GET', undefined, username);
    const dates = legacy.dates();
    const owner = localStorage.getItem(importOwnerKey);
    if (owner && owner !== username) throw new Error('import_owner_changed');
    if (dates.length) localStorage.setItem(importOwnerKey, username);
    let conflict;
    for (const date of dates) {
      for (const batch of importBatches(legacy.read(date))) {
        let pending = batch;
        // An older tab can still edit times. Retry one fresh snapshot, leaving
        // ongoing edits in the browser until its owner finishes editing.
        for (let attempt = 0; attempt < 2 && pending.length; attempt++) {
          result = await change(username, {action:'import', date, visits:pending});
          const conflicts = new Set(result.conflicts);
          const recheck = new Set();
          for (const visit of pending) {
            if (conflicts.has(visit.id) || !legacy.removeIfTime(date, visit.id, visit.time)) recheck.add(visit.id);
          }
          const sent = new Map(pending.map(visit => [visit.id, visit]));
          pending = legacy.read(date).filter(visit => {
            if (!recheck.has(visit.id)) return false;
            if (!conflicts.has(visit.id) || sent.get(visit.id).time !== visit.time) return true;
            const saved = result.days[date].find(item => item.id === visit.id);
            conflict ||= conflictFor(date, visit, saved);
            return false;
          });
        }
      }
    }
    if (legacy.dates().length) {
      const error = new Error(conflict ? 'import_conflict' : 'import_changed');
      error.days = result.days;
      if (conflict) error.conflict = conflict;
      throw error;
    }
    localStorage.removeItem(importOwnerKey);
    return result;
  }

  function withImportLock(action) {
    // Serialize imports from multiple open tabs. Stable visit IDs make a retry
    // after a dropped response safe even when the first request was committed.
    return navigator.locks ? navigator.locks.request(importOwnerKey, action) : action();
  }

  function importLegacy(username) {
    return withImportLock(() => transfer(username));
  }

  function resolveImportConflict(username, conflict, choice) {
    return withImportLock(async () => {
      if (!['browser', 'account'].includes(choice) || localStorage.getItem(importOwnerKey) !== username) {
        throw new Error('import_owner_changed');
      }
      const {date, id, browserTime, accountTime} = conflict;
      const local = legacy.read(date).find(visit => visit.id === id);
      if (local?.time === browserTime) {
        try {
          await change(username, {action:'time', date, id, expectedTime:accountTime,
            time:choice === 'browser' ? browserTime : accountTime});
          legacy.removeIfTime(date, id, browserTime);
        } catch (error) {
          if (error.message !== 'import_changed' && error.message !== 'not_found') throw error;
        }
      }
      // Re-read both versions if either changed while the choice was displayed.
      return transfer(username);
    });
  }
  window.PocketAccountPlans = {open, change, logout, hasLegacy, importLegacy, resolveImportConflict};
})();
