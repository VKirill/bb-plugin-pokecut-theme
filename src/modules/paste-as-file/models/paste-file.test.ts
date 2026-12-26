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
  plainTextToTipTapNodes,
  shouldConvertPaste,
  slugOfPaste,
  type TipTapInlineNode,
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

test("converts plain text into inline text or per-line TipTap paragraph nodes", () => {
  assert.deepEqual(plainTextToTipTapNodes(""), []);
  assert.deepEqual(plainTextToTipTapNodes("hello <tag>"), [{ type: "text", text: "hello <tag>" }]);
  assert.deepEqual(plainTextToTipTapNodes("a\r\n\r\nb"), [
    { type: "paragraph", content: [{ type: "text", text: "a" }] },
    { type: "paragraph" },
    { type: "paragraph", content: [{ type: "text", text: "b" }] },
  ]);
});

class FakeElement {
  dispatched: unknown[] = [];
  insertedNodes: Array<TipTapInlineNode[] | string> = [];
  inComposer: boolean;
  isConnected = true;
  editor?: {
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
  };
  constructor(inComposer = true) {
    this.inComposer = inComposer;
    this.editor = {
      chain: () => ({
        focus: () => ({
          insertContent: (content) => ({
            run: () => {
              this.insertedNodes.push(content);
              return true;
            },
          }),
        }),
      }),
    };
  }
  closest(selector: string) {
    if (selector === ".ProseMirror") return this.inComposer ? this : null;
    return this.inComposer && (selector.includes("data-promptbox") || selector.includes("data-app-composer")) ? this : null;
  }
  querySelector() {
    return null;
  }
  focus() {}
  dispatchEvent(event: unknown) {
    this.dispatched.push(event);
    return true;
  }
}

class FakeDataTransfer {
  files: File[] = [];
  data = new Map<string, string>();
  items = {
    add: (file: File) => {
      this.files.push(file);
    },
  };
  setData(mime: string, value: string) {
    this.data.set(mime, value);
  }
  getData(mime: string) {
    return this.data.get(mime) ?? "";
  }
}

class FakeClipboardEvent {
  type: string;
  clipboardData: unknown;
  bubbles: boolean;
  cancelable: boolean;
  defaultPrevented = false;
  constructor(type: string, init: { clipboardData?: unknown; bubbles?: boolean; cancelable?: boolean } = {}) {
    this.type = type;
    this.clipboardData = init.clipboardData;
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = Boolean(init.cancelable);
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
}

function withFakeDom<T>(
  run: (harness: {
    now: number;
    advance: (ms: number) => void;
    editor: FakeElement;
    setClipboardText: (text: string) => void;
    setExecCommand: (fn: (cmd: string, ui?: boolean, val?: string) => boolean) => void;
    emitKeyDown: (event: Record<string, unknown>) => void;
    emitKeyUp: (event: Record<string, unknown>) => void;
    emitBlur: () => void;
    emitPaste: (text: string, opts?: { target?: FakeElement; hasFile?: boolean }) => { prevented: boolean; stopped: boolean };
    listenerCounts: () => { window: number; document: number };
  }) => T,
): T {
  const winBus = new EventEmitter();
  const docBus = new EventEmitter();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    Element: globalThis.Element,
    DataTransfer: globalThis.DataTransfer,
    ClipboardEvent: globalThis.ClipboardEvent,
    navigatorDescriptor: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
  };

  let clock = 10_000;
  let clipboardText = "";
  let execCommandImpl: (cmd: string, ui?: boolean, val?: string) => boolean = () => false;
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
    activeElement: editor,
    execCommand: (cmd: string, ui?: boolean, val?: string) => execCommandImpl(cmd, ui, val),
    addEventListener: (type: string, listener: (...args: unknown[]) => void) => docBus.on(type, listener),
    removeEventListener: (type: string, listener: (...args: unknown[]) => void) => docBus.off(type, listener),
  } as unknown as Document;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        readText: async () => clipboardText,
      },
    },
  });

  const restore = () => {
    globalThis.window = previous.window;
    globalThis.document = previous.document;
    globalThis.Element = previous.Element;
    globalThis.DataTransfer = previous.DataTransfer;
    globalThis.ClipboardEvent = previous.ClipboardEvent;
    if (previous.navigatorDescriptor) {
      Object.defineProperty(globalThis, "navigator", previous.navigatorDescriptor);
    }
  };

  const result = run({
    get now() {
      return clock;
    },
    advance: (ms: number) => {
      clock += ms;
    },
    editor,
    setClipboardText: (text: string) => {
      clipboardText = text;
    },
    setExecCommand: (fn) => {
      execCommandImpl = fn;
    },
    emitKeyDown: (event) => {
      winBus.emit("keydown", { target: editor, ...event });
    },
    emitKeyUp: (event) => {
      winBus.emit("keyup", { target: editor, ...event });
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

  if (result && typeof (result as unknown as Promise<unknown>).finally === "function") {
    return (result as unknown as Promise<unknown>).finally(restore) as T;
  }
  restore();
  return result;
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

    // 2. Cmd+Shift+V on Russian layout (key === "М", code === "KeyV") intercepts
    //    before BB's "Pasted text.txt" handler and inserts directly into TipTap.
    h.emitKeyDown({ metaKey: true, ctrlKey: false, shiftKey: true, code: "KeyV", key: "М" });
    h.emitKeyUp({ metaKey: true, ctrlKey: false, shiftKey: false, code: "ShiftLeft", key: "Shift" });
    const ruBypass = h.emitPaste(bigText);
    assert.deepEqual(ruBypass, { prevented: true, stopped: true });
    assert.equal(h.editor.dispatched.length, 1);
    assert.equal(h.editor.insertedNodes.length, 1);
    assert.deepEqual(h.editor.insertedNodes[0], plainTextToTipTapNodes(bigText));

    // 3. Immediate follow-up Cmd+V (still within 800ms) converts to file because the bypass was consumed.
    h.advance(100);
    h.emitKeyDown({ metaKey: true, ctrlKey: false, shiftKey: false, code: "KeyV", key: "v" });
    const afterBypass = h.emitPaste(bigText);
    assert.deepEqual(afterBypass, { prevented: true, stopped: true });
    assert.equal(h.editor.dispatched.length, 2);

    // 4. Native macOS / Electron Edit menu eats KeyV keydown: only Shift keydown fires before paste.
    h.emitKeyDown({ metaKey: true, ctrlKey: false, shiftKey: true, code: "ShiftLeft", key: "Shift" });
    const menuBypass = h.emitPaste(bigText);
    assert.deepEqual(menuBypass, { prevented: true, stopped: true });
    assert.equal(h.editor.dispatched.length, 2);
    assert.equal(h.editor.insertedNodes.length, 2);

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

test("Cmd+Shift+V falls back to clipboard.readText and inserts directly into TipTap (never triggering BB Pasted text.txt)", async () => {
  const bigText = "# Большой текст\n" + "строка\n".repeat(40);

  await withFakeDom(async (h) => {
    h.setClipboardText(bigText);
    const stop = mountPasteInterceptor(() => DEFAULT_PASTE_PREFS, () => h.now, 5);

    // Press Cmd+Shift+V on Russian layout; no native paste event fires.
    h.emitKeyDown({ metaKey: true, ctrlKey: false, shiftKey: true, code: "KeyV", key: "М" });
    await new Promise((resolve) => setTimeout(resolve, 25));

    // Must NOT dispatch a ClipboardEvent("paste") that BB's composer would convert to "Pasted text.txt".
    assert.equal(h.editor.dispatched.length, 0);
    assert.equal(h.editor.insertedNodes.length, 1);
    assert.deepEqual(h.editor.insertedNodes[0], plainTextToTipTapNodes(bigText));

    stop();
  });
});

test("Cmd+Shift+V fallback falls back to TipTap tr.insertText when chain() is unavailable", async () => {
  const bigText = "plain\n".repeat(40);
  const inserted: Array<{ text: string; from?: number; to?: number }> = [];

  await withFakeDom(async (h) => {
    h.setClipboardText(bigText);
    h.editor.editor = {
      state: {
        selection: { from: 3, to: 5 },
        tr: {
          insertText: (text, from, to) => ({ text, from, to }),
        },
      },
      view: {
        dispatch: (tr) => {
          inserted.push(tr as { text: string; from?: number; to?: number });
        },
      },
    };
    const stop = mountPasteInterceptor(() => DEFAULT_PASTE_PREFS, () => h.now, 5);

    h.emitKeyDown({ metaKey: true, ctrlKey: false, shiftKey: true, code: "KeyV", key: "v" });
    await new Promise((resolve) => setTimeout(resolve, 25));

    assert.deepEqual(inserted, [{ text: bigText, from: 3, to: 5 }]);
    stop();
  });
});

test("Cmd+Shift+V fallback is skipped when a native paste event already fired (no double paste)", async () => {
  const bigText = "line\n".repeat(40);
  let execCalls = 0;

  await withFakeDom(async (h) => {
    h.setClipboardText(bigText);
    h.setExecCommand(() => {
      execCalls += 1;
      return false;
    });
    const stop = mountPasteInterceptor(() => DEFAULT_PASTE_PREFS, () => h.now, 10);

    h.emitKeyDown({ metaKey: true, ctrlKey: false, shiftKey: true, code: "KeyV", key: "v" });
    const nativePaste = h.emitPaste(bigText);
    assert.deepEqual(nativePaste, { prevented: true, stopped: true });
    assert.equal(h.editor.insertedNodes.length, 1);

    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(execCalls, 0);
    assert.equal(h.editor.insertedNodes.length, 1);
    stop();
  });
});
