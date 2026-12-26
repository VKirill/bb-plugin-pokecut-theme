// Capture-phase composer paste interceptor: large plain-text pastes are turned
// into a file attachment and re-dispatched through BB's own file paste path.
// Cmd/Ctrl+Shift+V always pastes as plain text:
// - If the browser fires a native paste event (Chrome/Firefox/Windows), we let
//   it pass untouched (layout-independent via KeyV + Shift-state tracking).
// - If the platform does not bind Cmd+Shift+V to paste (macOS Electron bb.app,
//   Safari, or macOS Chrome on Russian layout), we fall back to execCommand or
//   navigator.clipboard.readText() and insert plain text into the composer.
import {
  isPlainTextPasteShortcut,
  isShiftKeyEvent,
  kindOfPaste,
  pasteFileNameFor,
  shouldConvertPaste,
  type PastePrefs,
} from "../models/paste-file.ts";

const COMPOSER_EDITOR = '[data-promptbox] [contenteditable="true"], [data-app-composer] [contenteditable="true"]';
const BYPASS_WINDOW_MS = 800;
const FALLBACK_DELAY_MS = 40;

interface TipTapEditorLike {
  state: {
    selection: { from: number; to: number };
    tr: { insertText(text: string, from?: number, to?: number): unknown };
  };
  view: { dispatch(tr: unknown): void };
}

function findComposerTarget(node: EventTarget | null): Element | null {
  if (node instanceof Element) {
    const match = node.closest(COMPOSER_EDITOR);
    if (match) return match;
  }
  const active = document.activeElement;
  return active instanceof Element ? active.closest(COMPOSER_EDITOR) : null;
}

export function mountPasteInterceptor(
  getPrefs: () => PastePrefs,
  now: () => number = () => Date.now(),
  fallbackDelayMs: number = FALLBACK_DELAY_MS,
): () => void {
  let bypassUntil = 0;
  let shiftHeld = false;
  let redispatching = false;
  let shortcutToken = 0;
  let pasteHandledToken = 0;
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

  const clearFallbackTimer = () => {
    if (fallbackTimer !== undefined) {
      clearTimeout(fallbackTimer);
      fallbackTimer = undefined;
    }
  };

  const insertPlainText = (target: Element, text: string) => {
    if (typeof HTMLElement !== "undefined" && target instanceof HTMLElement && document.activeElement !== target) {
      target.focus();
    }
    const transfer = new DataTransfer();
    if (typeof transfer.setData === "function") {
      transfer.setData("text/plain", text);
      const synthetic = new ClipboardEvent("paste", {
        clipboardData: transfer,
        bubbles: true,
        cancelable: true,
      });
      redispatching = true;
      try {
        target.dispatchEvent(synthetic);
      } finally {
        redispatching = false;
      }
      if (synthetic.defaultPrevented) return;
    }

    const editor = (target as Element & { editor?: TipTapEditorLike }).editor;
    if (editor?.state && editor.view) {
      const { from, to } = editor.state.selection;
      editor.view.dispatch(editor.state.tr.insertText(text, from, to));
      return;
    }

    try {
      document.execCommand?.("insertText", false, text);
    } catch {}
  };

  const runFallbackPaste = async (target: Element, token: number) => {
    if (pasteHandledToken === token || !target.isConnected) return;

    // 1. Try native execCommand("paste") first (works silently in Electron when enabled).
    bypassUntil = now() + BYPASS_WINDOW_MS;
    if (typeof HTMLElement !== "undefined" && target instanceof HTMLElement && document.activeElement !== target) {
      target.focus();
    }
    try {
      document.execCommand?.("paste");
    } catch {}
    if (pasteHandledToken === token) return;

    // 2. Fall back to Async Clipboard API and insert plain text into the composer.
    const readText = globalThis.navigator?.clipboard?.readText;
    if (typeof readText !== "function") return;
    let text = "";
    try {
      text = await globalThis.navigator.clipboard.readText();
    } catch {
      return;
    }
    if (!text || pasteHandledToken === token || !target.isConnected) return;
    bypassUntil = 0;
    insertPlainText(target, text);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (isShiftKeyEvent(event)) {
      shiftHeld = true;
    } else {
      shiftHeld = Boolean(event.shiftKey);
    }
    if (isPlainTextPasteShortcut(event)) {
      bypassUntil = now() + BYPASS_WINDOW_MS;
      if (event.repeat) return;
      const target = findComposerTarget(event.target);
      if (!target) return;
      const token = ++shortcutToken;
      clearFallbackTimer();
      fallbackTimer = setTimeout(() => {
        fallbackTimer = undefined;
        void runFallbackPaste(target, token);
      }, fallbackDelayMs);
    }
  };

  const onKeyUp = (event: KeyboardEvent) => {
    if (isShiftKeyEvent(event) || !event.shiftKey) {
      shiftHeld = false;
    }
  };

  const resetShift = () => {
    shiftHeld = false;
  };

  const onVisibilityChange = () => {
    if (document.hidden) shiftHeld = false;
  };

  const onPaste = (event: ClipboardEvent) => {
    if (redispatching) return;
    const target = event.target instanceof Element ? event.target.closest(COMPOSER_EDITOR) : null;
    if (!target || !event.clipboardData) return;

    if (shiftHeld || now() < bypassUntil) {
      pasteHandledToken = shortcutToken;
      clearFallbackTimer();
      bypassUntil = 0;
      return;
    }

    // Files (screenshots, copied files) keep BB's own handling.
    if (Array.from(event.clipboardData.items).some((item) => item.kind === "file")) return;
    const text = event.clipboardData.getData("text/plain");
    if (!shouldConvertPaste(text, getPrefs())) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    const { mime } = kindOfPaste(text);
    const file = new File([text], pasteFileNameFor(text), { type: mime });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    redispatching = true;
    try {
      target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    } finally {
      redispatching = false;
    }
  };

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", resetShift);
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("paste", onPaste, true);

  return () => {
    clearFallbackTimer();
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", resetShift);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("paste", onPaste, true);
  };
}
