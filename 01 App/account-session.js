(function initializeAccountSession() {
  'use strict';
  const signals = {
    account: ['pocket-tx-account-state', 'pocket-account-changed'],
    plans: ['pocket-tx-plans-state', 'pocket-plans-changed'],
    saved: ['pocket-tx-saved-state', 'pocket-saved-changed']
  };
  const channels = {};
  function notify(kind, source) {
    window.dispatchEvent(new CustomEvent(signals[kind][1], {detail:{source}}));
  }
  for (const [kind, [name]] of Object.entries(signals)) {
    try {
      channels[kind] = new BroadcastChannel(name);
      channels[kind].onmessage = () => notify(kind, 'other-tab');
    } catch { /* Older browsers use storage events below. */ }
    window.addEventListener('storage', event => {
      if (event.key === name && event.newValue) notify(kind, 'other-tab');
    });
  }

  function changed(kind, source) {
    if (channels[kind]) channels[kind].postMessage('changed');
    else {
      try { localStorage.setItem(signals[kind][0], crypto.randomUUID()); } catch { /* Sessions are also checked when a tab regains visibility. */ }
    }
    if (kind === 'account') notify(kind, source);
  }

  async function request(path, method = 'GET', data, username) {
    const headers = {Accept:'application/json'};
    if (username) headers['X-Pocket-Account'] = encodeURIComponent(username);
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch('/api/account/' + path, {
      method, headers, body:data === undefined ? undefined : JSON.stringify(data),
      cache:'no-store', credentials:'same-origin', referrerPolicy:'same-origin',
      signal:AbortSignal.timeout(20000)
    });
    const result = await response.json();
    if ((path === 'me' && response.ok && !result.user) || (response.status === 401 && username)) {
      window.dispatchEvent(new CustomEvent('pocket-session-missing', {detail:{username, path}}));
    }
    if (!response.ok) {
      const error = new Error(result.error || 'unavailable');
      error.status = response.status;
      throw error;
    }
    return result;
  }
  function showSecureConnection(feature, placeId) {
    const origin = document.querySelector('meta[name="pocket-lan-account-origin"]')?.content;
    if (!origin) return false;
    const target = new URL(origin);
    if (target.protocol !== 'https:' || target.hostname !== location.hostname) throw new Error('Invalid hotspot address');
    target.hash = feature === 'saved' ? 'saved?signin=1'
      : feature + (placeId ? '?' + new URLSearchParams({place:placeId}) : '');
    document.getElementById('wifi-account-link').href = target.href;
    document.getElementById('wifi-saved-import').hidden = true;
    const dialog = document.getElementById('wifi-account');
    if (!dialog.open) dialog.showModal();
    return true;
  }
  window.PocketAccountSession = {request, changed, showSecureConnection};
})();
