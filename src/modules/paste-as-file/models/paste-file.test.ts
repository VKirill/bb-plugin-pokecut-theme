// node --experimental-strip-types --test src/modules/paste-as-file/models/paste-file.test.ts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import {
  DEFAULT_PASTE_PREFS,
  isPlainTextPasteShortcut,
  kindOfPaste,
  normalizePastePrefs,
  pasteFileNameFor,
  shouldConvertPaste,
  slugOfPaste,
} from "./paste-file.ts";
import { mountPasteInterceptor } from "../ui/paste-interceptor.ts";

test("converts at either threshold, never when off or blank", () => {
  assert.equal(shouldConvertPaste("x".repeat(1499), DEFAULT_PASTE_PREFS), false);
  assert.equal(shouldConvertPaste("x".repeat(1500), DEFAULT_PASTE_PREFS), true);
  assert.equal(shouldConvertPaste(Array(30).fill("a").join("\n"), DEFAULT_PASTE_PREFS), true);
  assert.equal(shouldConvertPaste("x".repeat(5000), { ...DEFAULT_PASTE_PREFS, enabled: false }), false);
  assert.equal(shouldConvertPaste("   \n\n  ", DEFAULT_PASTE_PREFS), false);
});

test("picks json, txt for logs, md otherwise", () => {
  assert.equal(kindOfPaste('{"a":1,"b":[2]}').extension, "json");
  assert.equal(kindOfPaste("{not json").extension, "md");
  const log = Array.from({ length: 8 }, (_, i) => `2026-10-03 10:0${i}:00 INFO step ${i}`).join("\n");
  assert.equal(kindOfPaste(log).extension, "txt");
  assert.equal(kindOfPaste("# Plan\n\nSome text").extension, "md");
});

test("slug from the first heading, transliterated", () => {
  assert.equal(slugOfPaste("intro\n# План запуска рекламы\nbody"), "plan-zapuska-reklamy");
  assert.equal(slugOfPaste("Release notes for v2!"), "release-notes-for-v2");
  assert.equal(slugOfPaste("!!!"), "");
  assert.equal(pasteFileNameFor("# План", new Date(2026, 9, 3, 9, 5, 7)), "pasted-plan-090507.md");
  assert.equal(pasteFileNameFor("!!!", new Date(2026, 9, 3, 9, 5, 7)), "pasted-text-090507.md");
});

test("normalizes untrusted paste prefs into bounds", () => {
  assert.deepEqual(normalizePastePrefs(null), DEFAULT_PASTE_PREFS);
  assert.deepEqual(normalizePastePrefs({ enabled: false, minChars: 10, minLines: 1e9 }), {
    enabled: false,
    minChars: 200,
    minLines: 5000,
  });
  assert.deepEqual(normalizePastePrefs({ minChars: "x", minLines: Number.NaN }), DEFAULT_PASTE_PREFS);
});

test("recognizes Cmd/Ctrl+Shift+V across English, Russian, and remapped layouts", () => {
  assert.equal(isPlainTextPasteShortcut({ metaKey: true, ctrlKey: false, shiftKey: true, code: "KeyV", key: "v" }), true);
  assert.equal(isPlainTextPasteShortcut({ metaKey: true, ctrlKey: false, shiftKey: true, code: "KeyV", key: "V" }), true);
  assert.equal(isPlainTextPasteShortcut({ metaKey: false, ctrlKey: true, shiftKey: true, code: "KeyV", key: "V" }), true);
  // Russian keyboard layout sends Cyrillic "М" / "м" with physical code KeyV.
  assert.equal(isPlainTextPasteShortcut({ metaKey: true, ctrlKey: false, shiftKey: true, code: "KeyV", key: "М" }), true);
  assert.equal(isPlainTextPasteShortcut({ metaKey: true, ctrlKey: false, shiftKey: true, code: "KeyV", key: "м" }), true);
  // Remapped layout (e.g., Dvorak) sends key "V" on a different physical key.
  assert.equal(isPlainTextPasteShortcut({ metaKey: true, ctrlKey: false, shiftKey: true, code: "Period", key: "V" }), true);
  // Normal Cmd+V or Shift+V without Cmd/Ctrl must not bypass.
  assert.equal(isPlainTextPasteShortcut({ metaKey: true, ctrlKey: false, shiftKey: false, code: "KeyV", key: "v" }), false);
  assert.equal(isPlainTextPasteShortcut({ metaKey: false, ctrlKey: false, shiftKey: true, code: "KeyV", key: "V" }), false);
});

class FakeElement {
  dispatched: unknown[] = [];
  inComposer: boolean;
  constructor(inComposer = true) {
    this.inComposer = inComposer;
  }
  closest(selector: string) {
    return this.inComposer && selector.includes("data-promptbox") ? this : null;
  }
  dispatchEvent(event: unknown) {
    this.dispatched.push(event);
    return true;
  }
}

class FakeDataTransfer {
  files: File[] = [];
  items = {
    add: (file: File) => {
      this.files.push(file);
    },
  };
}

class FakeClipboardEvent {
  type: string;
  clipboardData: unknown;
  bubbles: boolean;
  cancelable: boolean;
  constructor(type: string, init: { clipboardData?: unknown; bubbles?: boolean; cancelable?: boolean } = {}) {
    this.type = type;
    this.clipboardData = init.clipboardData;
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = Boolean(init.cancelable);
  }
}

function withFakeDom(run: (harness: {
  now: number;
  advance: (ms: number) => void;
  editor: FakeElement;
  emitKeyDown: (event: Record<string, unknown>) => void;
  emitKeyUp: (event: Record<string, unknown>) => void;
  emitBlur: () => void;
  emitPaste: (text: string, opts?: { target?: FakeElement; hasFile?: boolean }) => { prevented: boolean; stopped: boolean };
  listenerCounts: () => { window: number; document: number };
}) => void) {
  const winBus = new EventEmitter();
  const docBus = new EventEmitter();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    Element: globalThis.Element,
    DataTransfer: globalThis.DataTransfer,
    ClipboardEvent: globalThis.ClipboardEvent,
  };

  let clock = 10_000;
  const editor = new FakeElement(true);

  globalThis.Element = FakeElement as unknown as typeof Element;
  globalThis.DataTransfer = FakeDataTransfer as unknown as typeof DataTransfer;
  globalThis.ClipboardEvent = FakeClipboardEvent as unknown as typeof ClipboardEvent;
  globalThis.window = {
    addEventListener: (type: string, listener: (...args: unknown[]) => void) => winBus.on(type, listener),
    removeEventListener: (type: string, listener: (...args: unknown[]) => void) => winBus.off(type, listener),
  } as unknown as Window & typeof globalThis;
  globalThis.document = {
    hidden: false,
    addEventListener: (type: string, listener: (...args: unknown[]) => void) => docBus.on(type, listener),
    removeEventListener: (type: string, listener: (...args: unknown[]) => void) => docBus.off(type, listener),
  } as unknown as Document;

  try {
    run({
      get now() {
        return clock;
      },
      advance: (ms: number) => {
        clock += ms;
      },
      editor,
      emitKeyDown: (event) => {
        winBus.emit("keydown", event);
      },
      emitKeyUp: (event) => {
        winBus.emit("keyup", event);
      },
      emitBlur: () => {
        winBus.emit("blur", {});
      },
      emitPaste: (text, opts = {}) => {
        let prevented = false;
        let stopped = false;
        const target = opts.target ?? editor;
        winBus.emit("paste", {
          target,
          clipboardData: {
            items: opts.hasFile ? [{ kind: "file" }] : [{ kind: "string" }],
            getData: (mime: string) => (mime === "text/plain" ? text : ""),
          },
          preventDefault: () => {
            prevented = true;
          },
          stopImmediatePropagation: () => {
            stopped = true;
          },
        });
        return { prevented, stopped };
      },
      listenerCounts: () => ({
        window: winBus.eventNames().reduce((sum, name) => sum + winBus.listenerCount(name), 0),
        document: docBus.eventNames().reduce((sum, name) => sum + docBus.listenerCount(name), 0),
      }),
    });
  } finally {
    globalThis.window = previous.window;
    globalThis.document = previous.document;
    globalThis.Element = previous.Element;
    globalThis.DataTransfer = previous.DataTransfer;
    globalThis.ClipboardEvent = previous.ClipboardEvent;
  }
}

test("interceptor converts large normal paste into a file and bypasses Cmd+Shift+V (EN, RU, and native macOS menu)", () => {
  const bigText = "# Большой текст\n" + "строка\n".repeat(40);

  withFakeDom((h) => {
    const stop = mountPasteInterceptor(() => DEFAULT_PASTE_PREFS, () => h.now);

    // 1. Normal Cmd+V converts to a .md file.
    h.emitKeyDown({ metaKey: true, ctrlKey: false, shiftKey: false, code: "KeyV", key: "v" });
    const normal = h.emitPaste(bigText);
    assert.deepEqual(normal, { prevented: true, stopped: true });
    assert.equal(h.editor.dispatched.length, 1);
    const redispatched = h.editor.dispatched[0] as FakeClipboardEvent;
    const files = (redispatched.clipboardData as FakeDataTransfer).files;
    assert.equal(files.length, 1);
    assert.match(files[0].name, /^pasted-bolshoy-tekst-\d{6}\.md$/);

    // 2. Cmd+Shift+V on Russian layout (key === "М", code === "KeyV") pastes as plain text.
    h.emitKeyDown({ metaKey: true, ctrlKey: false, shiftKey: true, code: "KeyV", key: "М" });
    h.emitKeyUp({ metaKey: true, ctrlKey: false, shiftKey: false, code: "ShiftLeft", key: "Shift" });
    const ruBypass = h.emitPaste(bigText);
    assert.deepEqual(ruBypass, { prevented: false, stopped: false });
    assert.equal(h.editor.dispatched.length, 1);

    // 3. Immediate follow-up Cmd+V (still within 800ms) converts to file because the bypass was consumed.
    h.advance(100);
    h.emitKeyDown({ metaKey: true, ctrlKey: false, shiftKey: false, code: "KeyV", key: "v" });
    const afterBypass = h.emitPaste(bigText);
    assert.deepEqual(afterBypass, { prevented: true, stopped: true });
    assert.equal(h.editor.dispatched.length, 2);

    // 4. Native macOS / Electron Edit menu eats KeyV keydown: only Shift keydown fires before paste.
    h.emitKeyDown({ metaKey: true, ctrlKey: false, shiftKey: true, code: "ShiftLeft", key: "Shift" });
    const menuBypass = h.emitPaste(bigText);
    assert.deepEqual(menuBypass, { prevented: false, stopped: false });
    assert.equal(h.editor.dispatched.length, 2);

    // 5. Releasing Shift or blurring the window clears Shift state so next Cmd+V converts again.
    h.emitBlur();
    const afterBlur = h.emitPaste(bigText);
    assert.deepEqual(afterBlur, { prevented: true, stopped: true });
    assert.equal(h.editor.dispatched.length, 3);

    // 6. Existing file paste (screenshot) is left to BB.
    const filePaste = h.emitPaste(bigText, { hasFile: true });
    assert.deepEqual(filePaste, { prevented: false, stopped: false });
    assert.equal(h.editor.dispatched.length, 3);

    // 7. Cleanup removes all listeners.
    stop();
    assert.deepEqual(h.listenerCounts(), { window: 0, document: 0 });
  });
});
