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
  let stopInbox,routeBridge,listeningForPage=false;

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

  function routeAvailable(){
    return typeof host.RegisterViewListener==='function'&&typeof host.Coherent?.call==='function';
  }
  function routeService(){
    require('../app/route.js');
    return routeBridge=routeBridge||require('../app/sim.js').createBridge(host,{preserveArrival:true,getApproaches:code=>readApproaches?.(code)});
  }
  function inspectRoute(plan){return routeService().inspect(plan);}
  function sendRoute(plan,onStage){
    if(!routeAvailable())throw Error('Маршруты MSFS ещё недоступны. Открой полёт и попробуй снова.');
    // The tablet and desktop share one listener and operation lock.
    return routeService().send(plan,onStage);
  }
  let readRunways,readApproaches;
  function startRelay(){
    if(!stopInbox&&typeof host.XMLHttpRequest==='function'){
      stopInbox=require('./inbox.cjs').start(host,{
        version,readPosition:()=>require('./position.cjs').read(host.SimVar),send:sendRoute,inspect:inspectRoute,readRunways,readApproaches
      });
    }
  }
  function stopRelay(){
    stopInbox?.();stopInbox=undefined;
    routeBridge?.dispose();routeBridge=undefined;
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
          class: 'sky-efb-root',
          style: 'height:100%;width:100%;overflow:auto;background:#101112;color:#e1e4e6'
        });
      }
      showMapError(code, error) {
        const element = this.mountPoint.instance;
        state.mapError = code;
        let message = 'Неизвестная ошибка';
        if (typeof error?.message === 'string') message = error.message;
        else if (typeof error === 'string') message = error;
        // Never inject exception text as markup or expose URL parameters.
        message = message.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s]+/gi, '[URL]').slice(0, 360);
        if (element) {
          element.setAttribute('role', 'alert');
          element.style.whiteSpace = 'pre-wrap';
          element.style.padding = '12px';
          element.textContent = 'Не удалось открыть карту SkyRoute ' + version +
            '\n' + code + ': ' + message;
        }
        report(code, error);
      }
      onAfterRender() {
        const element = this.mountPoint.instance;
        try {
          if (!element) throw new Error('Планшет не предоставил контейнер карты');
          if (!this.unmount) {
            this.unmount = require('./planner.cjs')(element, host, error => {
              this.showMapError('EFB-DRAW', error);
            },routeAvailable()?{send:sendRoute,inspect:inspectRoute,approaches:readApproaches}:undefined);
          }
        } catch (error) {
          this.showMapError('EFB-MOUNT', error);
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
        readRunways=require('./runways.cjs').create(sdk,this.bus);
        readApproaches=require('./approaches.cjs').create(sdk,this.bus);
        this.unitsSettingsManager = props.unitsSettingManager;
        this.efbSettingsManager = props.efbSettingsManager;
        this.notificationManager = props.notificationManager;
        this.onboardingManager = props.onboardingManager;
        this.options = props.options;
        if (typeof props.favoriteIndex === 'number') this._favoriteIndex = props.favoriteIndex;
        loadStyles(efb);
        this._isReady = true;
        startRelay();
        if(!listeningForPage){
          listeningForPage=true;
          host.addEventListener?.('pagehide',stopRelay);
          host.addEventListener?.('pageshow',startRelay);
        }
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

  // The host may schedule installation asynchronously. A successful use()
  // call means accepted, not installed or visible.
  function checkPublished(efb, attempt) {
    try {
      const inventory = typeof efb.apps === 'function' ? efb.apps() : null;
      const apps = Array.isArray(inventory) ? inventory : inventory?.getArray?.();
      if (Array.isArray(apps) && apps.some(app => app?.internalName === internalName && app.isReady)) {
        state.phase = 'visible';
        return;
      }
    } catch (error) {
      state.phase = 'inventory-unavailable';
      report('Cannot read the EFB app list', error);
      return;
    }
    if (attempt === 150) {
      state.phase = 'visibility-unconfirmed';
      report('EFB accepted the app but did not confirm it in its launcher list', new Error('EFB launcher visibility timeout'));
      return;
    }
    host.setTimeout(() => checkPublished(efb, attempt + 1), 100);
  }

  function register(attempt) {
    try {
      const efb = host.EFB_API;
      const sdk = typeof msfssdk === 'undefined' ? host.msfssdk : msfssdk;
      // The bus getter itself can throw before the host initializes it.
      if (typeof efb?.use === 'function' && typeof sdk?.DisplayComponent === 'function' &&
          typeof sdk.FSComponent?.createRef === 'function' && typeof sdk.Subject?.create === 'function' &&
          Boolean(efb.bus)) {
        AppClass = AppClass || createApp(sdk, efb);
        efb.use(AppClass);
        state.phase = 'submitted';
        checkPublished(efb, 1);
        return;
      }
    } catch (error) {
      if (!/bus (has not been|is not|not yet) initialized/i.test(String(error))) {
        state.phase = 'failed';
        report('Registration failed', error);
        return;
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
