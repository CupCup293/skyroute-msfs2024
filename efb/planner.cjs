'use strict';

require('../data/world.js');
require('../data/runways.js');
require('../data/terrain.js');
require('../data/map-geography.js');
require('../app/waypoint-edit.js');
require('../app/waypoint-input.js');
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

const position=require('./position.cjs');

module.exports = function mountPlanner(element, host, onMapError, bridge) {
  return host.SkyUI.mount(element, {
    world: host.SkyWorld,
    labelFont: '"SkyRoute Noto Sans", sans-serif',
    readAircraft: () => position.read(host.SimVar),
    onMapError,
    bridge
  });
};
