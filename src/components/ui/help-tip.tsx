"use client"

import { CircleHelp } from "lucide-react"
import { Hint } from "@/components/ui/hint"

type Props = {
  /** Explication affichée en info-bulle (survol et focus clavier) et lue comme nom accessible. */
  label: string
  className?: string
  align?: "center" | "end"
  side?: "top" | "bottom"
}

/**
 * Icône « ? » à placer à côté d'un libellé : l'explication n'occupe pas de place
 * en permanence. L'info-bulle s'ouvre au survol et au focus clavier.
 */
export function HelpTip({ label, className, align, side }: Props) {
  return (
    <Hint label={label} className={className} align={align} side={side}>
      <button
        type="button"
        aria-label={label}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
      >
        <CircleHelp className="h-4 w-4" aria-hidden="true" />
      </button>
    </Hint>
  )
}
