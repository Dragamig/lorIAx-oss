/**
 * Délai d'apparition de toute info-bulle de l'application (survol ou focus).
 * Source unique : hook `useDelayedTooltip` (Hint, ActionButton, Tip, ...) et
 * bulles base-ui. Les bulles en pur CSS (`group-hover`) utilisent la classe
 * Tailwind équivalente `delay-[3000ms]`. La fermeture reste immédiate.
 */
export const TOOLTIP_DELAY_MS = 3000
