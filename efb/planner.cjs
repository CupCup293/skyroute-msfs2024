'use strict';

require('../data/world.js');
require('../data/map-geography.js');
require('../app/route.js');
require('../app/pln.js');
require('../app/fuel.js');
require('../app/catalog.js');
require('../app/sim.js');
require('../app/workbench.js');
require('../app/map-input.js');
require('../app/map-layers.js');
require('../app/diagnostics.js');
require('../app/route-review.js');
require('../app/airport-search.js');
require('../app/desktop-ui.js');
require('../app/alternate.js');
require('../app/ui.js');

module.exports = function mountPlanner(element, host) {
  // A working tablet UI doesn't imply this aircraft exposes route/avionics APIs.
  const canSend = typeof host.RegisterViewListener === 'function' &&
    typeof host.Coherent?.call === 'function' &&
    typeof host.AbortController === 'function';
  return host.SkyUI.mount(element, {
    world: host.SkyWorld,
    bridge: canSend ? host.SkySim.createBridge(host) : undefined
  });
};
