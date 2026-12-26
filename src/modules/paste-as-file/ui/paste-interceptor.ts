// Capture-phase composer paste interceptor: large plain-text pastes are turned
// into a file attachment and re-dispatched through BB's own file paste path.
// Cmd/Ctrl+Shift+V always pastes as plain text (layout-independent via KeyV and
// Shift-state tracking so macOS native Edit-menu accelerators are also caught).
import {
  isPlainTextPasteShortcut,
  isShiftKeyEvent,
  kindOfPaste,
  pasteFileNameFor,
  shouldConvertPaste,
  type PastePrefs,
} from "../models/paste-file.ts";

const COMPOSER_EDITOR = '[data-promptbox] [contenteditable="true"]';
const BYPASS_WINDOW_MS = 800;

export function mountPasteInterceptor(
  getPrefs: () => PastePrefs,
  now: () => number = () => Date.now(),
): () => void {
  let bypassUntil = 0;
  let shiftHeld = false;
  let redispatching = false;

  const onKeyDown = (event: KeyboardEvent) => {
    if (isShiftKeyEvent(event)) {
      shiftHeld = true;
    } else {
      shiftHeld = Boolean(event.shiftKey);
    }
    if (isPlainTextPasteShortcut(event)) {
      bypassUntil = now() + BYPASS_WINDOW_MS;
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
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", resetShift);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("paste", onPaste, true);
  };
}
