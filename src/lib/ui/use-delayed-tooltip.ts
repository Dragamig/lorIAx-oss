"use client"

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react"

import { TOOLTIP_DELAY_MS } from "./tooltip-delay"

/** Ouverture différée, fermeture immédiate. Les gestionnaires se posent sur l'enveloppe du contrôle. */
export function useDelayedTooltip() {
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clear = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }, [])
  const show = useCallback(() => {
    clear()
    if (TOOLTIP_DELAY_MS <= 0) {
      setOpen(true)
      return
    }
    timer.current = setTimeout(() => {
      timer.current = null
      setOpen(true)
    }, TOOLTIP_DELAY_MS)
  }, [clear])
  const hide = useCallback(() => {
    clear()
    setOpen(false)
  }, [clear])

  useEffect(() => clear, [clear])

  const handlers = {
    onMouseEnter: show,
    onMouseLeave: hide,
    onFocus: show,
    onBlur: hide,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === "Escape") hide()
    },
  }
  return { open, handlers }
}
