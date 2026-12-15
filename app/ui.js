(function (root) {
  'use strict';
  // Use core DOM operations also available in simulator webviews.
  function domBefore(ref,node){ref.parentNode.insertBefore(node,ref);}
  function domPrepend(parent,...nodes){const first=parent.firstChild;for(const node of nodes)parent.insertBefore(node,first);}
  function domAfter(ref,node){ref.parentNode.insertBefore(node,ref.nextSibling);}
  function domAppend(parent,...nodes){for(const node of nodes)parent.appendChild(node);}
  function domReset(parent,...nodes){while(parent.firstChild)parent.removeChild(parent.firstChild);for(const node of nodes)parent.appendChild(node);}
  function domRemove(node){if(node.parentNode)node.parentNode.removeChild(node);}
  function mount(el, {world, bridge, readAircraft:simAircraft, onMapError, labelFont = '"Segoe UI", Tahoma, sans-serif'} = {}) {
    const R = root.SkyRoute;
    const Waypoints = root.SkyWaypointEdit;
    const airports = world.airports.map(R.parseAirport);
    const airportByCode = new Map(airports.map(a => [a.code, a]));
    const F = root.SkyFuel, C = root.SkyCatalog, A=root.SkyAlternate;
    const nativeBridge=root.SkyDesktop;
    const nativeMode=root.SkyDesktopUI.isDesktop(nativeBridge);
    const nativeSend=nativeMode&&typeof nativeBridge.sendRoute==='function';
    const nativeInspect=nativeMode&&typeof nativeBridge.inspectRoute==='function';
    const canSend=Boolean(bridge||nativeSend);
    const xplaneRead=nativeMode&&typeof nativeBridge.xplanePosition==='function';
    let xplaneFix=null, simLinkStatus='not-connected',simPluginVersion='';
    const readAircraft=typeof simAircraft==='function'?simAircraft:xplaneRead?()=>xplaneFix:null;
    let nativeFiles;
    let alternatePanel;
    const aircraftNames={piston:'Cessna 172 Skyhawk',turboprop:'Daher TBM 930',jet:'Airbus A320neo',b38m:'Boeing 737 MAX 8'};
    const libraryPanel=(kind,title,label,placeholder)=>`
      <div class="sky-library-panel" data-library="${kind}">
        <label>${title}<select data-library-choice aria-label="${title}"><option value="">Не выбрано</option></select></label>
        <div class="sky-actions"><button data-library-action="open" disabled>Открыть</button><button data-library-action="remove" disabled>Удалить…</button></div>
        <label>${label}<input data-library-name aria-label="${label}" placeholder="${placeholder}" maxlength="60" autocomplete="off"></label>
        <div class="sky-actions"><button data-library-action="new">Сохранить новый</button><button data-library-action="update" disabled>Обновить</button></div>
        <p data-library-status role="status" aria-live="polite"></p>
        <div class="sky-actions" data-library-confirm hidden aria-label="Подтверждение удаления">
          <button data-library-action="confirm">Удалить запись</button><button data-library-action="cancel">Отмена</button>
        </div>
      </div>`;
    const fuelService = bridge && root.SimVar ? F.service(root.SimVar) : null;
    const fuelFields = [
      ['speed','Крейсерская, kt'], ['burn','Расход, кг/ч'], ['wind','Встречный ветер, kt'],
      ['taxi','Руление, кг'], ['climb','Добавка на набор, кг'], ['reserve','Резерв, мин'],
      ['alternate','До запасного, NM'], ['margin','Доп. запас, %'],
      ['empty','Пустой, кг'], ['max','Макс. масса, кг'], ['cargo','Прочий груз, кг']
    ];
    const passengerFields=[['count','Пассажиров'],['pax','Один пассажир, кг'],['bags','Багаж на человека, кг']];
    const fuelInputs=fields=>fields.map(([key,label])=>{
      const [min,max]=F.bounds[key];
      return '<label>'+label+'<input data-fuel="'+key+'" aria-label="'+label+'" type="number" step="'+
        (key==='count'?'1':'any')+'" min="'+min+'" max="'+max+'"></label>';
    }).join('');
    let storage;
    try { storage = root.localStorage; } catch (_) {}
    const library=C.catalog(storage);
    const L=root.SkyLayers;
    const geography=root.SkyGeography||{};
    const layers=L.load(storage);
    const mapBackground=L.background(world.land,geography);
    const maxZoom = root.SkyRouteNavChrome ? root.SkyNavChrome.maxZoom : 720;
    const {plan,view} = R.readDraft(storage,airportByCode,maxZoom);
    plan.via=Waypoints.normalizeNames(plan.via);
    let performance=F.load(storage),fuelResult=null,fueling=false;
    let lastAltitude = plan.alt;
    const history=R.planHistory(plan);
    const lookup=code=>airportByCode.get(code);
    const opsHistory=root.SkyOps.snapshots(storage,lookup,R);
    function rememberRoute(){
      if(plan.from&&plan.to){
        try{opsHistory.record(plan);}catch{/* Incomplete drafts stay in the editor. */}
      }
    }
    rememberRoute();
    function save(record=true) {
      if (R.validAltitude(plan.alt)) lastAltitude = plan.alt;
      if(record!==false)rememberRoute();
      if(record!==false)history.push({...plan,alt:lastAltitude});
      R.writeDraft(storage,plan,view,lastAltitude,maxZoom);
    }
    let runwayHits=[],mapMenuTarget=null;
    let statusTimer;
    let lastTransmission=null;
    let dockWidth=330,dockHidden=false;
    try{
      const dock=JSON.parse(storage?.getItem('skyroute.dock.v1')||'null');
      if(Number.isFinite(dock?.width))dockWidth=Math.min(520,Math.max(262,dock.width));
      dockHidden=dock?.hidden===true;
    }catch(_){}
    let following=false, dragPreview=null, waypointInput;
    let arrivalView=null,manualZoom=false;
    let frame = 0, mapInput, zoomMotion, pending = false, disposed = false, markers = [];
    let selectedPoint=null, aircraftFix=null, paintFailed=false,waypointsExpanded=false;
    let inspecting=false, movingPoint=null, inserting=false;
    const airportSearches=new Map();
    let trackCache;
    const reducedMotion = root.matchMedia?.('(prefers-reduced-motion: reduce)');
    const cleanups = [];
    el.classList.add('sky-shell');
    el.innerHTML = `
      <header class="sky-header"><h1>SkyRoute <small>2024</small> <span class="sky-desktop-build" data-desktop-build hidden></span></h1>
        <div class="sky-actions sky-header-actions">
        <button data-act="airport-search-open" aria-expanded="false" title="Поиск аэропорта (F4 или Ctrl+K)">Найти аэропорт</button>
        <details class="sky-header-menu" data-file-menu>
          <summary>Файл</summary>
          <div class="sky-header-menu-popup">
            <button data-act="pln-picker" ${bridge?'hidden':''}>Открыть .PLN</button>
            <button data-act="export" ${bridge?'hidden':''} disabled>Сохранить .PLN</button>
          </div>
        </details>
        <details class="sky-header-menu" data-view-menu ${typeof nativeBridge?.copyLogs==='function'?'':'hidden'}>
          <summary>Вид</summary>
          <div class="sky-header-menu-popup">
            <button type="button" data-act="copy-logs">Скопировать логи приложения</button>
          </div>
        </details>
        <input type="file" data-file="pln" accept=".pln,application/xml,text/xml" hidden>
        <div class="sky-header-history" role="group" aria-label="История маршрута">
          <button data-act="undo-route" title="Отменить правку (Ctrl+Z)" aria-label="Отменить правку маршрута" disabled>Отменить</button>
          <button data-act="redo-route" title="Повторить правку (Ctrl+Shift+Z)" aria-label="Повторить правку маршрута" disabled>Повторить</button>
        </div>
        <button data-act="fit">Показать маршрут</button>
        <button data-act="dock-toggle" aria-label="Боковая панель маршрута" aria-expanded="true">Панель</button>
        <button class="sky-settings-button" data-act="appearance" aria-expanded="false">Настройки</button>
        <button class="sky-send" data-act="send" ${canSend?'':'hidden'} disabled>Отправить в MSFS</button>
        <span class="sky-transfer-hint" data-send-state hidden></span>
        ${canSend?'':'<span class="sky-transfer-hint">Отправка доступна в SkyRoute для Windows и MSFS</span>'}</div></header>
      <section class="sky-browse-airport" data-airport-browse hidden aria-label="Поиск аэропорта без изменения маршрута">
        <div class="sky-input" data-browse-field><label>Найти по ICAO, IATA или названию
          <input aria-label="Поиск аэропорта" placeholder="Например, UUDL или Ярославль" autocomplete="off"></label>
          <div class="sky-options"></div>
        </div>
        <button data-act="airport-search-close" aria-label="Закрыть поиск аэропорта">×</button>
      </section>
      <section class="sky-settings-tray" data-settings-tray hidden aria-label="Настройки карты">
        <div class="sky-appearance-host" data-appearance-host></div>
        <p class="sky-kicker" data-xplane-status hidden></p>
        <p class="sky-kicker">Данные карты: OurAirports и Natural Earth.</p>
      </section>
      <div class="sky-import sky-actions" data-pln-stage hidden role="group" aria-label="Подтверждение открытия PLN">
        <span data-pln-summary></span><button data-act="pln-apply">Открыть маршрут</button><button data-act="pln-cancel">Отмена</button>
      </div>
      <div class="sky-work">
        <div class="sky-map-column">
          <section class="sky-map" aria-label="Карта планирования">
            <canvas tabindex="0" aria-label="Карта. Стрелки перемещают её, плюс и минус меняют масштаб."></canvas>
            <aside class="sky-landing" data-landing hidden aria-label="Landing Assistant">
              <strong role="alert" data-tod-alert></strong>
              <div data-landing-values></div>
            </aside>
            <div class="sky-map-tools">
            <div class="sky-toolbar">
              <button data-act="plus" aria-label="Приблизить" title="Приблизить (+)">+</button>
              <button data-act="minus" aria-label="Отдалить" title="Отдалить (−)">−</button>
              <button data-act="map-fit" aria-label="Уместить маршрут на карте" title="Уместить маршрут (Home)"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4"/></svg></button>
              <button data-act="ownship" aria-label="Показать мой самолёт" title="Показать мой самолёт" hidden disabled><svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1c.7 0 1 1 1 2v3l5 3v2L9 9v3l2 1v2l-3-1-3 1v-2l2-1V9l-5 2V9l5-3V3c0-1 .3-2 1-2Z"/></svg></button>
              <button data-act="follow-plane" aria-label="Следить за самолётом" aria-pressed="false" hidden disabled>Слежение</button>
              <button data-act="inspect-map" aria-label="Осмотреть точки маршрута" aria-pressed="false" title="Осмотреть точки маршрута">Точки</button>
              <button data-act="map-menu" aria-label="Действия на карте" title="Открыть меню в центре карты" aria-haspopup="true" aria-expanded="false">Действия</button>
              <details class="sky-connection" data-sim-link ${xplaneRead?'':'hidden'}>
                <summary data-sim-badge>Самолёт не подключён</summary>
                <div class="sky-connection-popup">
                  <p data-sim-instructions class="sky-kicker"></p>
                  <div class="sky-plugin-install" data-plugin-install hidden>
                    <p class="sky-kicker" data-plugin-summary role="status"></p>
                    <div class="sky-actions">
                      <button data-act="plugin-retry" type="button" hidden>Проверить плагин снова</button>
                      <button data-act="plugin-choose" type="button" hidden>Выбрать Community…</button>
                    </div>
                  </div>
                  <button data-act="sim-center" disabled>Найти мой самолёт</button>
                </div>
              </details>
              <details class="sky-map-layers" data-map-layers>
                <summary aria-label="Слои карты">Слои карты</summary>
                <div class="sky-layer-controls">
                  <label class="sky-layer-select">Аэродромы
                    <select data-layer="airports" aria-label="Аэродромы на карте">
                      <option value="auto">По масштабу</option>
                      <option value="large">Только крупные</option>
                      <option value="all">Все доступные</option>
                      <option value="off">Скрыты</option>
                    </select>
                  </label>
                  <label><input type="checkbox" data-layer="airportNames"> Коды аэродромов</label>
                  <label><input type="checkbox" data-layer="borders"> Границы стран</label>
                  <label><input type="checkbox" data-layer="countryNames"> Названия стран</label>
                  <label><input type="checkbox" data-layer="grid"> Координатная сетка</label>
                  <label><input type="checkbox" data-layer="runways"> Взлётно-посадочные полосы</label>
                  <div class="sky-layer-footer">
                    <span data-layer-count class="sky-kicker"></span>
                    <button type="button" data-layer-reset>Сбросить</button>
                  </div>
                </div>
              </details>
            </div>
            <div class="sky-point-tools" data-point-tools hidden>
              <span data-point-message role="status" aria-live="polite"></span>
              <button data-act="move-map-point" hidden>Переместить</button>
              <button data-act="insert-map-point" hidden>Вставить точку</button>
              <button data-act="cancel-map-move" hidden>Отмена</button>
            </div>
            </div>
            <div class="sky-map-context" data-map-menu hidden role="group" aria-label="Действия с выбранным местом">
              <strong data-map-menu-title></strong>
              <button data-act="ctx-departure">Назначить вылет</button>
              <button data-act="ctx-destination">Назначить прилёт</button>
              <button data-act="ctx-alternate">Назначить запасным</button>
              <button data-act="ctx-airport">Превью аэропорта</button>
              <button data-act="ctx-runways">Показать ВПП</button>
              <button data-act="ctx-add">Добавить точку</button>
              <button data-act="ctx-insert">Вставить точку в участок</button>
              <button data-act="ctx-edit-point" hidden>Изменить координаты</button>
              <button data-act="ctx-move-point" hidden>Переместить точку</button>
              <button data-act="ctx-delete-point" hidden>Удалить точку</button>
              <button data-act="ctx-close">Закрыть</button>
            </div>
            <small data-taxi-credit hidden>© OpenStreetMap contributors · ODbL</small>
            <p class="sky-status sky-map-status" role="status" aria-live="polite" hidden></p>
            <div class="sky-map-meta"><span class="sky-map-scale" data-out="scale"></span><span class="sky-map-coords" data-out="coords"></span></div>
            <div class="sky-map-hover" data-map-hover hidden>
              <strong data-map-code></strong><span data-map-airport></span>
            </div>
          </section>
          <details class="sky-bottom" open>
            <summary><span>План полёта</span><output data-out="stats"></output></summary>
            <div class="sky-bottom-views" role="group" aria-label="Вид плана полёта">
              <button type="button" data-act="bottom-route" aria-pressed="true">Точки маршрута</button>
              <button type="button" data-act="bottom-profile" aria-pressed="false">Профиль высоты</button>
            </div>
            <div class="sky-table" data-bottom-route>
              <div class="sky-legs"><table><thead><tr><th>Точка</th><th>Позиция</th><th data-leg-unit>Отрезок, NM</th><th>Ист. курс</th></tr></thead><tbody></tbody></table></div>
              <p data-route-empty class="sky-kicker sky-route-empty">Выбери вылет и прилёт или открой .PLN через меню «Файл».</p>
              <div class="sky-actions sky-selected-point-tools">
                <button data-act="expand-waypoints" aria-pressed="false" hidden>Развернуть список</button>
                <button data-act="selected-edit" hidden>Изменить</button>
                <button data-act="selected-up" aria-label="Поднять выбранную точку" hidden>↑</button>
                <button data-act="selected-down" aria-label="Опустить выбранную точку" hidden>↓</button>
                <button data-act="selected-remove" hidden>Убрать</button>
              </div>
            </div>
            <section class="sky-route-profile" data-bottom-profile hidden aria-label="Профиль высоты">
              <p class="sky-kicker" data-profile-note></p>
              <div data-profile-chart hidden>
                <div class="sky-elevations">
                  <label>Вылет, ft <input data-elevation="from" type="number" min="-1500" max="20000"></label>
                  <label>Прилёт, ft <input data-elevation="to" type="number" min="-1500" max="20000"></label>
                  <span data-profile-eta></span>
                </div>
                <strong data-profile-alt></strong>
                <canvas data-vertical width="1000" height="80" aria-label="Набор, крейсерский полёт и снижение"></canvas>
                <div class="sky-profile-track" data-profile-track></div>
                <div class="sky-profile-distance"><span data-profile-start></span><span data-profile-end></span></div>
              </div>
            </section>
          </details>
        </div>
        <div class="sky-dock-split" tabindex="0" role="separator" aria-orientation="vertical"
          aria-label="Ширина панели маршрута" aria-valuemin="262" aria-valuemax="520" aria-valuenow="330"></div>
        <aside class="sky-panel" aria-label="Аэропорты и параметры">
          <div class="sky-input" data-field="from"><label>Вылет<input placeholder="ICAO, IATA или название" autocomplete="off"></label><div class="sky-options"></div></div>
          <div class="sky-input" data-field="to"><label>Прилёт<input placeholder="ICAO, IATA или название" autocomplete="off"></label><div class="sky-options"></div></div>
          <section class="sky-airport-card" data-airport-card hidden tabindex="-1" aria-label="Превью аэропорта">
            <div class="sky-airport-card-head"><strong data-airport-title></strong><button data-act="airport-card-close" aria-label="Закрыть превью аэропорта">×</button></div>
            <p class="sky-kicker" data-airport-meta></p>
            <canvas class="sky-airport-diagram" aria-label="Схема взлётно-посадочных полос"></canvas>
            <p class="sky-kicker" data-airport-source></p>
            <dl class="sky-airport-runway-list" data-airport-runway-list hidden></dl>
            <div class="sky-actions sky-airport-card-actions">
              <button data-act="airport-card-center">Приблизить аэропорт</button>
              <button data-act="airport-card-from">Вылет</button>
              <button data-act="airport-card-to">Прилёт</button>
            </div>
          </section>
          <section class="sky-brief" aria-label="Самолёт и расчёт">
            <label>Самолёт<select data-fuel-profile aria-label="Самолёт"></select></label>
            <div class="sky-brief-summary" aria-label="Итог полёта">
              <div><span>В пути</span><strong data-brief="time">· · ·</strong></div>
              <div><span>Топливо</span><strong data-brief="fuel">· · ·</strong></div>
              <div><span>На взлёте</span><strong data-brief="weight">· · ·</strong></div>
            </div>
            <p class="sky-kicker" data-out="brief-note"></p>
            <button data-act="go-aircraft">Детали расчёта</button>
          </section>
          <p class="sky-kicker" data-out="hint"></p>
          <button data-act="coordinate">Ввести координаты…</button>
          <fieldset class="sky-editor" hidden>
            <legend>Координаты точки</legend>
            <div class="sky-fields">
              <label>Широта<input data-coord="lat" inputmode="decimal" placeholder="51.3800" autocomplete="off"></label>
              <label>Долгота<input data-coord="lon" inputmode="decimal" placeholder="20.6000" autocomplete="off"></label>
            </div>
            <p class="sky-editor-error" role="status"></p>
            <div class="sky-actions"><button data-act="commit-coordinate">Готово</button><button data-act="cancel-coordinate">Отмена</button></div>
          </fieldset>
          <details class="sky-performance sky-library" data-route-library open>
            <summary>Сохранённые маршруты</summary>
            ${libraryPanel('routes','Список маршрутов','Название маршрута','Например: Варшава — Краков')}
          </details>
          <details class="sky-performance sky-library" data-ofp>
            <summary>SimBrief · импорт рейса</summary>
            <div data-sb-online hidden>
              <label>Pilot ID <input data-pilot inputmode="numeric" maxlength="10" autocomplete="off"></label>
              <button data-fetch-ofp>Получить последний рейс</button>
              <p>По кнопке Pilot ID отправится в SimBrief.</p>
            </div>
            <label>OFP в JSON <input type="file" accept=".json,application/json" data-ofp-file></label>
            <p data-ofp-status role="status"></p>
            <div data-ofp-preview hidden>
              <p>Заменить текущий план? Процедуры переносятся только как точки.</p>
              <button data-ofp-apply>Заменить план</button>
              <button data-ofp-cancel>Отмена</button>
            </div>
          </details>
          <details class="sky-performance sky-library" data-logbook>
            <summary>Журнал полётов MSFS</summary>
            <p data-log-total></p>
            <div data-log-list style="max-height:260px;overflow:auto"></div>
          </details>
          <details class="sky-performance sky-library" data-backup-pane ${bridge?'hidden':''}>
            <summary>Резервная копия</summary>
            <div class="sky-actions"><button data-act="backup-export">Скачать копию</button><button data-act="backup-picker">Открыть копию</button></div>
            <input type="file" data-file="backup" accept=".json,application/json" hidden>
            <div class="sky-actions" data-backup-stage hidden><button data-act="backup-apply">Добавить в библиотеку</button><button data-act="backup-cancel">Отмена</button></div>
            <p class="sky-file-status" data-backup-status role="status" aria-live="polite"></p>
          </details>
          <details class="sky-performance" data-advanced>
            <summary>Дополнительно</summary>
            <details class="sky-performance sky-library" data-aircraft-library>
              <summary>Профили самолётов</summary>
              ${libraryPanel('aircraft','Список профилей','Название профиля','Например: C172 · клубный')}
            </details>
            <div class="sky-actions"><button data-act="profile-reset">Сбросить шаблон</button></div>
            <div class="sky-fuel-inputs">${fuelInputs(fuelFields)}</div>
            <label class="sky-fuel-passengers"><input type="checkbox" data-fuel="passengers"> Учитывать пассажиров и багаж</label>
            <div class="sky-fuel-inputs" data-passengers hidden>${fuelInputs(passengerFields)}</div>
            <div class="sky-fuel-results">
              <output data-out="fuel"></output>
            </div>
          </details>
          <button type="button" class="jd-launch" data-desk-open aria-haspopup="dialog">Центр полёта <kbd>F8</kbd></button>
          <details class="sky-performance sky-taxi" data-auto-route>
            <summary>AutoRoute · построить маршрут</summary>
            <label>Навигационные файлы X-Plane
              <input data-auto-files type="file" accept=".dat" multiple>
            </label>
            <small>Выбери earth_fix.dat, earth_awy.dat, earth_nav.dat и при необходимости файлы CIFP аэропортов. Можно добавлять по частям.</small>
            <p data-auto-info role="status">Без файлов доступен прямой путь DCT.</p>
            <button data-auto-reset hidden>Очистить навигационные данные</button>
            <label>Способ построения<select data-auto-mode>
              <option value="direct">DCT · большой круг</option>
              <option value="airway">По воздушным трассам</option>
            </select></label>
            <label>Вылет SID<select data-auto-sid></select></label>
            <label>Прилёт STAR<select data-auto-star></select></label>
            <button data-auto-build>Рассчитать маршрут</button>
            <p data-auto-result role="status"></p>
            <div data-auto-preview hidden>
              <small>Будут заменены промежуточные точки. Процедуры передаются как координаты без ограничений и команд.</small>
              <button data-auto-apply>Применить маршрут</button>
              <button data-auto-cancel>Отменить расчёт</button>
            </div>
          </details>
          <details class="sky-performance sky-taxi" data-taxi>
            <summary>Taxi GPS · руление</summary>
            <label>Аэропорт схемы<select data-taxi-airport><option value="from">Вылет</option><option value="to">Прилёт</option></select></label>
            <div data-taxi-online hidden>
              <button data-taxi-fetch>Загрузить схему</button>
              <small>Координаты аэропорта будут отправлены в Overpass.</small>
            </div>
            <label>Overpass JSON<input type="file" accept=".json,application/json" data-taxi-file></label>
            <p data-taxi-status role="status"></p>
            <div data-taxi-controls hidden>
              <label>Откуда<select data-taxi-start></select></label>
              <label>Куда<select data-taxi-end></select></label>
              <button data-taxi-build>Построить руление</button>
              <button data-taxi-clear>Убрать схему</button>
              <p data-taxi-summary></p>
              <strong data-taxi-next></strong>
              <canvas data-taxi-detail width="560" height="340" aria-label="Схема руления"></canvas>
              <small>≈ ближайшая точка сети. Проверь пересечения ВПП и разрешения диспетчера. Сцена MSFS может отличаться.</small>
            </div>
            <small>© OpenStreetMap contributors · ODbL · openstreetmap.org/copyright</small>
          </details>
          <details class="sky-performance" data-route-settings>
            <summary>Правила, высота и ВПП прилёта</summary>
            <details class="sky-weather">
              <summary>METAR · ветер на ВПП</summary>
              <p data-wx-station></p>
              <button type="button" data-wx-fetch hidden>Запросить METAR</button>
              <input data-wx-input maxlength="1024" aria-label="METAR прилёта" placeholder="EPKK 121200Z 26012KT …">
              <div role="status" data-wx-status></div>
              <div data-wx-result></div>
              <small>Средний ветер, без порывов. Проверь дату, ограничения и погоду в симуляторе.</small>
            </details>
            <label class="sky-arrival-runway">ВПП прилёта <select data-arrival-runway aria-label="ВПП прилёта"></select></label>
            <label class="sky-arrival-runway" data-approach-row hidden>Заход из MSFS
              <select data-arrival-approach aria-label="Заход из MSFS"></select>
            </label>
            <p class="sky-kicker" data-approach-note hidden></p>
            <div class="sky-fields"><label>Правила<select data-field="rules" aria-label="Правила"><option>VFR</option><option>IFR</option></select></label>
              <label>Высота, ft<input type="number" min="100" max="60000" step="1" value="6500" data-field="alt"></label>
            </div>
          </details>
          <section class="sky-sim-actions" data-sim-actions>
            <div class="sky-actions" ${bridge?'':'hidden'}>
              <button class="sky-send" data-act="send-from-pane" disabled>Передать маршрут</button>
            </div>
            <div class="sky-actions" ${fuelService?'':'hidden'}>
              <button data-act="aircraft-info">Взять массу из MSFS</button>
              <button data-act="refuel" disabled>Дозаправить по плану</button>
            </div>
            <p class="sky-fuel-status" role="status" aria-live="polite"></p>
          </section>
          <div class="sky-panel-actions"><button data-act="reverse" disabled>Обратный маршрут</button><button data-act="clear">Очистить маршрут</button></div>
        </aside>
      </div>
      `;
    if (root.SkyNavChrome) root.SkyNavChrome.mount(el);
    const q = sel => el.querySelector(sel);
    const canvas = q('.sky-map > canvas'), ctx = canvas.getContext('2d');
    const coordsReadout=q('[data-out=coords]');
    const mapTheme=()=>{
      const theme=appearance?.theme()||'dark';
      return el.dataset.navChrome==='true'&&theme==='dark'?'black':theme;
    };
    const dockPanel=q('.sky-panel'),dockSplit=q('.sky-dock-split');
    function applyDock(saveSetting=false){
      el.style.setProperty('--sky-dock-width',dockWidth+'px');
      el.dataset.dockHidden=String(dockHidden);
      dockPanel.hidden=dockSplit.hidden=dockHidden;
      dockSplit.setAttribute('aria-valuenow',String(dockWidth));
      q('[data-act=dock-toggle]').setAttribute('aria-expanded',String(!dockHidden));
      if(saveSetting){try{storage?.setItem('skyroute.dock.v1',JSON.stringify({width:dockWidth,hidden:dockHidden}));}catch(_){}}
      schedule();
    }
    if (!ctx && onMapError) throw Error('Планшет не предоставил Canvas 2D (getContext вернул null)');
    let airportCard=null,browsedAirport=null,returnFromAirport=null;
    const liveRunways=new Map();
    const runwayLookup=typeof nativeBridge?.msfsRunways==='function'&&nativeMode;
    let runwayRequest=null,runwaySession='',runwayEpoch=0,runwayListKey='';
    const stripsFor=code=>liveRunways.get(code)?.strips??root.SkyRunways?.[code]??[];
    async function updateRunwayLayer(){
      if(!runwayLookup||disposed)return;
      if(simPluginVersion!==runwaySession){
        runwaySession=simPluginVersion;
        runwayEpoch++;
        if(liveRunways.size){
          liveRunways.clear();runwayOptionsFor=null;
          if(plan.arrivalApproach)render();
          else {syncArrivalRunways();syncArrivalApproaches();}
          drawAirportCard();schedule();
        }
      }
      if(!runwaySession||runwayRequest)return;
      const candidates=new Set([airportCard?.code,plan.to?.code]);
      if(layers.runways&&view.zoom>=55){
        // Resolve nearby visible airports first, not the entire offline atlas.
        const {w,h}=size(),margin=45;
        if(w>0&&h>0){
          const nearby=[];
          for(const airport of airports){
            const [x,y]=project(airport.lat,airport.lon,w,h);
            if(x>=-margin&&x<=w+margin&&y>=-margin&&y<=h+margin)
              nearby.push({code:airport.code,dist:(x-w/2)**2+(y-h/2)**2});
          }
          nearby.sort((a,b)=>a.dist-b.dist).slice(0,6).forEach(({code})=>candidates.add(code));
        }
      }
      candidates.add(plan.to?.code);
      const now=Date.now();
      const code=Array.from(candidates).find(key=>key&&(liveRunways.get(key)?.next||0)<=now);
      if(!code)return;
      const epoch=runwayEpoch;
      runwayRequest=code;
      if(airportCard?.code===code)drawAirportCard();
      try{
        const reply=await nativeBridge.msfsRunways(code);
        if(disposed||epoch!==runwayEpoch)return;
        const previous=liveRunways.get(code);
        const strips=reply?.source==='MSFS'&&Array.isArray(reply.strips)?reply.strips:null;
        const changed=strips!==null&&JSON.stringify(strips)!==JSON.stringify(previous?.strips);
        if(!previous&&liveRunways.size>=80)liveRunways.delete(liveRunways.keys().next().value);
        liveRunways.delete(code);
        const approachLive=Array.isArray(reply?.approaches);
        const approaches=approachLive?R.approachOptions(reply.approaches):previous?.approaches;
        liveRunways.set(code,{strips:strips??previous?.strips,approaches,approachLive,
          next:Date.now()+(reply===null&&code===plan.to?.code?4500:
            strips===null||code===plan.to?.code&&!approachLive?20000:120000)});
        if(plan.to?.code===code){
          if(plan.arrivalApproach)render();
          else syncArrivalApproaches();
        }
        if(changed){
          if(airportCard?.code===code)drawAirportCard();
          if(plan.to?.code===code){runwayOptionsFor=null;syncArrivalRunways();}
          schedule();
        }
      }catch(_){
        if(!disposed&&epoch===runwayEpoch&&!liveRunways.has(code))liveRunways.set(code,{next:Date.now()+20000});
      }finally{
        runwayRequest=null;
        if(!disposed&&airportCard?.code===code)drawAirportCard();
      }
    }
    const appearance=root.SkyAppearance?.mount(q('[data-appearance-host]'),{
      shell:el,storage,onChange(){drawAirportCard();render();schedule();}
    });
    const terrain=root.SkyAtlas?.terrain(root,schedule);
    function measure(){
      return root.SkyAppearance?.measurements(appearance?.read().units)||{
        distanceUnit:'NM',speedUnit:'kt',altitudeUnit:'ft',distance:n=>n,speed:n=>n,altitude:n=>n};
    }
    function drawAirportCard(){
      if(!airportCard)return;
      const runways=stripsFor(airportCard.code),fromMSFS=Array.isArray(liveRunways.get(airportCard.code)?.strips);
      const title=airportCard.code+' · '+airportCard.name;
      q('[data-airport-title]').textContent=title;
      q('[data-airport-meta]').textContent=fromMSFS
        ?'MSFS: '+(runways.length?'ВПП на схеме: '+runways.length:'нет ВПП в данных симулятора.')
        :runways.length?'Офлайн-схема · ВПП: '+runways.length:'Нет координат ВПП в офлайн-базе.';
      const source=q('[data-airport-source]');
      if(fromMSFS){
        const hasExtensions=runways.some(strip=>strip.length===21&&strip.slice(17).some(length=>length>0));
        source.textContent=hasExtensions
          ?'Геометрия из MSFS. Концевые площадки показаны по длине из MSFS и ширине ВПП.'
          :'Геометрия из MSFS. Текстуры и рулёжки не копируются.';
      }
      else if(runwayRequest===airportCard.code)source.textContent='Запрашиваю ВПП у MSFS. Пока показаны офлайн-данные, если они есть.';
      else if(runwaySession&&liveRunways.has(airportCard.code))source.textContent='MSFS не вернул геометрию. Офлайн-схема может отличаться от сцены.';
      else source.textContent='Источник: офлайн-база OurAirports. Сцена MSFS может отличаться.';
      const list=q('[data-airport-runway-list]');
      list.hidden=!runways.length;
      const key=airportCard.code+':'+JSON.stringify(runways);
      if(key!==runwayListKey){
        runwayListKey=key;
        domReset(list,...runways.map((strip,index)=>{
          const item=document.createElement('div'), label=document.createElement('dt'), dimensions=document.createElement('dd');
          label.textContent=[strip[4],strip[5]].filter(Boolean).join(' / ')||'Полоса '+(index+1);
          const parts=[];
          if(strip[8]>0)parts.push(Math.round(strip[8])+' × '+(strip[6]>0?Math.round(strip[6]):'—')+' м');
          const closed=[strip[14]===1&&strip[4],strip[15]===1&&strip[5]].filter(Boolean);
          if(closed.length)parts.push('Закрыта: '+closed.join(', '));
          dimensions.textContent=parts.join(' · ')||'Размеры не указаны';
          domAppend(item,label,dimensions);
          return item;
        }));
      }
      const diagram=q('.sky-airport-diagram');diagram.hidden=!runways.length;
      if(arrivalView)arrivalView.updateDiagram(airportCard,runways,mapTheme());
      else if(runways.length)root.SkyAtlas?.airportDiagram(diagram,{airport:airportCard,runways,theme:mapTheme()});
    }
    function showAirportCard(airport,{fromSearch=false}={}){
      if(dockHidden){dockHidden=false;applyDock(true);}
      airportCard=airport;workbench.show('route');q('[data-airport-card]').hidden=false;drawAirportCard();
      const card=q('[data-airport-card]');
      returnFromAirport=fromSearch?q('[data-act=airport-search-open]'):null;
      if(fromSearch)card.focus({preventScroll:true});
      const panel=q('.sky-panel');
      const cardBox=card.getBoundingClientRect(), panelBox=panel.getBoundingClientRect();
      if(el.dataset.navChrome==='true'){
        panel.scrollTop=0;
      }else if(panel.scrollHeight>panel.clientHeight&&cardBox.bottom>panelBox.bottom)panel.scrollTop+=cardBox.bottom-panelBox.bottom+8;
    }
    const layerPanel=L.panel(el,{
      storage,
      settings:layers,
      onChange(){
        q('[data-map-hover]').hidden=true;
        schedule();
      },
      onOpen(){q('[data-map-hover]').hidden=true;schedule();}
    });
    const W=root.SkyWorkbench, Review=root.SkyRouteReview;
    const brief=q('.sky-brief');
    const routeBriefAnchor=document.createComment('route aircraft summary');
    domBefore(brief,routeBriefAnchor);
    const workbench=W.mount(q('.sky-panel'),el,{
      parts:{
        aircraft:['[data-advanced]'],
        library:['[data-route-library]','[data-ofp]','[data-logbook]','[data-aircraft-library]','[data-backup-pane]'],
        simulator:['[data-sim-actions]']
      },
      onChange(id,previous){
        if(id==='aircraft'){
          domPrepend(workbench.panel('aircraft'),brief);
        }else if(previous==='aircraft'){
          domAfter(routeBriefAnchor,brief);
        }
        q('[data-act=go-aircraft]').hidden=id==='aircraft';
        schedule();
      }
    });
    domAfter(q('.nav-endpoints')||q('[data-field=to]'),routeBriefAnchor);
    domAfter(routeBriefAnchor,brief);
    function revealPoint(point){
      if(following)setFollowing(false);
      zoomMotion=null;
      view.lon=R.wrapLon(point.lon);
      view.lat=Math.max(-88,Math.min(88,point.lat));
      view.zoom=Math.max(view.zoom,14);
      save();schedule();
      canvas.focus({preventScroll:true});
    }
    const routeReview=Review.mount(workbench.panel('route'),q('.sky-table'),{onReveal:revealPoint});
    alternatePanel=A.mount(workbench.panel('route'),{
      route:R,
      plan:()=>plan,
      search:query=>R.findAirports(airports,query),
      reveal:revealPoint,
      pick(airport){
        if(airport)plan.alternate=airport;
        else delete plan.alternate;
        alternatePanel.sync();
        save();render();
      }
    });
    const diagnostic=root.SkyDiagnostics.mount(workbench.panel('simulator'),
      {
        inspect:nativeInspect||typeof bridge?.inspect==='function'?inspectCurrentRoute:undefined,
        revealArrival(airport){
          if(lastTransmission?.stamp!==routeStamp(plan)||plan.to?.code!==airport){
            status('Маршрут изменился. Сначала сверь текущий план.',true);
            return false;
          }
          const legStart=plan.via[plan.via.length-1]||plan.from;
          if(!legStart)return false;
          const fitted=L.fitRoute([legStart,plan.to],{...size(),route:R,maxZoom});
          if(!fitted)return false;
          if(following)setFollowing(false);
          zoomMotion=null;
          Object.assign(view,fitted);
          save(false);schedule();canvas.focus({preventScroll:true});
          return true;
        }
      });
    const aircraftTitle=document.createElement('p');
    aircraftTitle.className='sky-kicker sky-aircraft-note';
    aircraftTitle.textContent='Выбор модели сразу обновляет расчёт. Параметры ниже нужны только для уточнения.';
    domPrepend(workbench.panel('aircraft'),aircraftTitle);
    const on = (target, type, fn, options) => {
      target.addEventListener(type, fn, options);
      cleanups.push(() => target.removeEventListener(type, fn, options));
    };
    const desktopView=el.dataset.navChrome==='true'?root.SkyNavChrome.connect(el,{
      on,storage,cleanups,
      openEndpoint(key,button){
        if(!plan[key]){q('[data-field='+key+'] input').focus();return;}
        showAirportCard(plan[key]);
        returnFromAirport=button;
        q('[data-airport-card]').focus({preventScroll:true});
      }
    }):null;
    if(desktopView&&root.SkyArrivalView){
      arrivalView=root.SkyArrivalView.mount(el,{
        on,cleanups,plan,atlas:root.SkyAtlas,settings:()=>appearance.read(),
        showArrival(){if(plan.to)zoomToAirport(plan.to,true);}
      });
    }
    let cursor, editingAirport = null, editingPoint = null;
    function status(message,error = false) {
      const out = q('.sky-status');
      out.textContent = message;
      out.dataset.error = String(error);
      out.hidden=!message;
      if(statusTimer)root.clearTimeout(statusTimer);
      if(message&&!error)statusTimer=root.setTimeout(()=>{if(!disposed)out.hidden=true;},6500);
    }
    function setMode() {
      q('[data-out=hint]').textContent='ПКМ: действия с аэропортом или точкой. Зажми ЛКМ на точке, чтобы перетащить; зажатое колёсико двигает карту.';
    }
    function elements() { return [plan.from,...plan.via,plan.to].filter(Boolean); }
    const number=(n,decimals=1)=>n.toLocaleString('ru-RU',{maximumFractionDigits:decimals});
    function reportFuel(message,error=false){
      const el=q('.sky-fuel-status');el.textContent=message;el.dataset.error=String(error);
    }
    function savePerformance() {
      F.save(storage,performance.profile,performance.settings,performance.selectedId);
    }
    function syncAircraftChoices() {
      const field=q('[data-fuel-profile]');
      function group(label,choices){
        const g=document.createElement('optgroup');g.label=label;
        for(const [id,title] of choices){
          const opt=document.createElement('option');opt.value=id;opt.textContent=title;domAppend(g,opt);
        }
        return g;
      }
      domReset(field,group('Встроенные расчётные профили',Object.entries(aircraftNames)));
      let prefs=[];
      try{prefs=library.list('aircraft');}catch(_){}
      if(prefs.length)domAppend(field,group('Мои профили',prefs.map(p=>['saved:'+p.id,p.name])));
      if(performance.selectedId && prefs.some(p=>p.id===performance.selectedId)){
        field.value='saved:'+performance.selectedId;
      }else field.value=performance.profile;
    }
    function applySavedAircraft(entry){
      const chosen=C.openAircraft(F,entry.value);
      performance={...chosen,selectedId:entry.id};
      savePerformance();syncFuel();reportFuel('');render();
    }
    function syncFuel() {
      syncAircraftChoices();
      for(const field of Array.from(el.querySelectorAll('[data-fuel]'))){
        const value=performance.settings[field.dataset.fuel];
        if(field.type==='checkbox') field.checked=value;
        else field.value=Number.isFinite(value)?value:'';
      }
      q('[data-passengers]').hidden=!performance.settings.passengers;
    }
    function renderFuel(total,problem) {
      fuelResult=null;
      let error='';
      if(problem || editingAirport) error='Выбери вылет и прилёт, чтобы рассчитать план.';
      else {
        try{fuelResult=F.estimate(total,A.fuelSettings(plan,performance.settings,R));}catch(e){error=e.message;}
      }
      const out=q('[data-out=fuel]');
      const note=q('[data-out=brief-note]');
      const f=fuelResult;
      const minutes=f?Math.round(f.hours*60):0;
      const set=(key,value)=>{q('[data-brief='+key+']').textContent=value;};
      set('time',f?Math.floor(minutes/60)+' ч '+String(minutes%60).padStart(2,'0')+' м':'—');
      set('fuel',f?number(f.block,0)+' кг':'—');
      set('weight',f?number(f.takeoff,0)+' кг':'—');
      note.dataset.error=String(Boolean(f?.overweight));
      note.textContent=f?
        f.overweight>0?'Перегруз ≈ '+number(f.overweight,0)+' кг. Проверь «Дополнительно».':
          'Оценка по профилю · резерв '+number(performance.settings.reserve,0)+' мин':
        error === 'Выбери вылет и прилёт, чтобы рассчитать план.'?'Укажи вылет и прилёт для расчёта.':error;
      if(f){
        const lines=[
          'Время в пути ≈ '+Math.floor(minutes/60)+' ч '+String(minutes%60).padStart(2,'0')+' мин',
          'Топливо до запуска ≈ '+number(f.block)+' кг',
          'На маршрут '+number(f.trip)+' · резерв '+number(f.reserve)+' кг',
          'Запасной '+(plan.alternate?plan.alternate.code+' · ':'')+number(f.alternate)+' кг · доп. запас '+number(f.contingency)+' кг',
          'Пассажиры, багаж и груз: '+number(f.payload)+' кг',
          'Масса к взлёту ≈ '+number(f.takeoff,0)+' кг',
          ...(f.overweight>0?['Перегруз: '+number(f.overweight,0)+' кг']:[])
        ];
        domReset(out,...lines.map(line=>{
          const row=document.createElement('span');row.textContent=line;return row;
        }));
      }else out.textContent=error;
      out.dataset.error=String(Boolean(f?.overweight));
      q('[data-act=refuel]').disabled=!fuelService||fueling||!f||f.overweight>0;
    }
    function airportLabel(a) { return a ? a.code + ' · ' + a.name : ''; }
    function syncAirports() {
      for (const kind of ['from','to']) {
        const search=airportSearches.get(kind);
        if(search)search.sync();
        else q('[data-field='+kind+'] input').value=airportLabel(plan[kind]);
      }
    }
    function nextMapMode() { setMode(!plan.from ? 'from' : !plan.to ? 'to' : 'via'); }
    function dropConflictingAlternate(){
      if(plan.to?.code&&plan.to.code===plan.alternate?.code){
        delete plan.alternate;
        alternatePanel.sync();
        status('Запасной сброшен, потому что выбран аэропорт прилёта с тем же кодом.');
      }
    }
    function setAirport(kind, a, move) {
      if(kind==='to'&&plan.to?.code!==a?.code){delete plan.arrivalRunway;delete plan.arrivalApproach;}
      plan[kind] = a;
      dropConflictingAlternate();
      editingAirport = null;
      syncAirports();
      if (move) { zoomMotion=null; view.lon = a.lon; view.lat = a.lat; view.zoom = Math.max(4,view.zoom); }
      if(move&&desktopView&&plan.from&&plan.to&&appearance.read().arrivalZoom&&
          elements().every(point=>R.distance(point,plan.from)<60))fit();
      nextMapMode();
      save(); render();
    }
    function pointName(point){return point?.code||(point?Waypoints.nameFor(point):'');}
    function smartWaypoint(){return appearance?.read().smartWaypoint!==false;}
    function coordinateStrings(point){
      return {lat:point.lat.toFixed(7),lon:point.lon.toFixed(7)};
    }
    function selectEditedWaypoint(result){
      plan.via=result.via;
      selectedPoint=result.point||plan.from||null;
      movingPoint=null;inserting=false;
      save();render();
    }
    function moveWaypoint(point,target){
      const index=plan.via.indexOf(point);
      if(index<0||pending)return false;
      try{
        const result=Waypoints.move(R,plan,index,coordinateStrings(target));
        selectEditedWaypoint(result);
        status('Точка '+pointName(result.point)+' перемещена.');
        return true;
      }catch(error){status(error.message,true);return false;}
    }
    function removeWaypoint(point){
      const index=plan.via.indexOf(point);
      if(index<0||pending)return;
      selectEditedWaypoint(Waypoints.remove(plan,index));
      status('Точка '+pointName(point)+' удалена. Ctrl+Z отменяет удаление.');
    }
    function openEditor(index, opener) {
      workbench.show('route');
      editingPoint={index, point:plan.via[index], opener};
      const editor=q('.sky-editor');
      editor.hidden=false;
      editor.querySelector('legend').textContent=index===plan.via.length?'Новая точка':'Правка '+pointName(plan.via[index]);
      for (const axis of ['lat','lon']) {
        const input=q('[data-coord='+axis+']');
        input.value=plan.via[index] ? String(Number(plan.via[index][axis].toFixed(7))) : '';
        input.removeAttribute('aria-invalid');
      }
      q('.sky-editor-error').textContent='';
      q('[data-coord=lat]').focus();
    }
    function closeEditor(restoreFocus=true) {
      if (!editingPoint) return;
      const opener=editingPoint.opener;
      editingPoint=null;
      q('.sky-editor').hidden=true;
      if (restoreFocus) (opener?.isConnected ? opener : q('[data-act=coordinate]')).focus();
    }
    function commitEditor() {
      if (!editingPoint) return;
      const {index,point}=editingPoint;
      const coords={lat:q('[data-coord=lat]').value,lon:q('[data-coord=lon]').value};
      try {
        if (point && plan.via[index]!==point) throw Error('Точка переместилась; выбери её снова.');
        const result=point?Waypoints.move(R,plan,index,coords):
          Waypoints.insert(R,plan,coords,{smart:smartWaypoint()});
        closeEditor();
        workbench.show('route');setMode('via');selectEditedWaypoint(result);
        status('Координаты '+pointName(result.point)+' сохранены.');
      } catch (e) {
        q('.sky-editor-error').textContent=e.message;
        for (const [axis,limit] of [['lat',90],['lon',180]]) {
          q('[data-coord='+axis+']').setAttribute('aria-invalid',String(!Number.isFinite(R.parseCoordinate(coords[axis],limit))));
        }
      }
    }
    function textCell(row,value) {
      const cell = document.createElement('td'); cell.textContent = value; domAppend(row,cell);
    }
    const wxInput=q('[data-wx-input]'),wxFetch=q('[data-wx-fetch]');
    const wxStatus=q('[data-wx-status]'),wxResult=q('[data-wx-result]');
    const online=typeof nativeBridge?.metar==='function';
    let wxStation='',wxRevision=0;
    function showWind(){
      wxResult.textContent='';
      if(!wxStation||!wxInput.value.trim())return;
      const wind=R.metarWind(wxInput.value,wxStation);
      if(!wind){
        wxResult.textContent='Проверь код '+wxStation+', время UTC и группу ветра в METAR.';
        return;
      }
      const kt=n=>Math.abs(n).toFixed(1);
      const rows=R.runwayWinds(stripsFor(wxStation),wind);
      const lines=[wind.time+' · '+(wind.direction===null?'VRB':wind.direction+'°')+
        ' · '+kt(wind.speed)+' kt'+(wind.gust?' · порывы '+kt(wind.gust)+' kt':'')];
      if(!rows.length)lines.push(!wind.speed?'Штиль':wind.variable?'Переменный ветер':'Нет доступных ВПП с координатами');
      else{
        const best=rows[0].head;
        lines.push(best>0.05?'По встречному ветру: '+rows.filter(r=>best-r.head<0.05).map(r=>r.id).join(', '):'Нет встречного ветра');
        for(const row of rows){
          lines.push(row.id+' · '+(row.head< -0.05?'попутный ':'встречный ')+kt(row.head)+
            ' · боковой '+kt(row.cross)+(Math.abs(row.cross)<0.05?'':row.cross>0?' справа':' слева')+' kt');
        }
      }
      wxResult.textContent=lines.join('\n');
    }
    function syncWeather(code){
      if(code!==wxStation){
        wxRevision++;wxStation=code;wxInput.value='';wxStatus.textContent='';
        wxFetch.disabled=false;
      }
      wxFetch.hidden=!online||!code;
      wxInput.disabled=!code;
      q('[data-wx-station]').textContent=code?code+(online?' · По кнопке код аэропорта отправится на aviationweather.gov.':' · Вставь сводку вручную.'):'Выбери аэропорт прилёта.';
      showWind();
    }
    on(wxInput,'input',()=>{
      wxRevision++;wxFetch.disabled=false;wxStatus.textContent='Ручной ввод · давность не проверяется';
      showWind();
    });
    on(wxFetch,'click',async()=>{
      if(!online||!wxStation)return;
      const token=++wxRevision;
      wxFetch.disabled=true;wxStatus.textContent='Загрузка…';
      wxInput.value='';showWind();
      let reply;
      try{reply=await nativeBridge.metar(wxStation);}catch{reply=null;}
      if(disposed||token!==wxRevision)return;
      wxFetch.disabled=false;
      if(reply?.status==='ok'){
        wxInput.value=reply.raw;wxStatus.textContent='Aviation Weather Center · сводка на момент запроса';
        showWind();
      }else{
        wxStatus.textContent=({empty:'Нет сводки.',wait:'Подожди 10 секунд.',stale:'Нет свежей сводки.'})[reply?.status]||'Ошибка загрузки. Вставь METAR вручную.';
      }
    });
    let runwayOptionsFor;
    function syncArrivalRunways(){
      const field=q('[data-arrival-runway]'),code=plan.to?.code||'';
      syncWeather(code);
      if(runwayOptionsFor!==code){
        runwayOptionsFor=code;
        const options=new Set();
        for(const strip of stripsFor(code)){
          for(const [raw,closed] of [[strip[4],strip[14]],[strip[5],strip[15]]]){
            const value=R.arrivalRunway(raw);if(value&&closed!==1)options.add(value);
          }
        }
        if(plan.arrivalRunway)options.add(plan.arrivalRunway);
        domReset(field);
        for(const value of ['',...Array.from(options).sort()]){
          const option=document.createElement('option');
          option.value=value;option.textContent=value||'Не выбрана';
          domAppend(field,option);
        }
      }
      field.value=plan.arrivalRunway||'';
      field.disabled=field.options.length<=1;
    }
    let approachOptionKey='';
    function syncArrivalApproaches(){
      const code=plan.to?.code;
      const cached=liveRunways.get(code);
      const source=cached?.approachLive?cached.approaches:null;
      const active=R.approachKey(plan.arrivalApproach);
      const field=q('[data-arrival-approach]'),row=q('[data-approach-row]'),note=q('[data-approach-note]');
      row.hidden=!code||plan.rules!=='IFR'||!runwayLookup;
      note.hidden=row.hidden;
      if(row.hidden)return;
      const choices=(source||[]).filter(item=>!plan.arrivalRunway||item.runway===plan.arrivalRunway);
      const key=JSON.stringify([code,choices,active]);
      if(key!==approachOptionKey){
        approachOptionKey=key;
        const options=new Map([['','Как в планшете MSFS']]);
        for(const item of choices)options.set(R.approachKey(item),[item.type,item.runway,item.suffix].filter(Boolean).join(' '));
        if(active&&!options.has(active))options.set(active,'Выбранный заход недоступен');
        domReset(field,...Array.from(options,([value,label])=>{
          const option=document.createElement('option');
          option.value=value;option.textContent=label;
          return option;
        }));
      }
      field.value=active||'';
      field.disabled=pending||(!active&&!choices.length);
      note.textContent=choices.length?'Только при прямой отправке в MSFS. Переход не выбирается автоматически.':
        Array.isArray(source)?'Для этой полосы MSFS не вернул опубликованных заходов.':
        'Для списка заходов нужен запущенный MSFS с обновлённым плагином.';
    }
    function routeStamp(p){return JSON.stringify([p.from?.code,p.to?.code,p.alt,p.rules,p.arrivalRunway,
      R.approachKey(p.arrivalApproach),p.via.map(point=>[point.lat,point.lon])]);}
    function pointActions(count){
      const idx=plan.via.indexOf(selectedPoint);
      q('[data-route-empty]').hidden=count>0;
      q('[data-act=expand-waypoints]').hidden=count<7;
      for(const [name,allowed] of [['selected-edit',idx>=0],['selected-up',idx>0],
        ['selected-down',idx<plan.via.length-1],['selected-remove',idx>=0]]){
        const button=q('[data-act='+name+']');button.hidden=idx<0;
        button.disabled=!allowed;button.title=idx<0?'':(pointName(selectedPoint));
      }
    }
    const heightStore=root.SkyOps.heights(storage);
    const elevations=heightStore.values;
    const fields=['from','to'].map(side=>q('[data-elevation='+side+']'));
    let etaDistance=0;
    function refreshEta(){
      q('[data-profile-eta]').textContent='ETA при вылете сейчас · '+R.arrivalUTC(etaDistance,fuelResult?.gs);
    }
    function drawProfile(info,units){
      const airports=[plan.from,plan.to];
      fields.forEach((field,i)=>{
        field.value=elevations.get(airports[i].code)??'';
        field.placeholder='0';
        field.oninput=()=>{
          heightStore.update(airports[i].code,field.value);
          plot();
        };
      });
      function plot(){
        const heights=fields.map(field=>field.validity.valid?Number(field.value):NaN);
        const model=R.verticalProfile(info.distance,info.altitude,...heights);
        const chart=q('[data-vertical]');
        chart.hidden=!model;
        const summary=q('[data-profile-alt]');
        if(!model){
          summary.textContent=heights.every(Number.isFinite)?'Профиль 3° невозможен. Проверь высоты и длину маршрута.':'Укажи обе высоты в футах.';
          return;
        }
        const distance=n=>units.distance(n).toFixed(1)+' '+units.distanceUnit;
        summary.textContent=(model.limited?'Эшелон недостижим · пик ':'Высота ')+
          units.altitude(model.peak).toFixed(0)+' '+units.altitudeUnit+
          ' · TOC через '+distance(model.toc)+' · TOD за '+distance(model.descent)+' до прилёта';
        const low=Math.min(...heights,0);
        const y=h=>74-64*(h-low)/Math.max(1,model.peak-low);
        const x=d=>1000*d/info.distance;
        const points=[[0,y(heights[0])],[x(model.toc),10],[x(model.tod),10],[1000,y(heights[1])]];
        const ctx=chart.getContext('2d');
        ctx.clearRect(0,0,1000,80);
        ctx.beginPath();
        for(const [a,b] of points)ctx.lineTo(a,b);
        ctx.strokeStyle='#25bfa9';ctx.lineWidth=3;ctx.stroke();
        ctx.lineTo(1000,80);ctx.lineTo(0,80);
        ctx.fillStyle='rgba(37,191,169,.16)';ctx.fill();
        ctx.fillStyle='#edaa43';
        for(const d of [model.toc,model.tod])ctx.fillRect(x(d)-2,7,4,73);
      }
      plot();
    }
    const taxi=root.SkyTaxi;
    const taxiField=name=>q('[data-taxi-'+name+']');
    const airportForTaxi=()=>plan[taxiField('airport').value];
    let taxiGraph=null,taxiRoute=null,taxiCode='',taxiRequest=0;
    function resetTaxi(){
      taxiRequest++;taxiGraph=null;taxiRoute=null;
      taxiField('status').textContent='';
      taxiField('controls').hidden=true;
      taxiField('credit').hidden=true;
      schedule();
    }
    function syncTaxi(){
      const code=airportForTaxi()?.code||'';
      if(code!==taxiCode){resetTaxi();taxiCode=code;}
      taxiField('fetch').disabled=!code;
      taxiField('file').disabled=!code;
      taxiField('fetch').textContent='Загрузить схему '+code;
      if(!code)taxiField('status').textContent='Сначала выбери аэропорт в плане.';
    }
    function clearTaxiRoute(){
      taxiRoute=null;
      taxiField('summary').textContent='';
      taxiField('next').textContent='';
      drawTaxiDetail();schedule();
    }
    async function loadTaxi(read){
      const airport=airportForTaxi();
      if(!airport)return;
      resetTaxi();const token=taxiRequest;
      taxiField('status').textContent='Загрузка '+airport.code+'…';
      try{
        const data=await read(airport);
        if(disposed||token!==taxiRequest)return;
        taxiGraph=taxi.network(data,airport,R);
        const stops=taxiGraph.stops;
        for(const name of ['start','end']){
          const field=taxiField(name);
          domReset(field);
          const option=(value,title)=>{
            const item=document.createElement('option');
            item.value=value;item.textContent=title;field.appendChild(item);
          };
          if(name==='start'&&readAircraft)option('plane','От самолёта');
          stops.forEach((s,i)=>option(String(i),s.name));
          const preferred=stops.findIndex(s=>(name==='start'?/^(Гейт|Стоянка)/:/^(Ожидание|ВПП)/).test(s.name));
          if(preferred>=0)field.value=String(preferred);
        }
        taxiField('status').textContent=airport.code+' · '+taxiGraph.edges.length+' участков · '+stops.length+' точек';
        taxiField('controls').hidden=false;
        taxiField('build').disabled=!stops.length;
        clearTaxiRoute();zoomToAirport(airport);
      }catch(error){
        if(!disposed&&token===taxiRequest)taxiField('status').textContent=error.message;
      }
    }
    taxiField('online').hidden=typeof nativeBridge?.taxi!=='function';
    on(taxiField('airport'),'change',()=>{resetTaxi();syncTaxi();});
    on(taxiField('fetch'),'click',()=>loadTaxi(async({lat,lon})=>{
      const response=await nativeBridge.taxi({lat,lon});
      if(!response?.data)throw Error(response?.error||'Нет данных Overpass.');
      return response.data;
    }));
    on(taxiField('file'),'change',event=>{
      const file=event.target.files[0];event.target.value='';
      if(file)void loadTaxi(async()=>{
        if(file.size>8388608)throw Error('Схема больше 8 МиБ.');
        try{return JSON.parse(await file.text());}catch{throw Error('Проверь формат Overpass JSON.');}
      });
    });
    on(taxiField('clear'),'click',resetTaxi);
    for(const name of ['start','end'])on(taxiField(name),'change',clearTaxiRoute);
    on(taxiField('build'),'click',()=>{
      if(!taxiGraph)return;
      const start=taxiField('start').value,end=taxiField('end').value;
      const a=start==='plane'?(aircraftFix&&taxiGraph.nearest(aircraftFix)):taxiGraph.stops[start]?.node;
      const b=taxiGraph.stops[end]?.node;
      taxiRoute=taxi.shortest(a,b);
      const summary=taxiField('summary');
      if(!a)summary.textContent='Нет позиции самолёта в пределах 80 м от узла.';
      else if(a===b)summary.textContent='Выбери разные точки.';
      else if(!taxiRoute)summary.textContent='Нет связного пути по рулёжкам.';
      else{
        const names=taxiRoute.legs.map(l=>l.name).filter((n,i,list)=>!i||list[i-1]!==n);
        summary.textContent=Math.round(taxiRoute.length)+' м · '+names.join(' → ')+
          (taxiRoute.legs.some(l=>l.to.crossing)?' · Внимание, ВПП!':'');
      }
      drawTaxiDetail();schedule();
    });
    function drawTaxiLines(context,xy,detail){
      context.save();
      const line=(list,color,width)=>{
        context.strokeStyle=color;context.lineWidth=width;context.beginPath();
        for(const item of list){
          context.moveTo(...xy(item.a||item.from));context.lineTo(...xy(item.b||item.to));
        }
        context.stroke();
      };
      line(taxiGraph.edges,detail?'#56798c':'#af8f47',detail?3:1.5);
      if(taxiRoute){
        line(taxiRoute.legs,'#112837',detail?11:6);
        line(taxiRoute.legs,'#ffd659',detail?6:3);
      }
      for(const stop of taxiGraph.stops){
        const [x,y]=xy(stop.node),r=detail?4:2;
        context.fillStyle=stop.node.crossing?'#ff785f':'#65dbc4';
        context.fillRect(x-r,y-r,2*r,2*r);
      }
      if(taxiRoute){
        const legs=taxiRoute.legs;
        context.font=detail?'bold 20px sans-serif':'bold 12px sans-serif';
        context.fillStyle='#fff';context.strokeStyle='#132738';context.lineWidth=4;
        for(const [p,label] of [[legs[0].from,'A'],[legs[legs.length-1].to,'B']]){
          const [x,y]=xy(p);context.strokeText(label,x+4,y-4);context.fillText(label,x+4,y-4);
        }
      }
      context.restore();
    }
    function drawTaxiDetail(){
      if(!taxiGraph)return;
      const c=taxiField('detail'),g=c.getContext('2d');
      const points=taxiRoute?taxiRoute.legs.flatMap(l=>[l.from,l.to]):taxiGraph.edges.flatMap(l=>[l.a,l.b]);
      const origin=points[0],cos=Math.cos(origin.lat*Math.PI/180);
      let left=0,right=0,top=origin.lat,bottom=origin.lat;
      for(const p of points){
        const x=R.wrapLon(p.lon-origin.lon)*cos;
        left=Math.min(left,x);right=Math.max(right,x);top=Math.max(top,p.lat);bottom=Math.min(bottom,p.lat);
      }
      const k=Math.min(490/Math.max(.0001,right-left),270/Math.max(.0001,top-bottom));
      const xy=p=>[280+(R.wrapLon(p.lon-origin.lon)*cos-(left+right)/2)*k,170+((top+bottom)/2-p.lat)*k];
      g.fillStyle='#102331';g.fillRect(0,0,560,340);drawTaxiLines(g,xy,true);
      const fix=aircraftFix&&R.distance(aircraftFix,airportForTaxi())<5?aircraftFix:null;
      if(fix){
        g.fillStyle='#fff';g.beginPath();g.arc(...xy(fix),8,0,Math.PI*2);g.fill();
      }
      taxiField('next').textContent=taxiRoute?(fix?'GPS · ':'По плану · ')+taxi.guidance(taxiRoute,fix,R):'';
    }
    const autoField=name=>q('[data-auto-'+name+']');
    let navData=null,navFiles=new Map(),fileToken=0,autoCandidate=null,autoStamp='',autoPair=null;
    function discardAuto(){
      autoCandidate=null;
      autoField('preview').hidden=true;
      autoField('result').textContent='';
    }
    function syncAuto(){
      const stamp=routeStamp(plan);
      if(autoStamp!==stamp){discardAuto();autoStamp=stamp;}
      const pair=[plan.from?.code,plan.to?.code,plan.arrivalRunway].join('/');
      if(pair===autoPair)return;
      autoPair=pair;
      for(const kind of ['sid','star']){
        const field=autoField(kind);
        domReset(field);
        const option=(value,text)=>{
          const item=document.createElement('option');
          item.value=value;item.textContent=text;field.appendChild(item);
        };
        option('','Без '+kind.toUpperCase());
        const code=kind==='sid'?plan.from?.code:plan.to?.code;
        navData?.procedures.forEach((p,i)=>{
          if(p.kind===kind.toUpperCase()&&p.airport===code&&
             !(kind==='star'&&plan.arrivalRunway&&p.runway&&p.runway!==plan.arrivalRunway))
            option(String(i),p.label);
        });
        field.disabled=field.options.length===1;
      }
    }
    for(const name of ['sid','star','mode'])on(autoField(name),'change',discardAuto);
    on(autoField('reset'),'click',()=>{
      fileToken++;navFiles.clear();navData=null;autoPair=null;
      autoField('mode').value='direct';
      autoField('info').textContent='Без файлов доступен прямой путь DCT.';
      autoField('reset').hidden=true;autoField('build').disabled=false;
      discardAuto();syncAuto();
    });
    on(autoField('files'),'change',async event=>{
      const files=Array.from(event.target.files);event.target.value='';
      if(!files.length)return;
      const token=++fileToken;
      discardAuto();autoField('build').disabled=true;
      autoField('info').textContent='Читаю навигационные данные…';
      autoField('reset').hidden=false;
      try{
        const next=new Map(navFiles);
        let size=0;
        for(const file of files){
          const name=file.name.toUpperCase();
          if(!/^(EARTH_(FIX|NAV|AWY)|[A-Z0-9]{4})\.DAT$/.test(name))continue;
          size+=file.size;
          if(size>96*1024*1024)throw Error('Лимит данных — 96 МиБ.');
          next.set(name,await file.text());
          if(disposed||token!==fileToken)return;
        }
        if(!size)throw Error('Выбери навигационные DAT.');
        if([...next.values()].reduce((s,t)=>s+t.length,0)>96*1024*1024)throw Error('Лимит данных — 96 МиБ.');
        navFiles=next;navData=null;autoPair=null;
        navData=root.SkyAutoRoute.database(next,R);
        autoField('mode').value=navData.segments?'airway':'direct';
        autoField('info').textContent='AIRAC '+(navData.cycle||'не указан')+' · участков '+navData.segments+
          ' · вариантов SID/STAR '+navData.procedures.length+' · пропущено участков '+navData.skipped+
          ' · групп с неподдерживаемыми участками '+navData.unsupported;
      }catch(error){
        if(!disposed&&token===fileToken)autoField('info').textContent=error.message;
      }finally{
        if(!disposed&&token===fileToken){autoField('build').disabled=false;syncAuto();}
      }
    });
    on(autoField('build'),'click',()=>{
      discardAuto();
      const procedure=kind=>navData?.procedures[autoField(kind).value];
      try{
        const result=root.SkyAutoRoute.build(plan,navData,autoField('mode').value,procedure('sid'),procedure('star'),R);
        autoCandidate={...result,stamp:routeStamp(plan)};
        autoField('result').textContent=result.distance.toFixed(1)+' NM · '+result.via.length+
          ' промежуточных · '+plan.alt+' ft · '+result.text;
        autoField('preview').hidden=false;
      }catch(error){autoField('result').textContent=error.message;}
    });
    on(autoField('cancel'),'click',discardAuto);
    on(autoField('apply'),'click',()=>{
      if(!autoCandidate||autoCandidate.stamp!==routeStamp(plan)){discardAuto();return;}
      if(pending||fueling||editingAirport||editingPoint||plnCandidate||backupCandidate){
        status('Заверши текущую операцию перед заменой маршрута.',true);return;
      }
      const result=autoCandidate;
      plan.via=Waypoints.normalizeNames(result.via);
      selectedPoint=movingPoint=null;inserting=false;
      discardAuto();nextMapMode();fit();render();
      autoField('result').textContent='Применено · '+result.text;
      status('Маршрут построен. Отмена — Ctrl+Z.');
    });
    function render() {
      syncAuto();syncTaxi();
      syncArrivalRunways();syncArrivalApproaches();
      const sendState=q('[data-send-state]');
      sendState.hidden=!canSend||!lastTransmission;
      if(lastTransmission)sendState.textContent=pending?'Передаю в MSFS…':lastTransmission.stamp===routeStamp(plan)?lastTransmission.label:'Есть неотправленные изменения';
      const info=Review.summarize(R,plan);
      alternatePanel.render(plan);
      const manual=q('[data-fuel=alternate]');
      const automatic=A.snapshot(plan,R);
      manual.disabled=Boolean(automatic);
      manual.title=automatic?'Расстояние вычисляется по запасному аэродрому':'Расстояние вручную';
      const tbody=q('.sky-legs tbody');
      const focused=document.activeElement?.dataset?.pointIndex;
      const rail=q('.sky-legs'),routeScroll=rail.scrollTop;
      renderFuel(info.distance,info.issue);
      const units=measure();
      q('[data-leg-unit]').textContent='Отрезок, '+units.distanceUnit;
      routeReview.render(info,fuelResult?.gs,units);
      desktopView?.summary(plan);
      const selected=info.legs.findIndex(leg=>leg.point===selectedPoint);
      if(selected<0)selectedPoint=null;
      if(movingPoint&&!plan.via.includes(movingPoint))movingPoint=null;
      if(!plan.from||!plan.to)inserting=false;
      const historyBlocked=pending||fueling||Boolean(editingAirport)||Boolean(editingPoint);
      q('[data-act=undo-route]').disabled=historyBlocked||!history.canUndo();
      q('[data-act=redo-route]').disabled=historyBlocked||!history.canRedo();
      syncPointTools();
      if(selected>=0)routeReview.select(selected);
      else routeReview.clear();
      function selectPoint(leg){
        selectedPoint=leg.point;
        routeReview.select(leg.index);
        syncPointTools();pointActions(info.legs.length);
        for(const row of tbody.rows){
          const current=Number(row.dataset.index)===leg.index;
          row.dataset.selected=String(current);
          row.querySelector('[data-point-index]')?.setAttribute('aria-pressed',String(current));
        }
        desktopView?.select(info,leg.index,units);
        schedule();
      }
      const rows=info.legs.map(leg=>{
        const {point:p,index:i}=leg;
        const row=document.createElement('tr');
        row.dataset.index=String(i);
        row.dataset.selected=String(i===selected);
        const pointInfo=document.createElement('td');
        const choose=document.createElement('button');
        choose.type='button';
        choose.dataset.pointIndex=String(i);
        choose.className='sky-point-info';
        choose.textContent=leg.id;
        if(desktopView){
          row.dataset.pointType=p===plan.from?'from':p===plan.to?'to':'via';
          choose.dataset.sequence=String(i+1).padStart(2,'0');
        }
        choose.setAttribute('aria-label','Показать детали '+leg.id);
        choose.setAttribute('aria-pressed',String(i===selected));
        choose.addEventListener('click',()=>selectPoint(leg));
        choose.addEventListener('dblclick',()=>revealPoint(leg.point));
        choose.addEventListener('keydown',event=>{
          let index;
          if(event.key==='ArrowDown')index=Math.min(info.legs.length-1,i+1);
          else if(event.key==='ArrowUp')index=Math.max(0,i-1);
          else if(event.key==='Home')index=0;
          else if(event.key==='End')index=info.legs.length-1;
          else return;
          event.preventDefault();selectPoint(info.legs[index]);
          tbody.querySelector('[data-point-index="'+index+'"]')?.focus();
        });
        row.addEventListener('click',event=>{if(event.target!==choose)selectPoint(leg);});
        domAppend(pointInfo,choose);
        domAppend(row,pointInfo);
        textCell(row,p.lat.toFixed(3)+'° / '+p.lon.toFixed(3)+'°');
        textCell(row,leg.fromId?units.distance(leg.legDistance).toFixed(1):'—');
        textCell(row,leg.trueCourse===null?'—':String(leg.trueCourse).padStart(3,'0')+'°');
        if(desktopView)textCell(row,leg.fromId?Review.duration(Review.timeFor(leg.cumulative,fuelResult?.gs)):'—');
        return row;
      });
      domReset(tbody,...rows);
      rail.scrollTop=routeScroll;pointActions(info.legs.length);
      desktopView?.select(info,selected,units);
      if(focused!==undefined)tbody.querySelector('[data-point-index="'+focused+'"]')?.focus({preventScroll:true});
      q('[data-out=stats]').textContent=info.legs.length?
        info.legs.length+' тчк. · '+units.distance(info.distance).toFixed(1)+' '+units.distanceUnit:'Нет точек';
      const hasProfile=!info.code&&info.distance>0;
      q('[data-profile-chart]').hidden=!hasProfile;
      q('[data-profile-note]').textContent=hasProfile?
        'Набор и снижение 3° без учёта рельефа. Высоты аэропортов вводятся вручную, по умолчанию 0 ft.':
        'Для профиля нужен маршрут ненулевой длины с вылетом и прилётом.';
      if(hasProfile){
        etaDistance=info.distance;
        refreshEta();
        drawProfile(info,units);
        q('[data-profile-start]').textContent='0 '+units.distanceUnit;
        q('[data-profile-end]').textContent=units.distance(info.distance).toFixed(1)+' '+units.distanceUnit;
      }
      const markers=hasProfile?info.legs.map(leg=>{
        const marker=document.createElement('button');
        marker.type='button';
        marker.title=leg.id+' · '+units.distance(leg.cumulative).toFixed(1)+' '+units.distanceUnit;
        marker.setAttribute('aria-label','Показать на карте '+marker.title);
        marker.style.left=(leg.cumulative/info.distance*100)+'%';
        marker.addEventListener('click',()=>{selectPoint(leg);revealPoint(leg.point);});
        return marker;
      }):[];
      domReset(q('[data-profile-track]'),...markers);
      arrivalView?.updateProfile(info,units);
      const selectedApproach=R.approachKey(plan.arrivalApproach);
      const entry=liveRunways.get(plan.to?.code);
      const outdated=selectedApproach&&(!entry?.approachLive||
        !entry.approaches.some(approach=>R.approachKey(approach)===selectedApproach));
      const problem=info.issue||(outdated?'Выбранный заход не подтверждён: обнови данные MSFS или сними выбор.':'');
      const send = q('[data-act=send]');
      send.disabled = pending || !canSend || Boolean(problem) || Boolean(editingAirport);
      send.title = !canSend ? 'Доступно внутри MSFS 2024' : (problem || 'Передать текущий план');
      q('[data-act=reverse]').disabled = !plan.from || !plan.to || Boolean(editingAirport);
      q('[data-act=export]').disabled = Boolean(info.issue || editingAirport);
      q('[data-act=coordinate]').disabled = plan.via.length >= R.MAX_WAYPOINTS;
      q('[data-act=send-from-pane]').disabled=send.disabled;
      diagnostic.render({connected:Boolean(bridge),desktopLink:nativeSend,routeProblem:problem,fuelEstimate:fuelResult,
        overweight:fuelResult?.overweight>0,busy:pending||fueling,
        examinedPlanIsCurrent:lastTransmission?.stamp===routeStamp(plan)});
      workbench.highlight('route',problem?'warn':'good',problem||'План проверен');
      workbench.highlight('aircraft',fuelResult?.overweight>0?'warn':null,fuelResult?.overweight>0?'Проверь массу':'');
      workbench.highlight('simulator',pending||fueling?'busy':null,pending||fueling?'Операция в процессе':'');
      schedule();
    }
    function swap(index,delta) {
      closeEditor(false);
      [plan.via[index],plan.via[index+delta]] = [plan.via[index+delta],plan.via[index]];
      save(); render();
    }
    const size = () => { const r=canvas.getBoundingClientRect();return {w:r.width,h:r.height}; };
    const scale = w => w / 360 * view.zoom;
    function project(lat,lon,w,h,normalize = true) {
      const s = scale(w);
      return [w/2 + (normalize ? R.wrapLon(lon - view.lon) : lon - view.lon) * s,
        h/2 - (lat - view.lat) * s];
    }
    function unproject(x,y,w,h) {
      const s = scale(w);
      return {lon:R.wrapLon(view.lon + (x-w/2)/s),lat:Math.min(90,Math.max(-90,view.lat-(y-h/2)/s))};
    }
    function fit() {
      setFollowing(false);
      const focused=elements();
      if(A.snapshot(plan,R))focused.push(plan.alternate);
      const short=focused.length>=2&&focused.every(point=>R.distance(point,focused[0])<60);
      const next=L.fitRoute(focused,{...size(),route:R,maxZoom:desktopView&&short?maxZoom:28});
      if(!next)return;
      zoomMotion=null;
      Object.assign(view,next);
      save();schedule();
    }
    function track(nodes,zoom) {
      // Cache spherical points per route and zoom band, not per animation frame.
      const band=zoom>=65 ? 8 : zoom>=20 ? 4 : zoom>=6 ? 2 : 1;
      if (!trackCache || trackCache.band!==band ||
          trackCache.nodes.length!==nodes.length || nodes.some((n,i)=>n!==trackCache.nodes[i])) {
        trackCache={band,nodes,legs:nodes.slice(1).map((n,i)=>R.greatCircle(nodes[i],n,35/band))};
      }
      return trackCache.legs;
    }
    function traceMapLine(nodes,w,h){
      for(const line of L.wrappedTrack(nodes,view,w,h,R.wrapLon)){
        ctx.moveTo(line[0][0],line[0][1]);
        for(let i=1;i<line.length;i++)ctx.lineTo(line[i][0],line[i][1]);
      }
    }
    function syncPointTools(){
      const panel=q('[data-point-tools]');
      panel.hidden=!inspecting;
      q('[data-act=inspect-map]').setAttribute('aria-pressed',String(inspecting));
      const viaIndex=plan.via.indexOf(selectedPoint);
      const label=pointName(selectedPoint);
      q('[data-point-message]').textContent=inserting?'Кликни на участок маршрута':movingPoint?'Выбери новое место для '+label:
        label?'Выбрана точка '+label:'Выбери точку маршрута на карте';
      q('[data-act=move-map-point]').hidden=viaIndex<0||Boolean(movingPoint)||inserting;
      q('[data-act=insert-map-point]').hidden=!plan.from||!plan.to||Boolean(movingPoint)||inserting;
      q('[data-act=insert-map-point]').disabled=plan.via.length>=R.MAX_WAYPOINTS;
      q('[data-act=cancel-map-move]').hidden=!movingPoint&&!inserting;
    }
    function paintRunways(w,h){
      runwayHits=[];
      if(!layers.runways||view.zoom<55||!root.SkyAtlas?.drawMapRunway){
        canvas.dataset.visibleRunways='0';return;
      }
      const scale=w*view.zoom/360;
      const theme=mapTheme(),used=[];
      for(const airport of sortedAirports){
        const strips=stripsFor(airport.code);
        if(!strips.length)continue;
        const [cx,cy]=project(airport.lat,airport.lon,w,h);
        // Keep visible runway surfaces even if the airport reference point
        // is offscreen. Draw from physical endpoints, not threshold marks.
        const margin=Math.max(26,.13*scale);
        if(cx < -margin||cy < -margin||cx > w+margin||cy > h+margin)continue;
        for(const strip of strips){
          for(const runway of root.SkyAtlas.drawMapRunway(ctx,strip,view,w,h,{theme,font:labelFont,used})){
            runwayHits.push({airport,...runway});
          }
        }
      }
      canvas.dataset.visibleRunways=String(runwayHits.length);
    }
    let pluginInstallStatus;
    function showPluginInstall(info){
      if(disposed||!info||typeof info.code!=='string')return;
      pluginInstallStatus=info.code;
      const panel=q('[data-plugin-install]');
      panel.hidden=info.code==='unsupported';
      q('[data-plugin-summary]').textContent=(info.version?'Плагин '+info.version+' · ':'')+
        (info.message||'Не удалось проверить встроенный плагин.');
      q('[data-act=plugin-retry]').hidden=!['process-unknown','bundle-invalid','install-failed','backup-retained','bad-choice'].includes(info.code);
      q('[data-act=plugin-choose]').hidden=!['not-found','ambiguous','bad-choice','unrecognized-plugin','install-failed'].includes(info.code);
      schedule();
    }
    function updateSimBadge(w,h){
      if(!xplaneRead)return;
      const badge=q('[data-sim-badge]'),help=q('[data-sim-instructions]'),center=q('[data-act=sim-center]');
      let title,detail;
      if(aircraftFix){
        const [x,y]=project(aircraftFix.lat,aircraftFix.lon,w,h);
        const source=aircraftFix.source||'Симулятор';
        const plugin=aircraftFix.pluginVersion?' Плагин '+aircraftFix.pluginVersion+'.':'';
        const visible=x>=0&&x<=w&&y>=0&&y<=h;
        title=source+(visible?' · самолёт на карте':' · самолёт вне экрана');
        detail=(visible?'Координаты поступают.':'Нажми «Найти мой самолёт», чтобы центрировать карту.')+plugin;
      }else if(simLinkStatus==='waiting-flight'){
        title='MSFS · ожидаю координаты';
        detail='Плагин'+(simPluginVersion?' '+simPluginVersion:'')+' на связи. Открой полёт и дождись загрузки самолёта.';
      }else if(simLinkStatus==='waiting-data'){
        title='MSFS · нет позиции';
        detail='Канал открыт, но плагин не передаёт координаты. Поставь плагин из этого релиза и снова открой штатный планшет MSFS.';
      }else if(simLinkStatus==='port-unavailable'){
        title='MSFS · локальный канал занят';
        detail='Закрой другие копии SkyRoute и запусти EXE снова.';
      }else{
        title=({installed:'MSFS · плагин установлен',updated:'MSFS · плагин обновлён',
          'sim-running':'MSFS · обновление после выхода',ambiguous:'MSFS · выбери Community',
          'install-failed':'MSFS · не удалось установить плагин'})[pluginInstallStatus]||'Самолёт не подключён';
        detail='В MSFS начни полёт и открой штатный планшет MSFS. В X‑Plane 12.1.1+ запусти полёт с доступным локальным API.';
      }
      if(badge.textContent!==title)badge.textContent=title;
      if(el.dataset.navChrome==='true') badge.dataset.link=aircraftFix?'live':simLinkStatus;
      if(help.textContent!==detail)help.textContent=detail;
      center.disabled=!aircraftFix;
    }
    function paintWaypointPreview(w,h){
      const point=dragPreview?.point,target=dragPreview?.target;
      if(!point||!target)return;
      const nodes=elements(),i=nodes.indexOf(point);
      if(i<0)return;
      ctx.save();ctx.beginPath();
      if(nodes[i-1])traceMapLine(R.greatCircle(nodes[i-1],target,10),w,h);
      if(nodes[i+1])traceMapLine(R.greatCircle(target,nodes[i+1],10),w,h);
      ctx.strokeStyle='#e7aa65';ctx.lineWidth=2;ctx.setLineDash([6,4]);ctx.stroke();
      ctx.setLineDash([]);
      const [x,y]=project(target.lat,target.lon,w,h);
      ctx.beginPath();ctx.arc(x,y,6,0,Math.PI*2);ctx.stroke();
      ctx.restore();
    }
    function paint(now) {
      frame = 0;
      if (disposed || !ctx) return;
      const {w,h} = size(); if (w < 1 || h < 1) return;
      if (zoomMotion) {
        const elapsed=zoomMotion.last === undefined ? 1000/60 : now-zoomMotion.last;
        zoomMotion.last=now;
        const level=reducedMotion?.matches ? zoomMotion.target : R.approachZoom(view.zoom,zoomMotion.target,elapsed);
        applyZoom(level,zoomMotion,w,h);
        if (level===zoomMotion.target) {zoomMotion=null;save();}
      }
      const {width,height}=R.canvasBuffer(w,h,root.devicePixelRatio);
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      ctx.setTransform(width/w,0,0,height/h,0,0);
      ctx.lineJoin='round';ctx.lineCap='round';
      const theme=mapTheme(), light=theme==='light', black=theme==='black';
      if(el.dataset.navChrome==='true')canvas.dataset.viewZoom=String(view.zoom);
      const basemap=appearance?.read().basemap||'navigation';
      ctx.fillStyle = light?'#c5dae0':black?'#101010':theme==='graphite'?'#181c1d':'#11171b'; ctx.fillRect(0,0,w,h);
      const s = scale(w);
      const prefs=desktopView?appearance?.read():null;
      const hasTerrain=basemap==='terrain'&&terrain?.draw(ctx,view,w,h,{
        theme,brightness:prefs?.terrainBrightness,color:prefs?.terrainColor
      });
      canvas.dataset.terrainReady=String(Boolean(hasTerrain));
      mapBackground.draw(ctx,view,w,h,{...layers,theme,terrain:Boolean(hasTerrain),borders:basemap!=='minimal'&&layers.borders});
      if(layers.grid&&basemap==='navigation'){
        const step=view.zoom>15?2:view.zoom>4?10:30;
        ctx.beginPath();
        for(let lon=-180;lon<180;lon+=step){
          const [x]=project(0,lon,w,h);
          ctx.moveTo(x,0);ctx.lineTo(x,h);
        }
        for(let lat=-90;lat<=90;lat+=step){
          const [,y]=project(lat,0,w,h);
          ctx.moveTo(0,y);ctx.lineTo(w,y);
        }
        ctx.lineWidth=1;ctx.strokeStyle=light?'#64808955':black?'#74747455':'#45596255';
        if(el.dataset.navChrome==='true'){
          ctx.save();ctx.globalAlpha=.7;ctx.setLineDash([3,5]);ctx.stroke();ctx.restore();
        }else ctx.stroke();
      }
      markers = [];
      const nodes=elements();
      const labels=[];
      const nodeLabels = nodes.map(p=>{
        const [x,y]=project(p.lat,p.lon,w,h);
        return {p,x,y,label:pointName(p)};
      });
      const collide = (a,b) => a.x<b.x+b.w && b.x<a.x+a.w && a.y<b.y+b.h && b.y<a.y+a.h;
      const desktopMap=el.dataset.navChrome==='true';
      ctx.font=(desktopMap?'600 12px ':'600 11px ')+labelFont;
      if(desktopMap)root.SkyNavChrome.placeLabels(ctx,nodeLabels,labels,collide,selectedPoint,w,h);
      else for(const {x,y,label} of nodeLabels)labels.push({x:x-6,y:y-18,w:ctx.measureText(label).width+18,h:23});
      const relief=desktopMap&&Boolean(hasTerrain);
      if(layers.countryNames&&basemap!=='minimal'){
        L.borderLabels(ctx,geography.labels,(lat,lon)=>project(lat,lon,w,h),labels,collide,view.zoom,w,h,labelFont,theme,relief);
      }
      const cell = view.zoom < 9 ? 37 : view.zoom < 55 ? 44 : 52, occupied = new Set();
      const threshold=L.airportThreshold(layers,view.zoom);
      const visible=threshold>3?[]:sortedAirports;
      for (const a of visible) {
        if (a.priority < threshold) break;
        const [x,y] = project(a.lat,a.lon,w,h);
        if (x<0 || y<0 || x>w || y>h) continue;
        const key = Math.floor(x/cell) + ':' + Math.floor(y/cell);
        if (occupied.has(key)&&a!==plan.from&&a!==plan.to) continue;
        occupied.add(key); markers.push({a,x,y});
        ctx.beginPath(); ctx.arc(x,y,a.priority===3?3.5:2.5,0,Math.PI*2);
        if(relief){
          ctx.save();
          ctx.strokeStyle='rgba(250,253,246,.88)';ctx.lineWidth=3;ctx.stroke();
          ctx.strokeStyle=a.priority===3?'#194764':'#416472';ctx.lineWidth=1.5;ctx.stroke();
          ctx.restore();
        }else{
          ctx.strokeStyle = light?(a.priority===3?'#285d76':'#567985'):black?(a.priority===3?'#c5c5c5':'#818181'):(a.priority===3?'#8bb6ce':'#688692'); ctx.stroke();
        }
        if (layers.airportNames && view.zoom>=10 && a.priority===3 && a!==plan.from && a!==plan.to) {
          ctx.font=(relief?'600 11px ':desktopMap?'11px ':'10px ')+labelFont;
          const box={x:x+2,y:y-14,w:ctx.measureText(a.code).width+7,h:14};
          if (box.x+box.w<=w && box.y>=0 && !labels.some(other=>collide(box,other))) {
            labels.push(box);
            if(relief)L.terrainLabel(ctx,a.code,x+5,y-3,'#143a50');
            else{ctx.fillStyle=light?'#284d5d':black?'#c7c7c7':'#a9c5d5';ctx.fillText(a.code,x+5,y-3);}
          }
        }
      }
      if(q('[data-map-layers]').open)layerPanel.markers(markers.length);
      paintRunways(w,h);
      const showTaxi=taxiGraph&&view.zoom>=350;
      taxiField('credit').hidden=!showTaxi;
      if(showTaxi)drawTaxiLines(ctx,p=>project(p.lat,p.lon,w,h),false);
      ctx.beginPath();
      const segments=track(nodes,view.zoom);
      for (const leg of segments) traceMapLine(leg,w,h);
      ctx.strokeStyle=desktopMap&&light?'#ffffff':'#10171c';ctx.lineWidth=4.5;ctx.stroke();
      ctx.strokeStyle=light?'#286c8d':theme==='graphite'?'#c3d6c9':'#9dc4df';ctx.lineWidth=2;ctx.stroke();
      if(desktopMap&&selectedPoint){
        const inbound=segments[nodes.indexOf(selectedPoint)-1];
        if(inbound)root.SkyNavChrome.highlightLeg(ctx,L.wrappedTrack(inbound,view,w,h,R.wrapLon),theme);
      }
      A.draw(ctx,A.snapshot(plan,R),(lat,lon)=>project(lat,lon,w,h),R,w,view.zoom);
      ctx.font=(desktopMap?'600 12px ':'600 11px ')+labelFont;
      for(const node of nodeLabels) {
        const {p,x,y,label}=node;
        if(desktopMap){
          if(x>=-12&&x<=w+12&&y>=-12&&y<=h+12)root.SkyNavChrome.drawFix(ctx,node,plan,selectedPoint,theme);
          continue;
        }
        if(p===selectedPoint){
          ctx.beginPath();ctx.arc(x,y,10,0,2*Math.PI);
          ctx.strokeStyle='#e6ae78';ctx.lineWidth=1.5;ctx.stroke();
        }
        ctx.beginPath();ctx.arc(x,y,4.3,0,2*Math.PI);
        ctx.fillStyle=p===plan.from?'#a9c5a1':p===plan.to?'#d8bd9b':'#aacbe3';ctx.fill();
        ctx.strokeStyle='#10171c';ctx.lineWidth=1.3;ctx.stroke();
        ctx.lineWidth=2.7;ctx.strokeText(label,x+8,y-7);ctx.fillText(label,x+8,y-7);
      }
      if(aircraftFix){
        const [x,y]=project(aircraftFix.lat,aircraftFix.lon,w,h);
        if(x>=0&&x<=w&&y>=0&&y<=h){
          const vector=R.headingVector(aircraftFix.lat,aircraftFix.heading);
          ctx.save();ctx.translate(x,y);
          if(vector){
            const length=Math.min(145,Math.min(w,h)*0.28);
            ctx.save();ctx.beginPath();ctx.moveTo(0,0);
            ctx.lineTo(vector.x*length,vector.y*length);
            ctx.setLineDash([6,4]);
            ctx.lineWidth=4;ctx.strokeStyle='#143540';ctx.stroke();
            ctx.lineWidth=2;ctx.strokeStyle='#7bf4dd';ctx.stroke();
            ctx.restore();
          }
          ctx.beginPath();ctx.arc(0,0,9,0,Math.PI*2);
          ctx.fillStyle='#15373e';ctx.fill();
          ctx.strokeStyle='#7bf4dd';ctx.lineWidth=1.5;ctx.stroke();
          if(vector){
            ctx.rotate(Math.atan2(vector.x,-vector.y));
            ctx.beginPath();ctx.moveTo(0,-7);ctx.lineTo(5,5);ctx.lineTo(0,2);ctx.lineTo(-5,5);
            ctx.closePath();ctx.fillStyle='#a1ffeb';ctx.fill();
          } else {
            ctx.beginPath();ctx.arc(0,0,3.5,0,Math.PI*2);ctx.fillStyle='#a1ffeb';ctx.fill();
          }
          ctx.restore();
        }
      }
      paintWaypointPreview(w,h);
      const nmPerPixel=R.distance({lat:view.lat,lon:0},{lat:view.lat,lon:75/s})/75;
      const lengths=[0.01,0.02,0.05,0.1,0.2,0.5,1,2,5,10,20,50,100,200,500,1000,2000,5000];
      const units=measure(),perPixel=units.distance(nmPerPixel);
      const scaleUnits=lengths.reduce((best,n)=>n<=100*perPixel?n:best,lengths[0]);
      const bar=q('[data-out=scale]');
      bar.style.width=Math.min(w,Math.round(scaleUnits/perPixel))+'px';
      bar.textContent=scaleUnits+' '+units.distanceUnit;
      if(coordsReadout){
        const p=cursor || view;
        coordsReadout.textContent=(p.lat<0?'S':'N')+Math.abs(p.lat).toFixed(3)+'°  '+
          (p.lon<0?'W':'E')+Math.abs(p.lon).toFixed(3)+'°';
      }
      updateSimBadge(w,h);
      if (zoomMotion) schedule();
    }
    function schedule() {
      if(frame||disposed||paintFailed)return;
      frame=requestAnimationFrame(now=>{
        try { paint(now); }
        catch(error) {
          if(!onMapError)throw error;
          paintFailed=true;
          onMapError(error);
        }
      });
    }
    function setFollowing(active){
      if(active!==following)manualZoom=false;
      following=active;
      q('[data-act=follow-plane]').setAttribute('aria-pressed',String(active));
      if(active&&aircraftFix){
        if(!manualZoom)zoomMotion=null;
        view.lat=Math.max(-88,Math.min(88,aircraftFix.lat));
        view.lon=R.wrapLon(aircraftFix.lon);
        if(arrivalView&&!manualZoom&&plan.to){
          const {w,h}=size();
          const suggested=root.SkyArrivalView.followZoom(aircraftFix,plan.to,stripsFor(plan.to.code),
            w,h,appearance.read(),R,maxZoom);
          if(suggested!==null&&suggested>view.zoom*1.04)view.zoom=suggested;
        }
        schedule();
      }
    }
    const book=root.SkyFlights.recorder(storage,R);
    function fieldElevation(code){
      const value=elevations.get(code);
      const n=Number(value);
      return value&&Number.isInteger(n)&&n>=-1500&&n<=20000?n:null;
    }
    const desk=root.SkyDesk.mount({
      host:el,trigger:q('[data-desk-open]'),storage,book,R,status,
      state:()=>({
        plan,fuel:fuelResult,taxi:performance.settings.taxi,
        settings:A.fuelSettings(plan,performance.settings,R),
        fix:aircraftFix,airports,stripsFor,rawWeather:wxInput.value,
        lookup,history:opsHistory,height:fieldElevation,
        saveHeight(code,value){
          const saved=heightStore.update(code,value);
          render();return saved;
        },
        apply(next){
          if(pending||fueling||editingAirport||editingPoint||plnCandidate||backupCandidate)
            throw Error('Заверши текущую операцию с планом.');
          R.validate(next);
          const title=next.from.code+' → '+next.to.code;
          if(!root.confirm('Заменить текущий план на '+title+'?'))throw Error('План не изменён.');
          rememberRoute();
          applyImported({plan:next,title},'план');
        },
        setAlternate(airport){
          if(!plan.to||airport.code===plan.to.code||pending||fueling||editingAirport||editingPoint)
            throw Error('Заверши правку маршрута и проверь прилёт.');
          plan.alternate=airport;
          alternatePanel.sync();save();render();
        },
        fromFt:fieldElevation(plan.from?.code),toFt:fieldElevation(plan.to?.code)
      })
    });
    cleanups.push(()=>desk.dispose());
    function showFlights(){
      const rows=book.entries();
      const total=rows.reduce((n,r)=>n+r.minutes,0);
      q('[data-log-total]').textContent=(rows.length?'Рейсов: '+rows.length+' · '+total.toFixed(1)+' мин · маршруты по плану':
        'Пока нет рейсов. Запись начинается при взлёте в MSFS.')+(book.temporary()?' · Хранилище недоступно, записи только в памяти.':'');
      domReset(q('[data-log-list]'),...rows.map(row=>{
        const item=document.createElement('p');
        item.textContent=new Date(row.end).toISOString().slice(0,16).replace('T',' ')+' UTC · '+row.route+
          ' · '+row.minutes+' мин · '+row.nm.toFixed(1)+' NM'+
          (Number.isFinite(row.rate)?' · '+row.grade+' касание '+(row.exact?'':'≈')+row.rate.toFixed(1)+' м/с':'');
        return item;
      }));
    }
    showFlights();
    function logSample(fix,report){
      const row=book.sample(fix,plan,report);
      desk.sample(fix,row);
      if(row){
        showFlights();status('Рейс добавлен в журнал полётов.');
      }
    }
    let landingKey='',landingSample=R.landingAssistant();
    function refreshLanding(fix){
      const box=q('[data-landing]');
      const key=routeStamp(plan)+':'+elevations.get(plan.to?.code);
      if(key!==landingKey){
        landingKey=key;landingSample=R.landingAssistant();
        q('[data-tod-alert]').textContent='';
      }
      box.hidden=true;
      if(!plan.from||!plan.to||fix?.source!=='MSFS'||typeof fix.onGround!=='boolean'){
        q('[data-tod-alert]').textContent='';
        logSample(fix,null);
        landingSample(null);
        return;
      }
      const raw=elevations.get(plan.to.code);
      const elevation=raw&&Number(raw)>=-1500&&Number(raw)<=20000?Number(raw)*0.3048:null;
      const points=[plan.from,...plan.via,plan.to];
      const result=landingSample(fix,points,elevation);
      logSample(fix,result.report);
      const rate=n=>Number.isFinite(n)?n.toFixed(1)+' м/с':'—';
      const lines=[];
      const title=plan.to.code+(plan.arrivalRunway?' · ВПП '+plan.arrivalRunway:'');
      if(result.report){
        const {grade,rate:sink,exact}=result.report;
        lines.push(title+' · '+(sink===null?'Касание без замера':grade+' касание'));
        if(sink!==null)lines.push((exact?'В момент касания':'Перед касанием ≈')+' '+rate(sink));
      }else if(!fix.onGround&&Number.isFinite(result.nm)){
        if(result.nm>30&&!(result.seconds<=180)&&!(elevation===null&&result.nm<120))return;
        lines.push(title+' · '+result.nm.toFixed(1)+' NM');
        if(elevation===null)lines.push('Введи высоту прилёта в «Профиле высоты»');
        if(Number.isFinite(result.seconds)){
          if(!result.descending&&result.seconds>0){
            lines.push('До TOD ≈ '+Math.ceil(result.seconds)+' с · затем ↓ '+rate(result.slope));
          }else{
            lines.push('По 3° ↓ '+rate(result.slope)+' · до цели ↓ '+rate(result.required));
          }
        }
        lines.push('Факт V/S '+rate(fix.verticalMps));
      }else {q('[data-tod-alert]').textContent='';return;}
      box.hidden=false;
      const alert=q('[data-tod-alert]');
      if(result.alert){
        desk.notify(result.alert+' · по 3° ↓ '+rate(result.slope));
        alert.textContent=result.alert;
        status(result.alert+' · по 3° ↓ '+rate(result.slope));
      }else if(result.report||!Number.isFinite(result.seconds)||result.seconds>60||
        (result.descending&&fix.verticalMps< -1))alert.textContent='';
      q('[data-landing-values]').textContent=lines.join('\n');
    }
    function refreshAircraft(){
      if(disposed||paintFailed)return;
      const next=readAircraft();
      const last=aircraftFix;
      aircraftFix=next;
      refreshLanding(next);
      if(taxiGraph&&q('[data-taxi]').open)drawTaxiDetail();
      if ((!last&&!next)||(last&&next&&last.lat===next.lat&&last.lon===next.lon&&last.heading===next.heading&&
          last.source===next.source&&last.pluginVersion===next.pluginVersion))return;
      const button=q('[data-act=ownship]');
      if(xplaneRead)q('[data-xplane-status]').textContent=next?(next.source||'Симулятор')+': позиция получена.':'Ожидаю координаты симулятора.';
      button.disabled=!next;
      q('[data-act=follow-plane]').disabled=!next;
      if(!next&&following)setFollowing(false);
      if(next&&following)setFollowing(true);
      button.title=next?'Показать мой самолёт: '+next.lat.toFixed(3)+'°, '+next.lon.toFixed(3)+'°':(xplaneRead?'Ожидание координат симулятора':'Ожидание координат MSFS');
      schedule();
    }
    function applyZoom(level,motion,w,h) {
      Object.assign(view,R.centerForZoom(motion.anchor,motion.x*w,motion.y*h,w,h,level),{zoom:level});
    }
    function zoom(factor, point) {
      const {w,h}=size(); if (!w || !h || factor===1 || mapInput?.busy()) return;
      if(following&&desktopView)manualZoom=true;
      const [x,y]=point || [w/2,h/2];
      const motion={x:x/w,y:y/h,anchor:unproject(x,y,w,h),
        target:Math.min(maxZoom,Math.max(1,(zoomMotion?.target || view.zoom)*factor))};
      if (!zoomMotion && motion.target===view.zoom) return;
      if (reducedMotion?.matches) {zoomMotion=null;applyZoom(motion.target,motion,w,h);save();}
      else zoomMotion=motion;
      schedule();
    }
    const sortedAirports = airports.slice().sort((a,b) => b.priority-a.priority || a.code.localeCompare(b.code));
    for(const kind of ['from','to']){
      const search=root.SkyAirportSearch.mount(q('[data-field='+kind+']'),{
        label:kind==='from'?'Аэропорты вылета':'Аэропорты прилёта',
        search:query=>R.findAirports(airports,query),
        read:()=>plan[kind],
        onPick:airport=>setAirport(kind,airport,true),
        onEditing(editing){
          if(editing)editingAirport=kind;
          else if(editingAirport===kind)editingAirport=null;
          render();
        }
      });
      airportSearches.set(kind,search);
    }
    const browseHost=q('[data-airport-browse]');
    const browseInput=q('[data-browse-field] input');
    let browseController;
    function openAirportSearch(open,{focus=true}={}){
      browseHost.hidden=!open;
      q('[data-act=airport-search-open]').setAttribute('aria-expanded',String(open));
      if(open&&focus){
        browseInput.focus({preventScroll:true});browseInput.select();
      }else if(!open){
        browseController?.sync();
        if(focus)q('[data-act=airport-search-open]').focus({preventScroll:true});
      }
    }
    browseController=root.SkyAirportSearch.mount(q('[data-browse-field]'),{
      label:'Результаты поиска аэропортов',
      search:query=>R.findAirports(airports,query),
      read:()=>browsedAirport,
      onPick(airport){browsedAirport=airport;openAirportSearch(false,{focus:false});showAirportCard(airport,{fromSearch:true});},
      onEditing(){}
    });
    const filesMenu=q('[data-file-menu]'),viewMenu=q('[data-view-menu]');
    on(viewMenu,'toggle',()=>{if(viewMenu.open)filesMenu.open=false;});
    on(filesMenu,'toggle',()=>{if(filesMenu.open)viewMenu.open=false;});
    on(filesMenu,'click',event=>{if(event.target?.tagName==='BUTTON')filesMenu.open=false;});
    on(el,'keydown',event=>{
      if(event.key==='F4'||(event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='k'){
        event.preventDefault();openAirportSearch(true);return;
      }
      if(event.key==='Escape'&&!browseHost.hidden){event.preventDefault();openAirportSearch(false);}
      else if(event.key==='Escape'&&(filesMenu.open||viewMenu.open)){
        const menu=filesMenu.open?filesMenu:viewMenu;
        event.preventDefault();menu.open=false;menu.querySelector('summary').focus();
      }
    });
    const action = (name,fn) => on(q('[data-act='+name+']'),'click',fn);
    if(typeof nativeBridge?.pluginStatus==='function'){
      const detach=nativeBridge.onPluginStatus?.(showPluginInstall);
      if(detach)cleanups.push(detach);
      nativeBridge.pluginStatus().then(showPluginInstall,()=>{});
      action('plugin-retry',()=>nativeBridge.retryPlugin().then(showPluginInstall,()=>{}));
      action('plugin-choose',()=>nativeBridge.chooseCommunity().then(showPluginInstall,()=>{}));
    }
    action('copy-logs',async()=>{
      try{
        const result=await nativeBridge.copyLogs();
        if(result?.status!=='ok')throw Error('Не удалось скопировать журнал.');
        status('Логи SkyRoute скопированы.');
      }catch(error){status(error.message,true);}
      finally{viewMenu.open=false;viewMenu.querySelector('summary').focus({preventScroll:true});}
    });
    applyDock();
    action('dock-toggle',()=>{dockHidden=!dockHidden;applyDock(true);});
    let dragDock=null;
    on(dockSplit,'pointerdown',event=>{
      if(event.button!==0||dragDock)return;
      event.preventDefault();dockSplit.focus({preventScroll:true});
      dragDock={id:event.pointerId,x:event.clientX,width:dockPanel.getBoundingClientRect().width};
      try{dockSplit.setPointerCapture(event.pointerId);}catch(_){}
    });
    on(dockSplit,'pointermove',event=>{
      if(dragDock?.id!==event.pointerId)return;
      dockWidth=Math.round(Math.min(520,Math.max(262,dragDock.width+dragDock.x-event.clientX)));
      applyDock();
    });
    function finishDock(event){
      if(dragDock?.id!==event.pointerId)return;
      dragDock=null;applyDock(true);
    }
    for(const event of ['pointerup','pointercancel','lostpointercapture'])on(dockSplit,event,finishDock);
    on(dockSplit,'keydown',event=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      event.preventDefault();
      dockWidth=event.key==='Home'?262:event.key==='End'?520:
        Math.min(520,Math.max(262,dockWidth+(event.key==='ArrowLeft'?16:-16)));
      applyDock(true);
    });
    action('airport-search-open',()=>openAirportSearch(browseHost.hidden));
    action('airport-search-close',()=>openAirportSearch(false));
    for(const view of ['route','profile'])action('bottom-'+view,()=>{
      for(const section of ['route','profile']){
        const active=section===view;
        q('[data-bottom-'+section+']').hidden=!active;
        q('[data-act=bottom-'+section+']').setAttribute('aria-pressed',String(active));
      }
    });
    action('expand-waypoints',()=>{
      waypointsExpanded=!waypointsExpanded;
      q('.sky-legs').dataset.expanded=String(waypointsExpanded);
      const button=q('[data-act=expand-waypoints]');
      button.setAttribute('aria-pressed',String(waypointsExpanded));
      button.textContent=waypointsExpanded?'Свернуть список':'Развернуть список';
    });
    action('selected-edit',event=>{
      const index=plan.via.indexOf(selectedPoint);
      if(index>=0)openEditor(index,event.currentTarget);
    });
    action('selected-up',()=>{const i=plan.via.indexOf(selectedPoint);if(i>0)swap(i,-1);});
    action('selected-down',()=>{const i=plan.via.indexOf(selectedPoint);if(i>=0&&i<plan.via.length-1)swap(i,1);});
    action('selected-remove',()=>removeWaypoint(selectedPoint));
    action('plus',()=>zoom(1.45));action('minus',()=>zoom(1/1.45));action('fit',fit);
    action('map-fit',fit);
    action('map-menu',()=>{
      if(mapMenuTarget){closeMapMenu(true);return;}
      const {w,h}=size();openMapMenu(w/2,h/2);
    });
    action('ctx-close',()=>closeMapMenu(true));
    for(const [name,kind] of [['ctx-departure','from'],['ctx-destination','to']]){
      action(name,()=>{
        const airport=mapMenuTarget?.airport;closeMapMenu();
        if(airport){workbench.show('route');setAirport(kind,airport);}
      });
    }
    action('ctx-alternate',()=>{
      const airport=mapMenuTarget?.airport;closeMapMenu();
      if(!airport||airport.code===plan.to?.code)return;
      plan.alternate=airport;
      alternatePanel.sync();workbench.show('route');save();render();
    });
    on(root,'storage',event=>{
      if(event.key===root.SkyAppearance?.KEY)appearance?.reload();
    });
    action('appearance',async()=>{
      if(nativeMode&&typeof nativeBridge.settings==='function'){
        try{const reply=await nativeBridge.settings();if(reply?.status==='ok')return;}
        catch(_){}
        status('Окно настроек не открылось.',true);return;
      }
      const tray=q('[data-settings-tray]');tray.hidden=!tray.hidden;
      q('[data-act=appearance]').setAttribute('aria-expanded',String(!tray.hidden));
    });
    action('ctx-airport',()=>{const airport=mapMenuTarget?.airport;closeMapMenu();if(airport)showAirportCard(airport);});
    function closeAirportCard(){
      airportCard=null;q('[data-airport-card]').hidden=true;
      const back=returnFromAirport;returnFromAirport=null;
      (back||canvas).focus({preventScroll:true});
    }
    action('airport-card-close',closeAirportCard);
    on(q('[data-airport-card]'),'keydown',event=>{
      if(event.key!=='Escape')return;
      event.preventDefault();event.stopPropagation();closeAirportCard();
    });
    function zoomToAirport(airport,arrivalOnly=false){
      if(following)setFollowing(false);
      if(!layers.runways)q('[data-layer=runways]').click();
      zoomMotion=null;
      view.lat=airport.lat;view.lon=R.wrapLon(airport.lon);
      const strips=stripsFor(airport.code);
      if(desktopView&&strips.length){
        const selected=arrivalOnly&&plan.arrivalRunway?strips.filter(s=>
          [s[4],s[5]].some(id=>R.arrivalRunway(id)===plan.arrivalRunway)):[];
        const points=(selected.length?selected:strips).flatMap(s=>[
          {lat:s[0],lon:s[1]},{lat:s[2],lon:s[3]}
        ]);
        const framed=L.fitRoute(points,{...size(),route:R,maxZoom});
        if(framed)Object.assign(view,framed);
      }else view.zoom=Math.max(view.zoom,strips.length||runwayLookup&&runwaySession?420:35);
      save();schedule();
    }
    action('airport-card-center',()=>{if(airportCard)zoomToAirport(airportCard);});
    action('airport-card-from',()=>{if(airportCard)setAirport('from',airportCard);});
    action('airport-card-to',()=>{if(airportCard)setAirport('to',airportCard);});
    on(canvas,'dblclick',event=>{
      if(inspecting||event.button!==0)return;
      const rect=canvas.getBoundingClientRect(),airport=targetAirport(event.clientX-rect.left,event.clientY-rect.top);
      if(!airport)return;
      event.preventDefault();showAirportCard(airport);zoomToAirport(airport);
    });
    action('ctx-runways',()=>{
      const airport=mapMenuTarget?.airport;closeMapMenu();
      if(!airport)return;
      zoomToAirport(airport);
    });
    function mapAdd(insert){
      const target=mapMenuTarget;closeMapMenu();
      if(!target||pending||insert&&!target.leg)return;
      try{
        const point=insert?unproject(target.leg.x,target.leg.y,size().w,size().h):target.position;
        const result=Waypoints.insert(R,plan,coordinateStrings(point),{
          smart:smartWaypoint(),index:insert?target.leg.index:undefined
        });
        workbench.show('route');selectEditedWaypoint(result);
        status('Добавлена точка '+pointName(result.point)+'.');
      }catch(error){status(error.message,true);}
    }
    action('ctx-add',()=>mapAdd(false));
    action('ctx-insert',()=>mapAdd(true));
    action('ctx-edit-point',()=>{
      const point=mapMenuTarget?.waypoint;closeMapMenu();
      const index=plan.via.indexOf(point);
      if(index>=0&&!pending)openEditor(index,canvas);
    });
    action('ctx-move-point',()=>{
      const point=mapMenuTarget?.waypoint;closeMapMenu();
      if(!plan.via.includes(point)||pending)return;
      selectedPoint=movingPoint=point;inserting=false;inspecting=true;
      if(following)setFollowing(false);
      canvas.focus({preventScroll:true});render();
    });
    action('ctx-delete-point',()=>{
      const point=mapMenuTarget?.waypoint;closeMapMenu(true);
      removeWaypoint(point);
    });
    on(el,'keydown',event=>{
      if(event.key==='Escape'&&mapMenuTarget){event.preventDefault();closeMapMenu(true);return;}
      if(event.target===canvas&&(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')){
        event.preventDefault();const {w,h}=size();openMapMenu(w/2,h/2);
      }
    });
    on(q('[data-map-menu]'),'keydown',event=>{
      if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
      const buttons=Array.from(q('[data-map-menu]').querySelectorAll('button:not([hidden]):not(:disabled)'));
      if(!buttons.length)return;
      const current=buttons.indexOf(el.ownerDocument.activeElement);
      const n=event.key==='Home'?0:event.key==='End'?buttons.length-1:
        (current+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
      event.preventDefault();buttons[n].focus({preventScroll:true});
    });
    on(el.ownerDocument,'pointerdown',event=>{
      if(mapMenuTarget&&!q('[data-map-menu]').contains(event.target)&&!q('[data-act=map-menu]').contains(event.target))
        closeMapMenu();
    },true);
    action('inspect-map',()=>{
      inspecting=!inspecting;movingPoint=null;inserting=false;
      if(inspecting)canvas.focus({preventScroll:true});
      syncPointTools();
    });
    action('move-map-point',()=>{
      if(!plan.via.includes(selectedPoint))return;
      movingPoint=selectedPoint;
      if(following)setFollowing(false);
      canvas.focus({preventScroll:true});
      syncPointTools();
    });
    action('insert-map-point',()=>{
      if(!plan.from||!plan.to||plan.via.length>=R.MAX_WAYPOINTS)return;
      if(following)setFollowing(false);
      inserting=true;movingPoint=null;
      canvas.focus({preventScroll:true});syncPointTools();
    });
    action('cancel-map-move',()=>{movingPoint=null;inserting=false;syncPointTools();});
    function restoreHistory(direction){
      if(pending||fueling||editingAirport||editingPoint)return;
      const snapshot=history[direction]();
      if(!snapshot)return;
      delete plan.alternate;delete plan.arrivalRunway;delete plan.arrivalApproach;
      Object.assign(plan,snapshot);
      selectedPoint=movingPoint=null;inserting=false;
      alternatePanel.sync();syncAirports();nextMapMode();
      q('[data-field=alt]').value=plan.alt;q('[data-field=rules]').value=plan.rules;
      save(false);render();
      status(direction==='undo'?'Правка маршрута отменена.':'Правка маршрута повторена.');
    }
    action('undo-route',()=>restoreHistory('undo'));
    action('redo-route',()=>restoreHistory('redo'));
    on(el,'keydown',event=>{
      if(!(event.ctrlKey||event.metaKey)||event.altKey||event.repeat||
        event.key.toLowerCase()!=='z'||event.target?.isContentEditable||
        /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName||''))return;
      const direction=event.shiftKey?'redo':'undo';
      if(q('[data-act='+direction+'-route]').disabled)return;
      event.preventDefault();restoreHistory(direction);
    });
    action('follow-plane',()=>{if(aircraftFix)setFollowing(!following);});
    on(canvas,'keydown',event=>{
      if(event.key==='Delete'&&!event.repeat&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&plan.via.includes(selectedPoint)){
        event.preventDefault();removeWaypoint(selectedPoint);return;
      }
      if(event.key==='Escape'&&inspecting){
        event.preventDefault();
        if(movingPoint||inserting){movingPoint=null;inserting=false;}
        else inspecting=false;
        syncPointTools();
        return;
      }
    });
    action('ownship',()=>{if(aircraftFix)revealPoint(aircraftFix);});
    action('sim-center',()=>{if(aircraftFix){q('[data-sim-link]').open=false;revealPoint(aircraftFix);}});
    action('go-aircraft',()=>workbench.show('aircraft',{focus:true}));
    action('send-from-pane',()=>q('[data-act=send]').click());
    const libraryRefresh=[];
    function initLibrary(kind) {
      const panel=q('[data-library='+kind+']');
      const sel=panel.querySelector('[data-library-choice]');
      const name=panel.querySelector('[data-library-name]');
      const report=panel.querySelector('[data-library-status]');
      const confirm=panel.querySelector('[data-library-confirm]');
      let deleting=null;
      function say(msg,error=false){report.textContent=msg;report.dataset.error=String(error);}
      function buttons(action){return panel.querySelector('[data-library-action='+action+']');}
      function enabled(available=true){
        for(const a of ['open','remove','update'])buttons(a).disabled=!available||!sel.value;
        buttons('new').disabled=!available;
      }
      function cancel(){
        deleting=null;confirm.hidden=true;
      }
      function reload(id=sel.value) {
        try{
          const values=library.list(kind);
          const placeholder=document.createElement('option');
          placeholder.value='';placeholder.textContent=values.length?'Выбери запись':'Пока пусто';
          const options=values.map(entry=>{
            const opt=document.createElement('option');opt.value=entry.id;opt.textContent=entry.name;return opt;
          });
          domReset(sel,placeholder,...options);
          if(values.some(entry=>entry.id===id))sel.value=id;
          enabled();
          if(kind==='aircraft')syncAircraftChoices();
        }catch(e){say(e.message,true);enabled(false);}
      }
      function write(id) {
        cancel();
        try{
          const v=kind==='routes'?C.saveRoute(R,plan,view):C.saveAircraft(F,performance);
          const label=name.value.trim() || (kind==='routes'?plan.from.code+' → '+plan.to.code:'');
          const saved=library.put(kind,label,v,id);
          reload(saved);
          name.value=library.get(kind,saved).name;
          if(kind==='aircraft'){performance.selectedId=saved;savePerformance();syncAircraftChoices();}
          say(id?'Запись обновлена.':'Сохранено на этом устройстве.');
        }catch(e){say(e.message,true);}
      }
      on(sel,'change',()=>{
        cancel();enabled();say('');
        try{name.value=sel.value?library.get(kind,sel.value).name:'';}
        catch(e){say(e.message,true);reload('');}
      });
      on(buttons('new'),'click',()=>write());
      on(buttons('update'),'click',()=>{if(sel.value)write(sel.value);});
      on(buttons('open'),'click',()=>{
        cancel();
        try{
          const entry=library.get(kind,sel.value);
          if(kind==='routes'){
            if(pending||fueling)throw Error('Дождись завершения текущего действия.');
            const restored=C.openRoute(R,entry.value,airportByCode);
            closeEditor(false);editingAirport=null;zoomMotion=null;
            delete plan.alternate;delete plan.arrivalRunway;delete plan.arrivalApproach;
            Object.assign(plan,restored.plan,{via:Waypoints.normalizeNames(restored.plan.via)});Object.assign(view,restored.view);
            alternatePanel.sync();syncAirports();nextMapMode();
            q('[data-field=alt]').value=plan.alt;q('[data-field=rules]').value=plan.rules;
            save();
          }else{
            if(fueling)throw Error('Дождись завершения заправки.');
            applySavedAircraft(entry);
          }
          render();say('Открыто: '+entry.name);
        }catch(e){say(e.message,true);}
      });
      on(buttons('remove'),'click',()=>{
        try{
          const entry=library.get(kind,sel.value);deleting=entry.id;
          say('Удалить «'+entry.name+'» из списка?');confirm.hidden=false;buttons('confirm').focus();
        }catch(e){say(e.message,true);}
      });
      on(buttons('cancel'),'click',()=>{cancel();say('Удаление отменено.');buttons('remove').focus();});
      on(buttons('confirm'),'click',()=>{
        const id=deleting;cancel();
        if(!id)return;
        try{
          library.remove(kind,id);
          if(kind==='aircraft'&&performance.selectedId===id){
            performance.selectedId=undefined;savePerformance();
          }
          reload('');name.value='';say('Запись удалена. Текущие параметры не изменены.');sel.focus();
        }
        catch(e){say(e.message,true);}
      });
      on(root,'storage',e=>{if(e.key==='skyroute.catalog.v1'){cancel();reload();}});
      libraryRefresh.push(reload);
      reload();
    }
    initLibrary('routes');initLibrary('aircraft');
    let plnCandidate=null,backupCandidate=null,plnRead=0,backupRead=0;
    async function download(data,filename,type){
      if(nativeFiles){
        const kind=filename.toLowerCase().endsWith('.pln')?'pln':'backup';
        return nativeFiles.save(kind,data,filename);
      }
      const url=URL.createObjectURL(new Blob([data],{type}));
      const link=document.createElement('a');
      link.href=url;link.download=filename;
      domAppend(el,link);link.click();domRemove(link);
      setTimeout(()=>URL.revokeObjectURL(url),2000);
      return true;
    }
    function clearPln(){
      plnRead++;plnCandidate=null;q('[data-pln-stage]').hidden=true;
    }
    function clearBackup(){
      backupRead++;backupCandidate=null;q('[data-backup-stage]').hidden=true;
    }
    function backupStatus(message,error=false){
      const out=q('[data-backup-status]');out.textContent=message;out.dataset.error=String(error);
    }
    function stagePln(contents){
      plnCandidate=root.SkyPln.read(contents,airportByCode);
      const staged=plnCandidate.plan;
      q('[data-pln-summary]').textContent=staged.from.code+' → '+staged.to.code+' · '+staged.via.length+
        ' промежуточных. Заменить текущий план?';
      q('[data-pln-stage]').hidden=false;
      q('[data-act=pln-apply]').focus();
    }
    function stageBackup(contents){
      workbench.show('library');
      q('[data-backup-pane]').open=true;
      backupCandidate=C.parseBackup(contents,R,F,airportByCode);
      backupStatus('В копии: маршрутов '+backupCandidate.routes.length+', профилей '+backupCandidate.aircraft.length+
        '. Текущие записи не заменяются.');
      q('[data-backup-stage]').hidden=false;
      q('[data-act=backup-apply]').focus();
    }
    action('pln-picker',()=>{
      if(bridge)return;
      if(nativeFiles){clearPln();void nativeFiles.open('pln');}
      else q('[data-file=pln]').click();
    });
    action('pln-cancel',()=>{clearPln();status('Открытие PLN отменено.');void nativeFiles?.drain();});
    on(q('[data-file=pln]'),'change',async e=>{
      if(bridge||nativeFiles)return;
      const file=e.target.files?.[0];e.target.value='';clearPln();
      if(!file)return;
      const request=plnRead;
      try{
        if(file.size>root.SkyPln.maxBytes)throw Error('Файл PLN больше 256 КиБ.');
        const contents=await file.text();
        if(disposed||request!==plnRead)return;
        stagePln(contents);
      }catch(error){
        if(!disposed&&request===plnRead){
          diagnostic.mark('file','blocked','invalidFile');
          status(error.message,true);
        }
      }
    });
    let ofp=null,ofpRequest=0;
    const ofpStatus=q('[data-ofp-status]');
    q('[data-sb-online]').hidden=typeof nativeBridge?.simbrief!=='function';
    function clearOFP(){
      ofp=null;ofpRequest++;
      ofpStatus.textContent='';
      q('[data-ofp-preview]').hidden=true;
    }
    async function readOFP(read){
      clearOFP();
      const token=ofpRequest;
      ofpStatus.textContent='Читаю OFP…';
      try{
        const data=await read();
        if(disposed||token!==ofpRequest)return;
        ofp=root.SkyFlights.parse(data,airportByCode,R);
        ofpStatus.textContent=ofp.summary;
        q('[data-ofp-preview]').hidden=false;
      }catch(error){
        if(!disposed&&token===ofpRequest)ofpStatus.textContent=error.message;
      }
    }
    on(q('[data-ofp-cancel]'),'click',clearOFP);
    on(q('[data-pilot]'),'input',clearOFP);
    on(q('[data-fetch-ofp]'),'click',()=>readOFP(async()=>{
      const reply=await nativeBridge.simbrief(q('[data-pilot]').value.trim());
      if(!reply?.data)throw Error(reply?.error||'SimBrief недоступен.');
      return reply.data;
    }));
    on(q('[data-ofp-file]'),'change',event=>{
      const file=event.target.files[0];event.target.value='';
      if(file)void readOFP(async()=>{
        if(file.size>8388608)throw Error('OFP превышает 8 МиБ.');
        try{return JSON.parse(await file.text());}catch{throw Error('Проверь формат JSON.');}
      });
    });
    on(q('[data-ofp-apply]'),'click',()=>{
      if(!ofp)return;
      if(pending||fueling||bridge||plnCandidate){
        ofpStatus.textContent='Заверши текущую операцию перед импортом.';return;
      }
      const imported=ofp;clearOFP();
      for(const [code,ft] of imported.elevations)heightStore.update(code,ft);
      applyImported(imported,'SimBrief');
    });
    action('pln-apply',()=>{
      if(!plnCandidate||pending||fueling||bridge)return;
      applyImported(plnCandidate,'PLN');
    });
    function applyImported(imported,source){
      clearPln();closeEditor(false);editingAirport=null;zoomMotion=null;
      delete plan.alternate;delete plan.arrivalRunway;delete plan.arrivalApproach;
      Object.assign(plan,imported.plan,{via:Waypoints.normalizeNames(imported.plan.via)});
      alternatePanel.sync();syncAirports();nextMapMode();
      q('[data-field=alt]').value=plan.alt;q('[data-field=rules]').value=plan.rules;
      workbench.show('route');diagnostic.mark('file','local','fileRead');
      fit();save();render();status('Открыт '+source+': '+imported.title);
      void nativeFiles?.drain();
    }
    action('backup-export',async()=>{
      if(bridge)return;
      try{
        const saved=await download(library.exportBackup(),'SkyRoute-backup-'+new Date().toISOString().slice(0,10)+'.json','application/json');
        if(saved)backupStatus('Копия сохранённых маршрутов и профилей сохранена.');
      }catch(error){backupStatus(error.message,true);}
    });
    action('backup-picker',()=>{
      if(bridge)return;
      if(nativeFiles){clearBackup();void nativeFiles.open('backup');}
      else q('[data-file=backup]').click();
    });
    action('backup-cancel',()=>{clearBackup();backupStatus('Импорт копии отменён.');void nativeFiles?.drain();});
    on(q('[data-file=backup]'),'change',async e=>{
      if(bridge||nativeFiles)return;
      const file=e.target.files?.[0];e.target.value='';clearBackup();
      if(!file)return;
      const request=backupRead;
      try{
        if(file.size>C.backupBytes)throw Error('Копия больше 1 МиБ.');
        const contents=await file.text();
        if(disposed||request!==backupRead)return;
        stageBackup(contents);
      }catch(error){if(!disposed&&request===backupRead)backupStatus(error.message,true);}
    });
    action('backup-apply',()=>{
      if(!backupCandidate||bridge)return;
      try{
        const result=library.mergeBackup(backupCandidate);
        diagnostic.mark('file','local','backup');
        clearBackup();libraryRefresh.forEach(fn=>fn());
        backupStatus('Добавлено: '+result.added+'. Переименовано: '+result.renamed+
          '. Уже было в библиотеке: '+result.skipped+'.');
        void nativeFiles?.drain();
      }catch(error){backupStatus(error.message,true);}
    });
    function changePerformance(profile) {
      performance={profile,settings:F.preset(profile)};
      savePerformance();
      syncFuel();reportFuel('');render();
    }
    on(q('[data-fuel-profile]'),'change',e=>{
      const value=e.target.value;
      if(fueling){syncAircraftChoices();return;}
      try{
        if(value.startsWith('saved:'))applySavedAircraft(library.get('aircraft',value.slice(6)));
        else changePerformance(value);
      }catch(error){syncAircraftChoices();reportFuel(error.message,true);}
    });
    action('profile-reset',()=>changePerformance(performance.profile));
    for(const field of Array.from(el.querySelectorAll('[data-fuel]'))) {
      on(field,'input',()=>{
        const key=field.dataset.fuel;
        performance.settings[key]=field.type==='checkbox'?field.checked:field.valueAsNumber;
        q('[data-passengers]').hidden=!performance.settings.passengers;
        savePerformance();reportFuel('');render();
      });
    }
    action('aircraft-info',()=>{
      if(!fuelService)return;
      try{
        const a=fuelService.inspect();
        if(!a.title || ![a.empty,a.max].every(n=>Number.isFinite(n)&&n>0) || a.max<a.empty)
          throw Error('MSFS не сообщил допустимую массу самолёта.');
        performance.settings.empty=Math.round(a.empty);
        performance.settings.max=Math.round(a.max);
        savePerformance();syncFuel();render();
        const usable=Math.max(0,a.current-a.unusable)*a.density;
        reportFuel(a.title+(Number.isFinite(usable)?' · в баках ≈ '+number(usable)+' кг':'')+
          '. Скорость и расход остаются из настроек.');
      }catch(e){reportFuel(e.message,true);}
    });
    action('refuel',async()=>{
      if(!fuelService||fueling||!fuelResult||fuelResult.overweight>0)return;
      const target=fuelResult.block;
      const trace=diagnostic.start('fuel');
      fueling=true;render();reportFuel('Проверяю стоянку, баки и массу самолёта…');
      try{
        const r=await fuelService.add(target);
        if(disposed)return;
        const messages={
          filled:'MSFS подтвердил заправку. Топливо в баках: ',
          enough:'Топлива уже достаточно; ничего не добавлено. В баках: ',
          partial:'Добавлена только часть. Топливо в баках: ',
          overshoot:'Самолёт принял больше расчёта. Проверь баки. Сейчас: ',
          unconfirmed:'Заправка не подтверждена. Проверь баки перед повтором. Сейчас: '
        };
        const ok=['filled','enough'].includes(r.state);
        diagnostic.finish(trace,ok?'ok':r.state==='partial'?'partial':'blocked',
          r.state==='filled'?'fuelAdded':r.state==='enough'?'fuelEnough':'unknown');
        reportFuel(messages[r.state]+number(r.kg)+' кг.',!ok);
      }catch(e){
        if(!disposed){diagnostic.finish(trace,'blocked','unknown');reportFuel(e.message,true);}
      }
      finally{fueling=false;if(!disposed)render();}
    });
    action('clear',() => {
      closeEditor(false);
      plan.via=[]; plan.from=plan.to=null; delete plan.alternate;delete plan.arrivalRunway;delete plan.arrivalApproach; editingAirport=null;
      alternatePanel.sync();syncAirports(); nextMapMode(); status(bridge?'Маршрут очищен.':'Предпросмотр · офлайн');
      save(); render();
    });
    action('reverse',() => {
      if (!plan.from || !plan.to || editingAirport) return;
      closeEditor(false);
      delete plan.arrivalRunway;delete plan.arrivalApproach;Object.assign(plan,R.reverse(plan));dropConflictingAlternate();
      syncAirports(); nextMapMode(); save(); render();
    });
    action('coordinate', e => openEditor(plan.via.length,e.currentTarget));
    action('commit-coordinate',commitEditor);
    action('cancel-coordinate',() => closeEditor());
    on(q('.sky-editor'),'keydown',e => {
      if (e.key==='Escape') { e.preventDefault(); closeEditor(); }
      if (e.key==='Enter' && e.target.matches('[data-coord]')) {e.preventDefault();commitEditor();}
    });
    action('export',async() => {
      try{
        const xml=R.toEfbPln(plan);
        const saved=await download(xml,plan.from.code+'-'+plan.to.code+'-MSFS2024.pln','application/xml;charset=utf-8');
        if(!saved||disposed)return;
        diagnostic.mark('file','local','fileRead');
        status(plan.alternate?'Файл .PLN сохранён. Запасной аэродром остаётся только в плане SkyRoute.':
          'Файл .PLN сохранён для планшета MSFS.');
      }catch(e){if(!disposed)status(e.message,true);}
    });
    async function inspectCurrentRoute(){
      if(disposed||pending||fueling||Review.summarize(R,plan).issue)return;
      const snapshot={...plan,via:plan.via.slice()};
      const sentStamp=routeStamp(snapshot);
      const trace=diagnostic.start('route');
      pending=true;render();
      status('Читаю текущий маршрут MSFS, ничего не отправляю…');
      try{
        const result=nativeInspect?await nativeBridge.inspectRoute(snapshot):await bridge.inspect(snapshot);
        if(disposed)return;
        if(routeStamp(plan)!==sentStamp){
          diagnostic.finish(trace,'partial','unknown');
          status('План изменился во время проверки. Сверь новую версию ещё раз.',true);
          return;
        }
        const outcome=root.SkyDiagnostics.transferOutcome(result);
        diagnostic.routeResult(result?.diagnostic||null);
        diagnostic.finish(trace,outcome.phase,outcome.detail);
        lastTransmission={stamp:sentStamp,label:outcome.label};
        status(result?.message||'Проверка маршрута недоступна.',outcome.phase!=='ok');
      }catch(_){
        if(!disposed){
          diagnostic.finish(trace,'blocked','unknown');
          status('Не удалось прочитать текущий маршрут MSFS.',true);
        }
      }finally{pending=false;if(!disposed)render();}
    }
    action('send',async () => {
      if (!canSend || pending) return;
      workbench.show('simulator');
      const trace=diagnostic.start('route');
      diagnostic.routeResult(null);
      const snapshot={...plan,via:plan.via.slice()};
      lastTransmission={stamp:routeStamp(snapshot),label:'Передаю в MSFS…'};
      pending=true;render();
      try {
        status(nativeSend?'Ожидаю плагин MSFS…':'Подключаюсь к MSFS…');
        const result=nativeSend?await nativeBridge.sendRoute(snapshot):
          await bridge.send(snapshot,message=>{if(!disposed)status(message);});
        if(!disposed&&result?.diagnostic)diagnostic.routeResult(result.diagnostic);
        if(result?.state==='error'||!result?.state)throw Error(result?.message||'Канал отправки недоступен.');
        if(!disposed){
          const outcome=root.SkyDiagnostics.transferOutcome(result);
          diagnostic.finish(trace,outcome.phase,outcome.detail);
          lastTransmission.label=outcome.label;
          status(result.message,outcome.phase!=='ok');
        }
      } catch (e) {
        if(!disposed){
          if(e.diagnostic)diagnostic.routeResult(e.diagnostic);
          lastTransmission.label='Передача не подтверждена';diagnostic.finish(trace,'blocked','unknown');status(e.message||String(e),true);
        }
      }
      finally { pending=false; if (!disposed) render(); }
    });
    on(q('[data-field=alt]'),'input', e => { plan.alt=e.target.valueAsNumber; save(false); render(); });
    on(q('[data-field=alt]'),'change',()=>{save();render();});
    on(q('[data-arrival-approach]'),'change',event=>{
      const candidate=liveRunways.get(plan.to?.code);
      const choices=candidate?.approachLive?candidate.approaches:[];
      const selected=choices.find(item=>R.approachKey(item)===event.target.value&&
        (!plan.arrivalRunway||plan.arrivalRunway===item.runway));
      if(selected)plan.arrivalApproach=selected;
      else delete plan.arrivalApproach;
      save();render();
    });
    on(q('[data-arrival-runway]'),'change',event=>{
      const runway=R.arrivalRunway(event.target.value);
      if(runway)plan.arrivalRunway=runway;
      else delete plan.arrivalRunway;
      if(arrivalView&&airportCard?.code===plan.to?.code)drawAirportCard();
      if(runway&&plan.arrivalApproach?.runway!==runway)delete plan.arrivalApproach;
      save();render();
    });
    on(q('[data-field=rules]'),'change',e => {
      plan.rules=e.target.value;
      if(plan.rules!=='IFR')delete plan.arrivalApproach;
      save();render();
    });
    function nearestAirport(x,y,radius){
      let airport=null,best=radius;
      for(const marker of markers){
        const d=Math.hypot(x-marker.x,y-marker.y);
        if(d<best){best=d;airport=marker.a;}
      }
      return airport;
    }
    function mapHover(item){
      cursor=item?.world||null;
      const a=item?nearestAirport(item.point.x,item.point.y,12):null;
      const tag=q('[data-map-hover]');
      const code=q('[data-map-code]');
      const name=q('[data-map-airport]');
      if(a){
        if(code.textContent!==a.code)code.textContent=a.code;
        if(name.textContent!==a.name)name.textContent=a.name;
      }
      tag.hidden=!a;
      schedule();
    }
    function inspectTap({x,y,w,h}){
      if(inserting){
        const hit=L.nearestLeg(track(elements(),view.zoom),view,{x,y,w,h},R.wrapLon);
        if(!hit){status('Кликни ближе к линии маршрута.',true);return;}
        const target=unproject(hit.x,hit.y,w,h);
        try{
          selectEditedWaypoint(Waypoints.insert(R,plan,coordinateStrings(target),{index:hit.index}));
          status('Точка вставлена в маршрут.');
        }catch(error){status(error.message,true);}
        return;
      }
      if(movingPoint){
        moveWaypoint(movingPoint,unproject(x,y,w,h));
        return;
      }
      let nearest=null,best=15;
      for(const point of elements()){
        const [px,py]=project(point.lat,point.lon,w,h);
        const delta=Math.hypot(x-px,y-py);
        if(delta<best){nearest=point;best=delta;}
      }
      selectedPoint=nearest;
      render();
    }
    function waypointAt({x,y,w,h}){
      let point=null,best=14;
      for(const item of plan.via){
        const [px,py]=project(item.lat,item.lon,w,h);
        const delta=Math.hypot(x-px,y-py);
        if(delta<best){point=item;best=delta;}
      }
      return point;
    }
    function targetAirport(x,y){
      const center=nearestAirport(x,y,17);
      if(center)return center;
      let best=12,airport=null;
      for(const strip of runwayHits){
        const {ax,ay,bx,by}=strip,dx=bx-ax,dy=by-ay;
        const along=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy)));
        const distance=Math.hypot(x-ax-along*dx,y-ay-along*dy);
        if(distance<best){best=distance;airport=strip.airport;}
      }
      return airport;
    }
    function closeMapMenu(focus=false){
      if(!mapMenuTarget)return;
      mapMenuTarget=null;q('[data-map-menu]').hidden=true;
      q('[data-act=map-menu]').setAttribute('aria-expanded','false');
      if(focus)canvas.focus({preventScroll:true});
    }
    function openMapMenu(x,y){
      const {w,h}=size();
      if(w<2||h<2)return;
      const menu=q('[data-map-menu]'),box={x,y,w,h};
      const waypoint=waypointAt(box);
      const airport=waypoint?null:targetAirport(x,y),position=unproject(x,y,w,h);
      const leg=!waypoint&&plan.from&&plan.to?L.nearestLeg(track(elements(),view.zoom),view,box,R.wrapLon):null;
      mapMenuTarget={airport,waypoint,position,leg};
      q('[data-act=map-menu]').setAttribute('aria-expanded','true');
      q('[data-map-menu-title]').textContent=waypoint?pointName(waypoint):airport?airport.code+' · '+airport.name:
        position.lat.toFixed(3)+'° / '+position.lon.toFixed(3)+'°';
      for(const action of ['departure','destination','alternate','airport','runways']){
        q('[data-act=ctx-'+action+']').hidden=!airport;
      }
      q('[data-act=ctx-alternate]').disabled=airport?.code===plan.to?.code;
      q('[data-act=ctx-runways]').disabled=!airport||(!stripsFor(airport.code).length&&!(runwayLookup&&runwaySession));
      for(const act of ['edit','move','delete']){
        const button=q('[data-act=ctx-'+act+'-point]');button.hidden=!waypoint;button.disabled=pending;
      }
      q('[data-act=ctx-add]').hidden=Boolean(waypoint);
      q('[data-act=ctx-add]').disabled=pending||plan.via.length>=R.MAX_WAYPOINTS;
      q('[data-act=ctx-insert]').hidden=!leg;
      q('[data-act=ctx-insert]').disabled=pending||plan.via.length>=R.MAX_WAYPOINTS;
      menu.hidden=false;
      menu.style.left=Math.max(3,Math.min(x+4,w-menu.offsetWidth-5))+'px';
      menu.style.top=Math.max(3,Math.min(y+4,h-menu.offsetHeight-5))+'px';
      menu.querySelector('button:not([hidden]):not(:disabled)')?.focus({preventScroll:true});
    }
    function mapTap(hit){
      if(inspecting){inspectTap(hit);return;}
      let point=null,best=15;
      for(const item of elements()){
        const [x,y]=project(item.lat,item.lon,hit.w,hit.h);
        const delta=Math.hypot(x-hit.x,y-hit.y);
        if(delta<best){best=delta;point=item;}
      }
      if(point){selectedPoint=point;render();}
      else{
        const airport=targetAirport(hit.x,hit.y);
        if(airport)showAirportCard(airport);
      }
    }
    waypointInput=root.SkyWaypointInput.mount(canvas,{
      hit:hit=>!pending&&!mapInput?.busy()?waypointAt(hit):null,
      begin(point){
        closeMapMenu();if(following)setFollowing(false);
        if(zoomMotion){zoomMotion=null;save();}
        selectedPoint=point;movingPoint=null;inserting=false;
      },
      preview(point,hit){
        dragPreview=hit?{point,target:unproject(hit.x,hit.y,hit.w,hit.h)}:null;
        schedule();
      },
      commit(point,hit){
        dragPreview=null;
        if(!moveWaypoint(point,unproject(hit.x,hit.y,hit.w,hit.h)))schedule();
      },
      cancel(){dragPreview=null;schedule();},
      tap:mapTap,
      menu(hit){openMapMenu(hit.x,hit.y);}
    });
    mapInput=root.SkyMapInput.mount(canvas,{
      toWorld:unproject,
      centerOn:R.centerForZoom,
      wrapLongitude:R.wrapLon,
      wheelZoom:R.wheelZoom,
      maxZoom
    },{
      readView:()=>({...view}),
      applyView(next){closeMapMenu();if(following)setFollowing(false);Object.assign(view,next);schedule();},
      commitView:save,
      interruptZoom(){
        if(zoomMotion){zoomMotion=null;save();}
      },
      hover:mapHover,tap:mapTap,zoom(factor,point){if(!waypointInput.busy())zoom(factor,point);},fit
    });
    if(reducedMotion?.addEventListener)on(reducedMotion,'change',schedule);
    if (typeof ResizeObserver==='function') {
      const observer=new ResizeObserver(()=>{schedule();drawAirportCard();}); observer.observe(canvas);
      cleanups.push(()=>observer.disconnect());
    } else on(root,'resize',schedule);
    syncAirports(); nextMapMode(); syncFuel();
    q('[data-field=alt]').value=plan.alt;
    q('[data-field=rules]').value=plan.rules;
    status('');
    render();
    if(nativeMode){
      nativeFiles=root.SkyDesktopUI.controller(nativeBridge,{
        plan:stagePln,backup:stageBackup,notice:status,
        openAction:kind=>q('[data-act='+(kind==='pln'?'pln-picker':'backup-picker')+']').click(),
        exportAction:kind=>q('[data-act='+(kind==='pln'?'export':'backup-export')+']').click(),
        state({busy}){el.dataset.fileBusy=String(busy);},
        readyForIncoming:()=>!plnCandidate&&!backupCandidate,
        fit,
        info(item){
          const badge=q('[data-desktop-build]');
          badge.textContent=item.version;
          badge.hidden=false;
        }
      });
      nativeFiles.activate();
    }
    if(labelFont.startsWith('"SkyRoute Noto Sans"')&&typeof el.ownerDocument?.fonts?.load==='function'){
      el.ownerDocument.fonts.load('600 11px '+labelFont,'Аэропорт').then(schedule,()=>{});
    }
    const etaTimer=root.setInterval(refreshEta,15000);
    cleanups.push(()=>root.clearInterval(etaTimer));
    if(typeof readAircraft==='function'){
      q('[data-act=ownship]').hidden=false;
      q('[data-act=follow-plane]').hidden=false;
      refreshAircraft();
      let reading=false;
      async function tickAircraft(){
        if(disposed||reading)return;
        if(!xplaneRead){refreshAircraft();return;}
        reading=true;
        try{
          const fix=await nativeBridge.xplanePosition();
          xplaneFix=fix&&Number.isFinite(fix.lat)&&Number.isFinite(fix.lon)?fix:null;
          simLinkStatus=fix?.linkStatus||'not-connected';
          simPluginVersion=fix?.pluginVersion||'';
        }catch(_){xplaneFix=null;simPluginVersion='';}
        finally{reading=false;}
        if(!disposed){
          refreshAircraft();schedule();void updateRunwayLayer();
        }
      }
      if(xplaneRead){
        const note=q('[data-xplane-status]');note.hidden=false;
        note.textContent='Ожидаю запущенный полёт в MSFS с плагином или X‑Plane 12.1.1+.';
        void tickAircraft();
      }
      const timer=root.setInterval(tickAircraft,1000);
      cleanups.push(()=>root.clearInterval(timer));
    }
    return () => {
      disposed=true;if(statusTimer)root.clearTimeout(statusTimer);bridge?.dispose?.();fuelService?.dispose?.();
      browseController?.dispose();appearance?.dispose();terrain?.dispose?.();
      waypointInput?.dispose();mapInput?.dispose();workbench.dispose();routeReview.dispose();layerPanel.dispose();
      alternatePanel?.dispose();nativeFiles?.dispose();
      for(const search of airportSearches.values())search.dispose();
      if(frame)cancelAnimationFrame(frame);cleanups.forEach(fn=>fn());
    };
  }
  root.SkyUI = {mount};
})(globalThis);

