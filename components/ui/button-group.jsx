// Adapted from the MIT-licensed shadcn/ui New York registry ButtonGroup.
import * as React from "react"
export function ButtonGroup({ className, orientation = "horizontal", ...props }) {
  return <div role="group" data-slot="button-group" data-orientation={orientation}
    className={["nav-button-group", className].filter(Boolean).join(" ")} {...props} />
}
