"use client"

import { useDelayedTooltip } from "@/lib/ui/use-delayed-tooltip"
import { useId, type ReactNode } from "react"

/** Info-bulle au survol et au focus clavier. */
export function Tip({ text, children, alwaysInDom = false }: { text: string; children: ReactNode; alwaysInDom?: boolean }) {
  const id = useId()
  const { open, handlers: tipHandlers } = useDelayedTooltip()
  return (
    <span
      className="relative inline-flex"
      {...tipHandlers}
    >
      {children}
      {open || alwaysInDom ? (
        <span
          id={id}
          role="tooltip"
          hidden={!open}
          className="bg-popover text-popover-foreground border-border pointer-events-none absolute top-full right-0 z-50 mt-1 rounded-md border px-2 py-1 text-xs whitespace-nowrap shadow-md"
        >
          {text}
        </span>
      ) : null}
    </span>
  )
}
