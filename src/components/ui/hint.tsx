"use client"

import { useId, useLayoutEffect, useRef, useState, type ReactElement, cloneElement } from "react"
import { createPortal } from "react-dom"
import { useDelayedTooltip } from "@/lib/ui/use-delayed-tooltip"

type Props = {
  /** Texte de l'info-bulle. */
  label: string
  /** Contrôle enveloppé (bouton, lien). */
  children: ReactElement<{ "aria-describedby"?: string }>
  /** Contrôle désactivé : le conteneur devient focalisable pour rester atteignable au clavier. */
  disabled?: boolean
  className?: string
  /** `end` aligne l'info-bulle sur le bord droit du contrôle (contrôle collé au bord d'un conteneur qui rogne). */
  align?: "center" | "end"
  /** `top` ouvre l'info-bulle au-dessus (contrôle en bas d'un conteneur qui rogne). */
  side?: "top" | "bottom"
}

/** Marge minimale entre l'info-bulle et le bord de la fenêtre. */
const VIEWPORT_MARGIN = 8

/**
 * Info-bulle du projet (même mécanique que `ActionButton`) : visible au survol
 * et au focus clavier, y compris sur un bouton `disabled` (l'enveloppe reçoit
 * les événements que le bouton désactivé n'émet pas). Echap la ferme.
 *
 * L'info-bulle est rendue dans `document.body` en position fixe : une carte ou
 * un cadre en `overflow-hidden` ne la rogne plus et aucun contexte d'empilement
 * parent ne la masque. Elle revient à la ligne et reste dans la fenêtre.
 */
export function Hint({ label, children, disabled = false, className, align = "center", side = "bottom" }: Props) {
  const tipId = useId()
  const { open, handlers } = useDelayedTooltip()
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const wrapperRef = useRef<HTMLSpanElement>(null)
  const tipRef = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    if (!open) {
      setPos(null)
      return
    }
    function place() {
      const anchor = wrapperRef.current?.getBoundingClientRect()
      const tip = tipRef.current
      if (!anchor || !tip) return
      const width = tip.offsetWidth
      const height = tip.offsetHeight
      const wanted = align === "end" ? anchor.right - width : anchor.left + anchor.width / 2 - width / 2
      const left = Math.max(VIEWPORT_MARGIN, Math.min(wanted, window.innerWidth - width - VIEWPORT_MARGIN))
      const top = side === "top" ? anchor.top - height - 4 : anchor.bottom + 4
      setPos({ top, left })
    }
    place()
    window.addEventListener("scroll", place, true)
    window.addEventListener("resize", place)
    return () => {
      window.removeEventListener("scroll", place, true)
      window.removeEventListener("resize", place)
    }
  }, [open, align, side, label])

  return (
    <span
      ref={wrapperRef}
      className={`relative inline-flex ${className ?? ""}`}
      tabIndex={disabled ? 0 : undefined}
      {...handlers}
    >
      {cloneElement(children, { "aria-describedby": tipId })}
      {open ? (
        createPortal(
          <span
            ref={tipRef}
            id={tipId}
            role="tooltip"
            style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? "visible" : "hidden" }}
            className="bg-popover text-popover-foreground border-border pointer-events-none fixed z-[100] w-max max-w-[min(20rem,calc(100vw-16px))] rounded-md border px-2 py-1 text-xs shadow-md"
          >
            {label}
          </span>,
          document.body,
        )
      ) : (
        <span id={tipId} hidden role="tooltip">
          {label}
        </span>
      )}
    </span>
  )
}
