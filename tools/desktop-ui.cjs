'use strict';
// Compile shadcn primitives to static markup. The renderer keeps its existing
// event/state ownership; no React runtime is shipped to Electron or the EFB.
const path = require('node:path');
const fs = require('node:fs/promises');
const esbuild = require('esbuild');
const project = path.resolve(__dirname, '..');
async function build() {
  const out = await esbuild.build({
    absWorkingDir: project, entryPoints: ['components/desktop-chrome.jsx'],
    bundle: true, packages: 'external', platform: 'node', format: 'cjs',
    outfile: 'desktop-chrome.cjs', write: false
  });
  const { createRequire } = require('node:module');
  const generated = { exports: {} };
  const requireProject = createRequire(path.join(project, 'package.json'));
  // Evaluate only the bundled, checked-in build-time component source.
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(generated, generated.exports, requireProject);
  const target = path.join(project, 'app', 'desktop-chrome.generated.js');
  const script = "'use strict';\nglobalThis.SkyRouteNavChrome = " +
    JSON.stringify(generated.exports.chromeMarkup()) + ";\n";
  await fs.writeFile(target, script);
  const notices = await Promise.all([
    fs.readFile(path.join(project, 'components/ui/SHADCN-LICENSE.md'), 'utf8'),
    fs.readFile(path.join(project, 'node_modules/lucide-react/LICENSE'), 'utf8')
  ]);
  await fs.writeFile(path.join(project, 'app', 'desktop-ui-notices.txt'),
    'shadcn/ui (adapted components)\n' + notices[0] + '\nLucide (toolbar icons)\n' + notices[1]);
  console.log('Built offline desktop controls from shadcn/ui.');
}
build().catch(error => { console.error(error); process.exitCode = 1; });
