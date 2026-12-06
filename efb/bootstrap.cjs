'use strict';

// Discovery must work in the EFB shell even before legacy gauge globals exist.
// Use the simulator's own EFB container, not an eagerly initialized SDK bundle.
const bootKey = '__skyrouteEfbBoot';
const internalName = 'SkyRouteApp';
const displayName = 'SkyRoute 2024';
const assetRoot = 'coui://html_ui/efb_ui/efb_apps/' + internalName;
const version = __SKYROUTE_EFB_VERSION__;

(function start(host) {
  if (host[bootKey]) return;
  const state = host[bootKey] = { phase: 'waiting' };
  let AppClass;
  let cssRequested = false;

  function report(message, error) {
    console.error('[SkyRouteApp ' + version + '] ' + message, error);
  }
  function loadStyles(efb) {
    if (cssRequested) return;
    cssRequested = true;
    try {
      if (typeof efb.loadCss === 'function') {
        Promise.resolve(efb.loadCss(assetRoot + '/skyroute.css'))
          .catch(error => report('Stylesheet failed', error));
      } else {
        const link = host.document.createElement('link');
        link.rel = 'stylesheet';
        link.href = assetRoot + '/skyroute.css';
        host.document.head.appendChild(link);
      }
    } catch (error) {
      report('Stylesheet failed', error);
    }
  }

  function createApp(sdk, efb) {
    class PlannerView extends sdk.DisplayComponent {
      constructor(props) {
        super(props);
        this.mountPoint = sdk.FSComponent.createRef();
        this.pageKeyActions = new Map();
      }
      render() {
        return sdk.FSComponent.buildComponent('div', {
          ref: this.mountPoint,
          style: 'height:100%;width:100%;overflow:auto;background:#101112;color:#e1e4e6'
        });
      }
      onAfterRender() {
        const element = this.mountPoint.instance;
        try {
          if (!this.unmount) this.unmount = require('./planner.cjs')(element, host);
        } catch (error) {
          element.textContent = 'Не удалось открыть карту SkyRoute ' + version + '. Подробности в консоли EFB.';
          report('Planner view failed', error);
        }
      }
      onOpen() {}
      onClose() {}
      onResume() {}
      onPause() {}
      onUpdate() {}
      routeGamepadInteractionEvent() {}
      handlePageKeyAction() {}
      destroy() {
        try {
          if (this.unmount) this.unmount();
        } finally {
          this.unmount = undefined;
          super.destroy();
        }
      }
    }

    return class SkyRouteApp {
      constructor() {
        this.available = sdk.Subject.create(true);
        this.BootMode = 0; // Cold: mount only when opened.
        this.SuspendMode = 0; // Sleep: keep the current view across switches.
        this._isReady = false;
        this._favoriteIndex = -1;
      }
      get name() { return displayName; }
      get internalName() { return internalName; }
      get icon() { return assetRoot + '/icon.svg'; }
      get compatibleAircraftModels() { return undefined; }
      get isReady() { return this._isReady; }
      get favoriteIndex() { return this._favoriteIndex; }
      set favoriteIndex(value) { this._favoriteIndex = value; }
      getIsSearchable() { return true; }
      getIsFavoritable() { return true; }
      getVersion() { return version; }
      async _install(props) {
        this.bus = props.bus;
        this.unitsSettingsManager = props.unitsSettingManager;
        this.efbSettingsManager = props.efbSettingsManager;
        this.notificationManager = props.notificationManager;
        this.onboardingManager = props.onboardingManager;
        this.options = props.options;
        if (typeof props.favoriteIndex === 'number') this._favoriteIndex = props.favoriteIndex;
        loadStyles(efb);
        this._isReady = true;
        try {
          if (typeof host.Coherent?.trigger === 'function') {
            host.Coherent.trigger('EFB_APP_INSTALLED', displayName, internalName);
          }
        } catch (error) {
          report('Install notification failed', error);
        }
      }
      render() {
        return sdk.FSComponent.buildComponent(PlannerView, { bus: this.bus });
      }
    };
  }

  function register(attempt) {
    const efb = host.EFB_API;
    const sdk = typeof msfssdk === 'undefined' ? host.msfssdk : msfssdk;
    if (typeof efb?.use === 'function' && typeof sdk?.DisplayComponent === 'function' &&
        typeof sdk.FSComponent?.createRef === 'function' && typeof sdk.Subject?.create === 'function') {
      try {
        AppClass = AppClass || createApp(sdk, efb);
        efb.use(AppClass);
        state.phase = 'registered';
        return;
      } catch (error) {
        if (!/bus has not been initialized/i.test(String(error))) {
          state.phase = 'failed';
          report('Registration failed', error);
          return;
        }
      }
    }
    if (attempt === 150) {
      state.phase = 'failed';
      report('Simulator EFB host did not become ready in 15 seconds', new Error('EFB host timeout'));
      return;
    }
    host.setTimeout(() => register(attempt + 1), 100);
  }

  register(1);
})(window);
