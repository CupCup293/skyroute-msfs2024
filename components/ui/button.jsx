// Adapted from the MIT-licensed shadcn/ui New York registry Button.
// Semantic variants use scoped SkyRoute tokens instead of Tailwind utilities.
import * as React from "react"
import { cva } from "class-variance-authority"
import * as Slot from "@radix-ui/react-slot"

const buttonVariants = cva("nav-button", {
  variants: {
    variant: { default: "nav-primary", outline: "nav-outline", ghost: "nav-ghost" },
    size: { sm: "nav-small", "icon-sm": "nav-icon" },
  },
  defaultVariants: { variant: "ghost", size: "sm" },
})

export function Button({ className, variant = "ghost", size = "sm", asChild = false, ...props }) {
  const Comp = asChild ? Slot.Root : "button"
  return <Comp data-slot="button" data-variant={variant} data-size={size}
    className={buttonVariants({ variant, size, className })} {...props} />
}
