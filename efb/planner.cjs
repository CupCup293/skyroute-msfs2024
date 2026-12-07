'use strict';

require('../data/world.js');
require('../data/runways.js');
require('../data/terrain.js');
require('../data/map-geography.js');
require('../app/route.js');
require('../app/pln.js');
require('../app/fuel.js');
require('../app/catalog.js');
require('../app/sim.js');
require('../app/workbench.js');
require('../app/map-input.js');
require('../app/map-layers.js');
require('../app/map-atlas.js');
require('../app/appearance.js');
require('../app/diagnostics.js');
require('../app/route-review.js');
require('../app/airport-search.js');
require('../app/desktop-ui.js');
require('../app/alternate.js');
require('../app/ui.js');

function readAircraft(sim) {
  try {
    if (typeof sim?.GetSimVarValue !== 'function') return null;
    const lat = sim.GetSimVarValue('PLANE LATITUDE', 'degrees');
    const lon = sim.GetSimVarValue('PLANE LONGITUDE', 'degrees');
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 ||
        !Number.isFinite(lon) || Math.abs(lon) > 180) return null;
    let heading;
    try { heading = sim.GetSimVarValue('PLANE HEADING DEGREES TRUE', 'degrees'); } catch (_) {}
    return {lat, lon, heading: Number.isFinite(heading) ? ((heading % 360) + 360) % 360 : null};
  } catch (_) { return null; }
}

module.exports = function mountPlanner(element, host, onMapError) {
  // A working tablet UI doesn't imply this aircraft exposes route/avionics APIs.
  const canSend = typeof host.RegisterViewListener === 'function' &&
    typeof host.Coherent?.call === 'function';
  return host.SkyUI.mount(element, {
    world: host.SkyWorld,
    labelFont: '"SkyRoute Noto Sans", sans-serif',
    readAircraft: () => readAircraft(host.SimVar),
    onMapError,
    bridge: canSend ? host.SkySim.createBridge(host) : undefined
  });
};
