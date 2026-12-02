"use client"

import { CircleHelp } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/ui/hint"

/** Icône « ? » : l'aide ne s'affiche qu'au survol ou au focus clavier. */
export function HelpTip({ label, text }: { label: string; text: string }) {
  return (
    <Hint label={text} side="top">
      <Button type="button" variant="ghost" size="icon-xs" aria-label={label} className="text-muted-foreground size-6">
        <CircleHelp className="h-4 w-4" aria-hidden />
      </Button>
    </Hint>
  )
}
