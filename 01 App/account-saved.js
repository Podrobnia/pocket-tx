(function initializeSavedPlaces() {
  'use strict';
  const session = window.PocketAccountSession;
  const legacyKey = 'dobrich-atlas:saved:v1';
  const ownerKey = 'pocket-tx:saved-import-owner';
  const validId = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id);
  const publicHotspot = !!document.querySelector('meta[name="pocket-lan-account-origin"]');
  let username = '', ids = new Set(), status = publicHotspot ? 'signed-out' : 'loading';
  let revision = 0, writing = false, refreshNeeded = false;
  let writeQueue = [];

  function publish(name, places, nextStatus) {
    const changed = username !== name || status !== nextStatus ||
      ids.size !== places.length || places.some(id => !ids.has(id));
    username = name;
    ids = new Set(places);
    status = nextStatus;
    if (changed) window.dispatchEvent(new Event('pocket-saved-state'));
  }

  function clear(nextStatus = 'loading') {
    revision++;
    for (const queued of writeQueue) queued.resolve(false);
    writeQueue = [];
    writing = refreshNeeded = false;
    publish('', [], nextStatus);
  }

  // Rechecking a signed-out tab keeps its temporary list. Losing an account
  // always starts a new, empty guest session, even if a write was in flight.
  function signedOut() {
    if (status !== 'signed-out') clear('signed-out');
  }

  async function refresh(user) {
    if (publicHotspot) return signedOut();
    if (writing) { refreshNeeded = true; return; }
    const ticket = ++revision;
    try {
      user ||= (await session.request('me')).user;
      if (ticket !== revision) return;
      if (!user) return signedOut();
      if (status === 'signed-out' || (username && username !== user.username)) publish('', [], 'loading');
      const result = await session.request('saved', 'GET', undefined, user.username);
      if (ticket === revision) publish(user.username, result.ids, 'ready');
    } catch (error) {
      if (ticket !== revision) return;
      if (error.status === 401) signedOut();
      else if (status !== 'signed-out') publish('', [], 'error');
    }
  }

  function legacy(owner) {
    try {
      const claimed = localStorage.getItem(ownerKey);
      if (claimed && claimed !== owner) return [];
      const items = JSON.parse(localStorage.getItem(legacyKey) || '[]');
      return Array.isArray(items) ? [...new Set(items.filter(validId))] : [];
    } catch { return []; }
  }

  async function transfer(owner, incoming) {
    // Older versions shared a browser-wide list. Only claim it on explicit import.
    let items = incoming || legacy(owner);
    if (!items.length) throw new Error('import_changed');
    if (!incoming) {
      await session.request('saved', 'GET', undefined, owner);
      const current = new Set(legacy(owner));
      items = items.filter(id => current.has(id));
      if (!items.length) throw new Error('import_changed');
      localStorage.setItem(ownerKey, owner);
    }
    let result;
    for (let i = 0; i < items.length; i += 200) {
      const batch = items.slice(i, i + 200);
      result = await session.request('saved', 'POST', {action:'import', ids:batch}, owner);
      if (!batch.every(id => result.ids.includes(id))) throw new Error('import_changed');
      session.changed('saved', 'saved');
      if (incoming) continue;
      // Remove only acknowledged bookmarks. Keep any edits made in another tab.
      if (localStorage.getItem(ownerKey) !== owner) throw new Error('import_changed');
      const remaining = legacy(owner).filter(id => !batch.includes(id));
      if (remaining.length) localStorage.setItem(legacyKey, JSON.stringify(remaining));
      else localStorage.removeItem(legacyKey);
    }
    if (!incoming && !legacy(owner).length) localStorage.removeItem(ownerKey);
    return result;
  }

  async function change(owner, operation) {
    if (!owner) {
      // Guest IDs live only in this page. Never send or broadcast them.
      if (status !== 'signed-out' || !validId(operation.id)) return false;
      const next = new Set(ids);
      if (operation.action === 'add') next.add(operation.id);
      else if (operation.action === 'remove') next.delete(operation.id);
      else return false;
      publish('', [...next], 'signed-out');
      return true;
    }
    if (publicHotspot || (username && username !== owner)) return false;
    if (writing) {
      return new Promise((resolve, reject) => writeQueue.push({owner, operation, resolve, reject}));
    }
    const ticket = ++revision;
    writing = true;
    try {
      let result;
      if (operation.action === 'import') {
        const run = () => transfer(owner, operation.ids);
        result = await (navigator.locks ? navigator.locks.request(ownerKey, run) : run());
      } else {
        result = await session.request('saved', 'POST', operation, owner);
        session.changed('saved', 'saved');
      }
      if (ticket !== revision) return false;
      publish(owner, result.ids, 'ready');
      return true;
    } catch (error) {
      if (ticket !== revision) return false;
      if (error.status === 401) signedOut();
      else refreshNeeded = true;
      throw error;
    } finally {
      if (ticket === revision) {
        writing = false;
        const next = writeQueue.shift();
        if (next) change(next.owner, next.operation).then(next.resolve, next.reject);
        else if (refreshNeeded) { refreshNeeded = false; refresh(); }
      }
    }
  }

  window.addEventListener('pocket-account-changed', () => { clear(); refresh(); });
  window.addEventListener('pocket-session-missing', ({detail}) => {
    if (username && detail.path !== 'saved' && (!detail.username || username === detail.username)) signedOut();
  });
  window.addEventListener('pocket-saved-changed', () => refresh());
  window.addEventListener('pagehide', () => clear());
  window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('storage', ({key}) => {
    if (key === null || key === legacyKey || key === ownerKey) window.dispatchEvent(new Event('pocket-saved-state'));
  });

  window.PocketSaved = {
    refresh, change, legacy, validId,
    has: id => ids.has(id),
    get username() { return username; },
    get status() { return status; }
  };
})();
