// Automatic bullet (- / *) and numbered (1. 2. 3.) lists in BB's composer.
// Visual formatting uses BB's native composer richText decorations (so the draft
// remains standard Markdown for the agent and rendered chat bubbles), while
// keydown handles auto-continuation on newline, clean exit on empty items,
// one-press Backspace removal of empty markers, and Tab/Shift+Tab indentation.

export interface TextRange {
  from: number;
  to: number;
}

export type ListEnterAction =
  | { kind: "continue"; nextPrefix: string }
  | { kind: "exit" };

const BULLET_LINE = /^([ \t]*)([-*])( )(.*)$/;
const ORDERED_LINE = /^([ \t]*)(\d+\.)( )(.*)$/;
const FENCE_LINE = /^[ \t]*```/;

/** Plain-text ranges of leading bullet markers (`- ` / `* `) outside code fences. */
export function findBulletMarkerRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  let offset = 0;
  let inFence = false;
  for (const line of text.split("\n")) {
    if (FENCE_LINE.test(line)) {
      inFence = !inFence;
    } else if (!inFence) {
      const m = BULLET_LINE.exec(line);
      if (m) {
        const start = offset + m[1].length;
        ranges.push({ from: start, to: start + m[2].length + m[3].length });
      }
    }
    offset += line.length + 1;
  }
  return ranges;
}

/** Plain-text ranges of leading numbered markers (`1. `, `2. `, …) outside code fences. */
export function findOrderedMarkerRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  let offset = 0;
  let inFence = false;
  for (const line of text.split("\n")) {
    if (FENCE_LINE.test(line)) {
      inFence = !inFence;
    } else if (!inFence) {
      const m = ORDERED_LINE.exec(line);
      if (m) {
        const start = offset + m[1].length;
        ranges.push({ from: start, to: start + m[2].length + m[3].length });
      }
    }
    offset += line.length + 1;
  }
  return ranges;
}

/** Decide what a newline at the caret should do on a list line. */
export function listEnterAction(lineBefore: string, lineAfter: string): ListEnterAction | null {
  const ordered = ORDERED_LINE.exec(lineBefore);
  if (ordered) {
    const [, indent, numDot, , restBefore] = ordered;
    if (restBefore.trim() === "" && lineAfter.trim() === "") return { kind: "exit" };
    const nextNum = Number.parseInt(numDot, 10) + 1;
    return { kind: "continue", nextPrefix: `${indent}${nextNum}. ` };
  }
  const bullet = BULLET_LINE.exec(lineBefore);
  if (bullet) {
    const [, indent, mark, , restBefore] = bullet;
    if (restBefore.trim() === "" && lineAfter.trim() === "") return { kind: "exit" };
    return { kind: "continue", nextPrefix: `${indent}${mark} ` };
  }
  return null;
}

/** True when the caret sits directly after an empty list marker (`- ` or `1. `). */
export function isEmptyListMarker(lineBefore: string, lineAfter: string): boolean {
  if (lineAfter !== "") return false;
  const ordered = ORDERED_LINE.exec(lineBefore);
  if (ordered) return ordered[4] === "";
  const bullet = BULLET_LINE.exec(lineBefore);
  if (bullet) return bullet[4] === "";
  return false;
}

/** True when a line begins with any bullet or numbered list marker. */
export function isListLine(line: string): boolean {
  return BULLET_LINE.test(line) || ORDERED_LINE.test(line);
}

interface TipTapEditorLike {
  state: {
    selection: {
      empty: boolean;
      $from: {
        pos: number;
        parentOffset: number;
        start(): number;
        parent: {
          content: { size: number };
          textBetween(
            from: number,
            to: number,
            blockSeparator?: string,
            leafText?: string | ((node: { type: { name: string } }) => string),
          ): string;
        };
      };
    };
    tr: {
      delete(from: number, to: number): unknown;
      insertText(text: string, from?: number, to?: number): unknown;
    };
  };
  view: { dispatch(tr: unknown): void };
  chain(): {
    splitBlock(): { insertContent(content: string): { run(): boolean } };
  };
}

function readCurrentLine(editor: TipTapEditorLike): {
  lineBefore: string;
  lineAfter: string;
  lineStartPos: number;
  caretPos: number;
} | null {
  const { selection } = editor.state;
  if (!selection.empty) return null;
  const { $from } = selection;
  const leafText = (node: { type: { name: string } }) => (node.type.name === "hardBreak" ? "\n" : "\ufffc");
  const beforeAll = $from.parent.textBetween(0, $from.parentOffset, "\n", leafText);
  const afterAll = $from.parent.textBetween($from.parentOffset, $from.parent.content.size, "\n", leafText);
  const lastNl = beforeAll.lastIndexOf("\n");
  const nextNl = afterAll.indexOf("\n");
  return {
    lineBefore: lastNl >= 0 ? beforeAll.slice(lastNl + 1) : beforeAll,
    lineAfter: nextNl >= 0 ? afterAll.slice(0, nextNl) : afterAll,
    lineStartPos: $from.start() + (lastNl >= 0 ? lastNl + 1 : 0),
    caretPos: $from.pos,
  };
}

/** Mounts automatic list editing in BB's composer; returns a cleanup disposer. */
export function mountComposerLists(): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.defaultPrevented) return;
    const target = event.target as Element | null;
    const pm = target?.closest?.('[data-app-composer] .ProseMirror[contenteditable="true"]') as
      | (HTMLElement & { editor?: TipTapEditorLike })
      | null;
    const editor = pm?.editor;
    if (!pm || !editor) return;
    if (document.querySelector("[data-promptbox-typeahead-menu]")) return;

    const line = readCurrentLine(editor);
    if (!line) return;

    // Newline: Shift+Enter always inserts a newline; plain Enter does so when
    // the composer is not in Enter-to-send mode (e.g. mobile or Mod+Enter send).
    const isNewlineEnter =
      event.key === "Enter" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      (event.shiftKey || pm.getAttribute("enterkeyhint") !== "send");

    if (isNewlineEnter) {
      const action = listEnterAction(line.lineBefore, line.lineAfter);
      if (!action) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (action.kind === "exit") {
        editor.view.dispatch(editor.state.tr.delete(line.lineStartPos, line.caretPos));
      } else {
        editor.chain().splitBlock().insertContent(action.nextPrefix).run();
      }
      return;
    }

    // Backspace right after an empty list marker removes the whole marker in one press.
    if (
      event.key === "Backspace" &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      isEmptyListMarker(line.lineBefore, line.lineAfter)
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      editor.view.dispatch(editor.state.tr.delete(line.lineStartPos, line.caretPos));
      return;
    }

    // Tab / Shift+Tab indents or outdents list items by two spaces.
    if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey && isListLine(line.lineBefore + line.lineAfter)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.shiftKey) {
        editor.view.dispatch(editor.state.tr.insertText("  ", line.lineStartPos));
      } else if (line.lineBefore.startsWith("  ")) {
        editor.view.dispatch(editor.state.tr.delete(line.lineStartPos, line.lineStartPos + 2));
      } else if (line.lineBefore.startsWith("\t") || line.lineBefore.startsWith(" ")) {
        editor.view.dispatch(editor.state.tr.delete(line.lineStartPos, line.lineStartPos + 1));
      }
    }
  };

  document.addEventListener("keydown", onKeyDown, true);
  return () => document.removeEventListener("keydown", onKeyDown, true);
}
