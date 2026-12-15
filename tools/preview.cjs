'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const get = p => fs.readFileSync(path.join(root,p),'utf8');
const parts = ['data/world.js','data/runways.js','data/terrain.js','data/map-geography.js','app/waypoint-edit.js','app/waypoint-input.js','app/route.js','app/flights.js','app/taxi.js','app/autoroute.js','app/journey.js','app/pilot.js','app/pilot-panel.js','app/ops.js','app/ops-panel.js','app/desk.js','app/pln.js','app/fuel.js','app/catalog.js','app/sim.js','app/workbench.js','app/map-input.js','app/map-layers.js','app/map-atlas.js','app/appearance.js','app/diagnostics.js','app/route-review.js','app/airport-search.js','app/desktop-ui.js','app/alternate.js','app/desktop-chrome.generated.js','app/nav-chrome.js','app/arrival-view.js','app/ui.js','app/preview.js'];
const document = get('index.html')
  .replace('<link rel="stylesheet" href="app/style.css">','<style>'+get('app/style.css')+'</style>')
  .replace('<link rel="stylesheet" href="app/appearance.css">','<style>'+get('app/appearance.css')+'</style>')
  .replace('<link rel="stylesheet" href="app/desk.css">','<style>'+get('app/desk.css')+'</style>')
  .replace('<link rel="stylesheet" href="app/nav-chrome.css">','<style>'+get('app/nav-chrome.css')+'</style>')
  .replace(/  <script defer.*\n/g,'')
  .replace('</body>','<script>'+parts.map(get).join('\n').replace(/<\/script/gi,'<\\/script')+'</script></body>');
const out = path.join(root,'dist','SkyRoute-2024-offline.html');
fs.mkdirSync(path.dirname(out),{recursive:true});
fs.writeFileSync(out,document);
console.log(out);

