// Capture-phase composer paste interceptor:
// 1. Normal large plain-text pastes are turned into a named .md/.json/.txt file
//    attachment and re-dispatched through BB's file paste path.
// 2. Cmd/Ctrl+Shift+V always inserts plain text directly into TipTap (blocking
//    both this plugin AND BB's own built-in "Pasted text.txt" converter, and
//    falling back to clipboard read when macOS Electron/Safari/RU layout fires
//    no native paste event).
import {
  isPlainTextPasteShortcut,
  isShiftKeyEvent,
  kindOfPaste,
  pasteFileNameFor,
  plainTextToTipTapNodes,
  shouldConvertPaste,
  type PastePrefs,
  type TipTapInlineNode,
} from "../models/paste-file.ts";

const COMPOSER_EDITOR = '[data-promptbox] [contenteditable="true"], [data-app-composer] [contenteditable="true"]';
const BYPASS_WINDOW_MS = 800;
const FALLBACK_DELAY_MS = 40;

interface TipTapEditorLike {
  isDestroyed?: boolean;
  state?: {
    selection: { from: number; to: number };
    tr: { insertText(text: string, from?: number, to?: number): unknown };
  };
  view?: { dispatch(tr: unknown): void };
  chain?: () => {
    focus: () => {
      insertContent: (content: TipTapInlineNode[] | string) => { run: () => boolean };
    };
  };
}

function findComposerTarget(node: EventTarget | null): Element | null {
  if (node instanceof Element) {
    const match = node.closest(COMPOSER_EDITOR);
    if (match) return match;
  }
  const active = document.activeElement;
  return active instanceof Element ? active.closest(COMPOSER_EDITOR) : null;
}

function findTipTapEditor(target: Element): TipTapEditorLike | null {
  const direct = (target as Element & { editor?: TipTapEditorLike }).editor;
  if (direct && !direct.isDestroyed) return direct;
  const closestPm = target.closest?.(".ProseMirror") as (Element & { editor?: TipTapEditorLike }) | null;
  if (closestPm?.editor && !closestPm.editor.isDestroyed) return closestPm.editor;
  const nestedPm = target.querySelector?.(".ProseMirror") as (Element & { editor?: TipTapEditorLike }) | null;
  if (nestedPm?.editor && !nestedPm.editor.isDestroyed) return nestedPm.editor;
  return null;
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

  /** Inserts plain text directly into TipTap without dispatching a paste event,
   *  so BB's own built-in "Pasted text.txt" converter cannot intercept it. */
  const insertPlainTextDirect = (target: Element, text: string): boolean => {
    if (!text) return false;
    if (typeof HTMLElement !== "undefined" && target instanceof HTMLElement && document.activeElement !== target) {
      target.focus();
    }

    const editor = findTipTapEditor(target);
    if (editor) {
      const nodes = plainTextToTipTapNodes(text);
      if (nodes.length > 0 && typeof editor.chain === "function") {
        try {
          if (editor.chain().focus().insertContent(nodes).run()) return true;
        } catch {}
      }
      if (editor.state && editor.view) {
        try {
          const { from, to } = editor.state.selection;
          editor.view.dispatch(editor.state.tr.insertText(text, from, to));
          return true;
        } catch {}
      }
    }

    try {
      return Boolean(document.execCommand?.("insertText", false, text));
    } catch {
      return false;
    }
  };

  const runFallbackPaste = async (target: Element, token: number) => {
    if (pasteHandledToken === token || !target.isConnected) return;

    // 1. Try native execCommand("paste") first: if Electron fires a paste event,
    //    our capture-phase onPaste intercepts it while bypassUntil is active and
    //    inserts it directly as plain text without triggering "Pasted text.txt".
    bypassUntil = now() + BYPASS_WINDOW_MS;
    if (typeof HTMLElement !== "undefined" && target instanceof HTMLElement && document.activeElement !== target) {
      target.focus();
    }
    try {
      document.execCommand?.("paste");
    } catch {}
    if (pasteHandledToken === token) return;

    // 2. Fall back to Async Clipboard API and insert directly into TipTap.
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
    insertPlainTextDirect(target, text);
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

    const plainTextBypass = shiftHeld || now() < bypassUntil;
    if (plainTextBypass) {
      pasteHandledToken = shortcutToken;
      clearFallbackTimer();
      bypassUntil = 0;
      // Files (screenshots, copied files) keep BB's own handling.
      if (Array.from(event.clipboardData.items).some((item) => item.kind === "file")) return;
      const text = event.clipboardData.getData("text/plain");
      if (!text) return;
      // Stop the paste event before BB's composer handlePaste sees it and turns
      // large text into a "Pasted text.txt" attachment.
      if (insertPlainTextDirect(target, text)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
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
