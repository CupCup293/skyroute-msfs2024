(function (root) {
  'use strict';
  function deadline(task, label, ms = 5000) {
    let timer;
    return Promise.race([Promise.resolve(task), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(label)), ms);
    })]).finally(() => clearTimeout(timer));
  }
  function sameRoute(expected, actual) {
    const near = (a,b) => Number.isFinite(b) && Math.abs(a-b) < 0.0001;
    return expected.departureAirport.ident === actual?.departureAirport?.ident &&
      expected.destinationAirport.ident === actual?.destinationAirport?.ident &&
      expected.isVfr === actual?.isVfr &&
      near(expected.cruiseAltitude.altitude, actual?.cruiseAltitude?.altitude) &&
      expected.enroute.length === actual?.enroute?.length &&
      expected.enroute.every((leg,i) => {
        const a = actual.enroute[i];
        return a?.hasLatLon === true && near(leg.lat,a.lat) &&
          near(0,root.SkyRoute.wrapLon(leg.lon-a.lon));
      });
  }
  function createBridge(host, {ms = 5000} = {}) {
    let listener, ready, sending = false;
    function connect() {
      if (!ready) {
        ready = deadline(new Promise((resolve,reject) => {
          try {
            listener = host.RegisterViewListener('JS_LISTENER_PLANNEDROUTE', () => resolve());
          } catch (e) { reject(e); }
        }), 'MSFS не открыл интерфейс маршрутов.', ms);
        ready.catch(() => { listener?.unregister?.(); listener = undefined; ready = undefined; });
      }
      return ready;
    }
    function call(name, ...args) {
      return deadline(host.Coherent.call(name, ...args), 'MSFS не ответил: ' + name, ms);
    }
    async function send(plan, onStage = () => {}) {
      if (sending) throw Error('Маршрут уже отправляется.');
      if (typeof host.RegisterViewListener !== 'function' || typeof host.Coherent?.call !== 'function')
        throw Error('Для отправки открой SkyRoute на планшете MSFS 2024.');
      const route = root.SkyRoute.toSimRoute(plan);
      sending = true;
      try {
        onStage('Подключение к планировщику MSFS…');
        await connect();
        onStage('Загрузка маршрута в планшет…');
        // The SDK marks the two SEND call pages as work-in-progress.
        // Confirm the write by reading the route back; never treat undefined as proof.
        if (await call('SEND_ROUTE_TO_EFB', route) === false)
          throw Error('Планшет MSFS отклонил маршрут.');
        let imported = false;
        for (let attempt = 0; attempt < 4; attempt++) {
          if (sameRoute(route, await call('GET_EFB_ROUTE'))) { imported = true; break; }
          if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 150));
        }
        if (!imported) throw Error('MSFS не подтвердил, что в планшет загрузились все точки.');
        onStage('Передача маршрута в авионику…');
        let callback;
        try {
          const broadcast = new Promise((resolve,reject) => {
            try {
              callback = r => { if (sameRoute(route, r)) resolve(); };
              if (listener?.on) listener.on('AvionicsRouteSync', callback);
              else reject(Error('Нет подтверждения рассылки авионике.'));
            } catch (e) { reject(e); }
          });
          const confirmed = deadline(broadcast, 'Авионика не подтвердила рассылку.', ms);
          confirmed.catch(() => {});
          if (await call('SEND_ROUTE_TO_AVIONICS', route) === false)
            return {state:'tablet-only', message:'Маршрут в планшете. MSFS отклонил передачу в авионику.'};
          await confirmed;
          return {state:'broadcast', message:'Маршрут загружен, MSFS разослал его в авионику. Сверь точки в FMS перед включением NAV.'};
        } catch (e) {
          return {state:'tablet-only', message:'Маршрут в планшете. Передача в авионику не подтверждена: ' + e.message};
        } finally {
          if (callback) listener?.off?.('AvionicsRouteSync', callback);
        }
      } finally { sending = false; }
    }
    return {send};
  }
  root.SkySim = {createBridge, sameRoute};
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SkySim;
})(globalThis);
