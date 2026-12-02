// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { isCinderShortcut, isTypingElsewhere } from "../cinder-shortcut";

const ev = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

describe("isCinderShortcut", () => {
  it("Ctrl+Maj+L oui, L majuscule ou minuscule", () => {
    expect(isCinderShortcut(ev({ key: "L", ctrlKey: true, shiftKey: true }), false)).toBe(true);
    expect(isCinderShortcut(ev({ key: "l", ctrlKey: true, shiftKey: true }), false)).toBe(true);
  });
  it("Ctrl+L non, Ctrl+Maj+K non, Alt non, repetition non", () => {
    expect(isCinderShortcut(ev({ key: "l", ctrlKey: true }), false)).toBe(false);
    expect(isCinderShortcut(ev({ key: "K", ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isCinderShortcut(ev({ key: "L", ctrlKey: true, shiftKey: true, altKey: true }), false)).toBe(false);
    expect(isCinderShortcut(ev({ key: "L", ctrlKey: true, shiftKey: true, repeat: true }), false)).toBe(false);
  });
  it("macOS : Cmd+Maj+L oui, Ctrl+Maj+L non ; hors macOS Cmd non", () => {
    expect(isCinderShortcut(ev({ key: "L", metaKey: true, shiftKey: true }), true)).toBe(true);
    expect(isCinderShortcut(ev({ key: "L", ctrlKey: true, shiftKey: true }), true)).toBe(false);
    expect(isCinderShortcut(ev({ key: "L", metaKey: true, shiftKey: true }), false)).toBe(false);
  });
});

describe("isTypingElsewhere", () => {
  it("champ de l'editeur ou input : oui ; saisie de Cinder : non ; body : non", () => {
    document.body.innerHTML = `<input id="i"><div contenteditable="true"><p id="p">x</p></div><textarea data-cinder-input id="c"></textarea><textarea id="t"></textarea>`;
    expect(isTypingElsewhere(document.getElementById("i"))).toBe(true);
    expect(isTypingElsewhere(document.getElementById("p"))).toBe(true);
    expect(isTypingElsewhere(document.getElementById("t"))).toBe(true);
    expect(isTypingElsewhere(document.getElementById("c"))).toBe(false);
    expect(isTypingElsewhere(document.body)).toBe(false);
    expect(isTypingElsewhere(null)).toBe(false);
  });
});
