'use strict';

// This entry is evaluated by the EFB loader, which can run before the sim host
// and its event bus are ready. Keep the application bundle lazy until then.
const attempts = 150;
const delayMs = 100;
const bootKey = '__skyrouteEfbBoot';
(function start(host) {
  if (host[bootKey]) return;
  const state = host[bootKey] = { phase: 'waiting' };

  function failed(error) {
    state.phase = 'failed';
    console.error('[SkyRouteApp] EFB registration failed', error);
  }

  function register(attempt) {
    const efb = host.EFB_API;
    const sdk = typeof msfssdk === 'undefined' ? host.msfssdk : msfssdk;
    const simReady = typeof ViewListener !== "undefined" &&
      typeof ViewListener.ViewListener === "function" && typeof RegisterViewListener === "function";
    if (simReady && sdk?.DisplayComponent && typeof efb?.use === 'function') {
      try {
        const { SkyRouteApp } = require('./SkyRoute.tsx');
        efb.use(SkyRouteApp);
        state.phase = 'registered';
        return;
      } catch (error) {
        if (!/bus has not been initialized/i.test(String(error))) {
          failed(error);
          return;
        }
      }
    }
    if (attempt === attempts) {
      failed(new Error('The simulator SDK or EFB event bus did not become ready in 15 seconds.'));
      return;
    }
    host.setTimeout(() => register(attempt + 1), delayMs);
  }

  register(1);
})(window);
