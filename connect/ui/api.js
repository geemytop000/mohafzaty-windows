'use strict';
// Thin client for the local Connect server. It never sees a message body: the device parses, the server
// stores fields. Every call carries the session token in a header, never in a URL.
(function () {
  function create(token) {
    async function call(method, path, body) {
      const res = await fetch(path, {
        method,
        headers: Object.assign({ authorization: 'Bearer ' + token }, body ? { 'content-type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
      });
      if (res.status === 401) throw new Error('unauthenticated');
      const type = res.headers.get('content-type') || '';
      const payload = type.includes('application/json') ? await res.json() : await res.text();
      if (!res.ok) throw new Error((payload && payload.error) || 'http_' + res.status);
      return payload;
    }
    return {
      me: () => call('GET', '/api/me'),
      list: (q) => { const p = new URLSearchParams(q || {}); return call('GET', '/api/items' + (p.toString() ? '?' + p : '')); },
      decide: (id, payload) => call('POST', '/api/items/' + encodeURIComponent(id) + '/decide', payload),
      erase: (id, reason) => call('POST', '/api/items/' + encodeURIComponent(id) + '/erase', { reason: reason || 'owner_request' }),
      counts: () => call('GET', '/api/counts'),
      autoSaveSettings: () => call('GET', '/api/settings/autosave'),
      saveAutoSave: (payload) => call('POST', '/api/settings/autosave', payload),
      createPairing: () => call('POST', '/api/pairing', {}),
      devices: () => call('GET', '/api/devices'),
      revokeDevice: (id) => call('POST', '/api/devices/' + encodeURIComponent(id) + '/revoke', {}),
    };
  }
  window.ConnectApi = { create };
})();
