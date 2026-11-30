(function () {
  'use strict';
  const URL = 'https://script.google.com/macros/s/AKfycbx7mtUyvA8O2Mez7ObwcCbCadbJ-hveOe9VWVY792BJqIxowLJWwo0b0HOkIYi0JnH_/exec';
  const encoder = new TextEncoder();
  function hex(bytes) {
    return Array.from(new Uint8Array(bytes), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  async function deriveSecret(password) {
    return hex(await crypto.subtle.digest('SHA-256', encoder.encode('SSG-HUB-REFRESH-V1\n' + password.trim())));
  }
  async function sign(secret, action, requestIds) {
    const message = {
      action: action, id: hex(crypto.getRandomValues(new Uint8Array(16))),
      issuedAt: Date.now(), requestIds: requestIds || []
    };
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const canonical = [message.action, message.id, message.issuedAt, message.requestIds.join(',')].join('\n');
    message.signature = hex(await crypto.subtle.sign('HMAC', key, encoder.encode(canonical)));
    return message;
  }
  async function request(password) {
    if (!URL) throw new Error('La consulta remota todavía no está configurada.');
    const message = await sign(await deriveSecret(password), 'request');
    await fetch(URL, {
      method: 'POST', mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(message), signal: AbortSignal.timeout(20000)
    });
    return { id: message.id, issuedAt: message.issuedAt };
  }
  const api = { url: URL, deriveSecret: deriveSecret, sign: sign, request: request };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.SSGRemote = api;
}());
