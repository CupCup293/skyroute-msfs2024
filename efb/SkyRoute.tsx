import { App, AppBootMode, AppSuspendMode, AppView, Efb } from '@microsoft/msfs-efb-api';
import { DisplayComponent, FSComponent } from '@microsoft/msfs-sdk';
import '../data/world.js';
import '../data/map-geography.js';
import '../app/route.js';
import '../app/pln.js';
import '../app/fuel.js';
import '../app/catalog.js';
import '../app/sim.js';
import '../app/workbench.js';
import '../app/map-input.js';
import '../app/map-layers.js';
import '../app/diagnostics.js';
import '../app/route-review.js';
import '../app/airport-search.js';
import '../app/desktop-ui.js';
import '../app/alternate.js';
import '../app/ui.js';

const assetRoot = 'coui://html_ui/efb_ui/efb_apps/SkyRouteApp';
const page = 'SkyRouteMap';

class RouteScreen extends DisplayComponent<Record<string, never>> {
  private host = FSComponent.createRef<HTMLDivElement>();
  private unmount?: () => void;

  render() {
    return <div ref={this.host} style="height:100%;overflow:auto" />;
  }

  onAfterRender() {
    this.unmount = globalThis.SkyUI.mount(this.host.instance, {
      world: globalThis.SkyWorld,
      bridge: globalThis.SkySim.createBridge(globalThis)
    });
  }

  destroy() {
    this.unmount?.();
    super.destroy();
  }
}

class SkyRouteView extends AppView {
  protected defaultView = page;
  protected registerViews() {
    this.appViewService.registerPage(page, () => <RouteScreen />);
  }
}

export class SkyRouteApp extends App {
  get internalName() { return 'SkyRouteApp'; }
  get name() { return 'SkyRoute 2024'; }
  get icon() { return assetRoot + '/icon.svg'; }
  get compatibleAircraftModels() { return undefined; }
  BootMode = AppBootMode.COLD;
  SuspendMode = AppSuspendMode.SLEEP;
  async install() {
    // Register the tile even if styling fails; report the error in the sim console.
    void Promise.resolve(Efb.loadCss(assetRoot + '/skyroute.css')).catch(error => {
      console.error('[SkyRouteApp] Cannot load styles', error);
    });
  }
  render() { return <SkyRouteView bus={this.bus} />; }
}
