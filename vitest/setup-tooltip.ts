import { vi } from "vitest"

// Les tests existants supposent une info-bulle immédiate : délai nul par défaut.
// Les tests du délai réel (use-delayed-tooltip.test.tsx) appellent vi.unmock.
vi.mock("@/lib/ui/tooltip-delay", () => ({ TOOLTIP_DELAY_MS: 0 }))
