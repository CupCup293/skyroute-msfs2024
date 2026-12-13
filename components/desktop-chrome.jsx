import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Crosshair, LocateFixed, MapPin, Maximize, Minus, PanelRight, Plane, Plus,
  Redo2, Search, Send, Settings2, Undo2, Waypoints, Navigation, Layers, Map, Library,
  PlaneTakeoff, PlaneLanding, ListOrdered, ChartLine, ArrowDownUp, Radio, Route, Compass, Trash2,
  Timer, Fuel, Weight, ChevronDown, ChevronRight, ChevronLeft, ArrowUp, ArrowDown,
  SlidersHorizontal, Pencil, FolderOpen, Locate, ArrowUpRight, CirclePlus } from "lucide-react"
import { Button } from "./ui/button.jsx"
import { ButtonGroup } from "./ui/button-group.jsx"

const commands = [
  ["airport-search-open", Search, "Найти аэропорт", "Найти аэропорт (F4 или Ctrl+K)", "outline", true],
  ["bottom-route", ListOrdered, "Точки маршрута", null, "ghost", true],
  ["bottom-profile", ChartLine, "Профиль высоты", null, "ghost", true],
  ["reverse", ArrowDownUp, "Обратный маршрут", "Поменять вылет и прилёт местами и развернуть маршрут"],
  ["clear", Trash2, "Очистить маршрут", null, "ghost", true],
  ["selected-edit", Pencil, "Изменить", "Изменить координаты", "ghost", true],
  ["selected-remove", Trash2, "Убрать", "Убрать точку", "ghost", true],
  ["selected-up", ArrowUp, "Поднять выбранную точку"],
  ["selected-down", ArrowDown, "Опустить выбранную точку"],
  ["coordinate", CirclePlus, "Ввести координаты…", null, "outline", true],
  ["undo-route", Undo2, "Отменить правку маршрута", "Отменить правку (Ctrl+Z)"],
  ["redo-route", Redo2, "Повторить правку маршрута", "Повторить правку (Ctrl+Shift+Z)"],
  ["fit", Maximize, "Показать маршрут"],
  ["dock-toggle", PanelRight, "Боковая панель маршрута"],
  ["appearance", Settings2, "Настройки"],
  ["send", Send, "Отправить в MSFS", null, "default", true],
  ["plus", Plus, "Приблизить", "Приблизить (+)"],
  ["minus", Minus, "Отдалить", "Отдалить (−)"],
  ["map-fit", Maximize, "Уместить маршрут на карте", "Уместить маршрут (Home)"],
  ["ownship", Plane, "Показать мой самолёт"],
  ["follow-plane", Crosshair, "Следить за самолётом"],
  ["inspect-map", Waypoints, "Осмотреть точки маршрута"],
  ["map-menu", MapPin, "Действия на карте", "Открыть меню в центре карты"],
  ["sim-center", LocateFixed, "Найти мой самолёт", null, "outline", true],
]

export function chromeMarkup() {
  const buttons = Object.fromEntries(commands.map(([action, Icon, label, title, variant, showText]) => [
    action, renderToStaticMarkup(<Button type="button" data-act={action} aria-label={label}
      title={title || label} variant={variant} size={showText ? "sm" : "icon-sm"}>
      <Icon aria-hidden="true" focusable="false" size={16} strokeWidth={1.75} />
      {showText && <span>{label}</span>}
      {action === "airport-search-open" && <kbd aria-hidden="true">Ctrl+K</kbd>}
    </Button>),
  ]))
  return {
    buttons,
    cityPair: renderToStaticMarkup(
      <div className="nav-city-pair">
        <Button data-endpoint="from" type="button" aria-label="Выбрать вылет">
          <span>Вылет</span><strong>Выбрать</strong>
        </Button>
        <div className="nav-airway" aria-hidden="true"><Plane size={19} strokeWidth={2}/></div>
        <Button data-endpoint="to" type="button" aria-label="Выбрать прилёт">
          <span>Прилёт</span><strong>Выбрать</strong>
        </Button>
      </div>
    ),
    selection: renderToStaticMarkup(
      <div className="nav-selection" hidden>
        <Button type="button" size="icon-sm" data-step="-1" aria-label="Предыдущая точка" title="Предыдущая точка">
          <ChevronLeft size={17} />
        </Button>
        <button type="button" className="nav-segment" title="Показать выбранную точку на карте" aria-label="Центрировать на выбранной точке">
          <strong data-selected-name="" />
          <span data-selected-stats="" />
        </button>
        <Button type="button" size="icon-sm" data-step="1" aria-label="Следующая точка" title="Следующая точка">
          <ChevronRight size={17} />
        </Button>
      </div>
    ),
    start: renderToStaticMarkup(
      <div className="nav-start">
        <Route size={19} aria-hidden="true"/>
        <span>Начни с аэропорта вылета или загрузи план полёта</span>
        <Button type="button" data-open-file="" variant="outline"><FolderOpen size={16}/>Загрузить .PLN</Button>
      </div>
    ),
    icons: Object.fromEntries(Object.entries({
      brand: Navigation, layers: Layers, from: PlaneTakeoff, to: PlaneLanding,
      route: Route, aircraft: Plane, library: Library, simulator: Radio,
      time: Timer, fuel: Fuel, weight: Weight, expand: ChevronDown, next: ArrowUpRight,
      rules: SlidersHorizontal, locate: Locate,
    }).map(([key, Icon]) => [key, renderToStaticMarkup(
      <Icon aria-hidden="true" size={key === 'brand' ? 21 : 16} strokeWidth={1.8} />
    )])),
    footer: renderToStaticMarkup(<footer className="nav-statusbar" aria-label="Состояние карты">
      <div className="nav-tracker" title="Координаты курсора или центра карты">
        <Compass size={14} aria-hidden="true" /><output data-out="coords" aria-live="off" />
      </div>
      <span className="nav-help"><kbd>ПКМ</kbd> Действия <kbd>Home</kbd> Маршрут <kbd>F9</kbd> Только карта</span>
    </footer>),
    divider: renderToStaticMarkup(<div className="nav-plan-split" tabIndex={0} role="separator"
      aria-orientation="horizontal" aria-label="Высота плана полёта" aria-controls="nav-plan"
      title="Изменить высоту плана · ↑ ↓ · двойной щелчок для сброса" />),
    focus: renderToStaticMarkup(<Button type="button" className="nav-focus" size="icon-sm"
      title="Только карта (F9)" aria-label="Только карта" aria-pressed="false" aria-keyshortcuts="F9">
      <Map size={16} aria-hidden="true" />
    </Button>),
    groups: Object.fromEntries([
      ["route", "Правки плана"], ["map", "Инструменты карты"], ["workspace", "Панели и настройки"],
      ["zoom", "Навигация по карте"],
    ].map(([key, label]) => [key, renderToStaticMarkup(<ButtonGroup aria-label={label} />)])),
  }
}
