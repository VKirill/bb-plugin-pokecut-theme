// Public surface for the paste-as-file module.
export {
  clampPasteChars,
  clampPasteLines,
  DEFAULT_PASTE_PREFS,
  isPlainTextPasteShortcut,
  isShiftKeyEvent,
  kindOfPaste,
  lineCount,
  normalizePastePrefs,
  PASTE_LIMITS,
  pasteFileNameFor,
  plainTextToTipTapNodes,
  shouldConvertPaste,
  slugOfPaste,
  type KeyEventLike,
  type PasteKind,
  type PastePrefs,
  type TipTapInlineNode,
} from "./models/paste-file.ts";
export { mountPasteInterceptor } from "./ui/paste-interceptor.ts";
