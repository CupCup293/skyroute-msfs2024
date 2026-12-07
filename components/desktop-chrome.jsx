import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Crosshair, LocateFixed, MapPin, Maximize, Minus, PanelRight, Plane, Plus,
  Redo2, Ruler, Search, Send, Settings2, Undo2, Waypoints } from "lucide-react"
import { Button } from "./ui/button.jsx"
import { ButtonGroup } from "./ui/button-group.jsx"

const commands = [
  ["airport-search-open", Search, "Найти аэропорт", "Найти аэропорт (F4 или Ctrl+K)"],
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
  ["ruler", Ruler, "Измерить расстояние"],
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
    </Button>),
  ]))
  return {
    buttons,
    groups: Object.fromEntries([
      ["route", "Правки плана"], ["map", "Инструменты карты"], ["workspace", "Панели и настройки"],
      ["zoom", "Навигация по карте"],
    ].map(([key, label]) => [key, renderToStaticMarkup(<ButtonGroup aria-label={label} />)])),
  }
}
