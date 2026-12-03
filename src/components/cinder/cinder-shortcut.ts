export const CINDER_INPUT_ATTR = "data-cinder-input";

/** Ctrl+Maj+L (Cmd+Maj+L sur macOS), sans Alt, hors répétition. */
export function isCinderShortcut(e: KeyboardEvent, isMac: boolean): boolean {
  if (e.repeat || e.altKey || !e.shiftKey) return false;
  if (typeof e.key !== "string" || e.key.toLowerCase() !== "l") return false;
  return isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || "");
}

/** Vrai si le focus est dans un champ de saisie autre que la saisie de Cinder. */
export function isTypingElsewhere(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.closest(`[${CINDER_INPUT_ATTR}]`)) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return el.isContentEditable || el.closest('[contenteditable]:not([contenteditable="false"])') !== null;
}
