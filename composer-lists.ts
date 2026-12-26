// Automatic bullet (- / *) and hierarchical numbered (1., 1.1., 2.1.) lists in
// BB's composer. Visual formatting uses BB's native composer richText
// decorations on the marker token only (keeping the trailing space as normal
// editable text so the text caret stays crisp and visible), while keydown
// handles auto-continuation on newline, outdent/exit on empty items, one-press
// Backspace removal of empty markers, and hierarchical Tab / Shift+Tab nesting.

export interface TextRange {
  from: number;
  to: number;
}

export type ListEnterAction =
  | { kind: "continue"; nextPrefix: string }
  | { kind: "replace"; replacement: string }
  | { kind: "exit" };

export interface ListIndentAction {
  /** Number of leading characters of the current line (indent + marker + space) to replace. */
  replaceLen: number;
  replacement: string;
}

const BULLET_LINE = /^([ \t]*)([-*])( )(.*)$/;
const ORDERED_LINE = /^([ \t]*)(\d+(?:\.\d+)*\.)( )(.*)$/;
const FENCE_OPEN = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;
const INDENT_STEP = "  ";

function parseNumberPath(numDot: string): number[] {
  return numDot
    .slice(0, -1)
    .split(".")
    .map((part) => Number.parseInt(part, 10));
}

function formatNumberPath(path: readonly number[]): string {
  return `${path.join(".")}.`;
}

function stepFence(
  line: string,
  state: { char: "`" | "~" | null; len: number },
): boolean {
  if (state.char !== null) {
    const close = FENCE_CLOSE.exec(line);
    if (close && close[1][0] === state.char && close[1].length >= state.len) {
      state.char = null;
      state.len = 0;
    }
    return true;
  }
  const open = FENCE_OPEN.exec(line);
  if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
    state.char = open[1][0] as "`" | "~";
    state.len = open[1].length;
    return true;
  }
  return false;
}

/** Plain-text ranges of leading bullet symbols (`-` / `*` before a space) outside code fences.
 *  Leaves the trailing space undecorated so the composer caret stays visible after the dot. */
export function findBulletMarkerRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  let offset = 0;
  const fence: { char: "`" | "~" | null; len: number } = { char: null, len: 0 };
  for (const line of text.split("\n")) {
    if (!stepFence(line, fence)) {
      const m = BULLET_LINE.exec(line);
      if (m) {
        const start = offset + m[1].length;
        ranges.push({ from: start, to: start + m[2].length });
      }
    }
    offset += line.length + 1;
  }
  return ranges;
}

/** Plain-text ranges of leading numbered markers (`1.`, `1.1.`, `2.1.`) outside code fences.
 *  Leaves the trailing space undecorated so the composer caret stays visible after the number. */
export function findOrderedMarkerRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  let offset = 0;
  const fence: { char: "`" | "~" | null; len: number } = { char: null, len: 0 };
  for (const line of text.split("\n")) {
    if (!stepFence(line, fence)) {
      const m = ORDERED_LINE.exec(line);
      if (m) {
        const start = offset + m[1].length;
        ranges.push({ from: start, to: start + m[2].length });
      }
    }
    offset += line.length + 1;
  }
  return ranges;
}

/** Decide what Tab (indent) or Shift+Tab (outdent) should replace at the start of a list line. */
export function listIndentAction(
  line: string,
  previousLines: readonly string[],
  direction: "indent" | "outdent",
): ListIndentAction | null {
  const ordered = ORDERED_LINE.exec(line);
  if (ordered) {
    const [, indent, numDot, space] = ordered;
    const replaceLen = indent.length + numDot.length + space.length;
    const currentPath = parseNumberPath(numDot);

    if (direction === "indent") {
      const targetDepth = currentPath.length + 1;
      const nextIndent = `${indent}${INDENT_STEP}`;
      let nextPath: number[] | null = null;

      for (let i = previousLines.length - 1; i >= 0; i -= 1) {
        const prev = ORDERED_LINE.exec(previousLines[i]);
        if (!prev) {
          if (previousLines[i].trim() === "") continue;
          break;
        }
        const prevPath = parseNumberPath(prev[2]);
        if (prevPath.length > targetDepth) continue;
        if (prevPath.length === targetDepth) {
          // Sibling already exists at the target nested level: increment its last segment.
          nextPath = [...prevPath.slice(0, -1), prevPath[prevPath.length - 1] + 1];
          break;
        }
        if (prevPath.length === currentPath.length) {
          // Direct parent at the previous level: start child `.1` (e.g. `1.` → `1.1.`, `2.` → `2.1.`).
          nextPath = [...prevPath, 1];
          break;
        }
        break;
      }

      if (!nextPath) nextPath = [...currentPath, 1];
      return { replaceLen, replacement: `${nextIndent}${formatNumberPath(nextPath)} ` };
    }

    // Outdent: pop one numbering level (e.g. `  1.2.` → `2.`, `    2.1.1.` → `  2.2.`).
    if (currentPath.length <= 1) {
      if (indent.length === 0) return null;
      const outIndent = indent.startsWith(INDENT_STEP) ? indent.slice(INDENT_STEP.length) : indent.slice(1);
      return { replaceLen, replacement: `${outIndent}${numDot} ` };
    }
    const parentPath = currentPath.slice(0, -1);
    const nextPath = [...parentPath.slice(0, -1), parentPath[parentPath.length - 1] + 1];
    const outIndent = indent.startsWith(INDENT_STEP)
      ? indent.slice(INDENT_STEP.length)
      : indent.length > 0
        ? indent.slice(1)
        : "";
    return { replaceLen, replacement: `${outIndent}${formatNumberPath(nextPath)} ` };
  }

  const bullet = BULLET_LINE.exec(line);
  if (bullet) {
    const [, indent, mark, space] = bullet;
    const replaceLen = indent.length + mark.length + space.length;
    if (direction === "indent") {
      return { replaceLen, replacement: `${indent}${INDENT_STEP}${mark} ` };
    }
    if (indent.length === 0) return null;
    const outIndent = indent.startsWith(INDENT_STEP) ? indent.slice(INDENT_STEP.length) : indent.slice(1);
    return { replaceLen, replacement: `${outIndent}${mark} ` };
  }

  return null;
}

/** Decide what a newline at the caret should do on a list line. */
export function listEnterAction(lineBefore: string, lineAfter: string): ListEnterAction | null {
  const ordered = ORDERED_LINE.exec(lineBefore);
  if (ordered) {
    const [, indent, numDot, , restBefore] = ordered;
    const path = parseNumberPath(numDot);
    if (restBefore.trim() === "" && lineAfter.trim() === "") {
      // Pressing newline on an empty nested item (e.g. `  1.2. `) steps back one level (`2. `).
      if (path.length > 1) {
        const out = listIndentAction(lineBefore, [], "outdent");
        if (out) return { kind: "replace", replacement: out.replacement };
      }
      return { kind: "exit" };
    }
    const nextPath = [...path.slice(0, -1), path[path.length - 1] + 1];
    return { kind: "continue", nextPrefix: `${indent}${formatNumberPath(nextPath)} ` };
  }
  const bullet = BULLET_LINE.exec(lineBefore);
  if (bullet) {
    const [, indent, mark, , restBefore] = bullet;
    if (restBefore.trim() === "" && lineAfter.trim() === "") {
      if (indent.length > 0) {
        const out = listIndentAction(lineBefore, [], "outdent");
        if (out) return { kind: "replace", replacement: out.replacement };
      }
      return { kind: "exit" };
    }
    return { kind: "continue", nextPrefix: `${indent}${mark} ` };
  }
  return null;
}

/** True when the caret sits directly after an empty list marker (`- `, `1. `, `1.1. `). */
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

interface TipTapNodeLike {
  content: { size: number };
  textBetween(
    from: number,
    to: number,
    blockSeparator?: string,
    leafText?: string | ((node: { type: { name: string } }) => string),
  ): string;
}

interface TipTapEditorLike {
  state: {
    doc: TipTapNodeLike;
    selection: {
      empty: boolean;
      $from: {
        pos: number;
        parentOffset: number;
        start(): number;
        parent: TipTapNodeLike;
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
  previousLines: string[];
  lineStartPos: number;
  caretPos: number;
} | null {
  const { selection, doc } = editor.state;
  if (!selection.empty) return null;
  const { $from } = selection;
  const leafText = (node: { type: { name: string } }) => (node.type.name === "hardBreak" ? "\n" : "\ufffc");
  const blockStart = $from.start();
  const beforeAll = $from.parent.textBetween(0, $from.parentOffset, "\n", leafText);
  const afterAll = $from.parent.textBetween($from.parentOffset, $from.parent.content.size, "\n", leafText);
  const lastNl = beforeAll.lastIndexOf("\n");
  const nextNl = afterAll.indexOf("\n");

  const previousLines: string[] = [];
  if (blockStart > 1) {
    const prior = doc.textBetween(0, blockStart - 1, "\n", leafText);
    if (prior.length > 0) previousLines.push(...prior.split("\n"));
  }
  if (lastNl >= 0) {
    previousLines.push(...beforeAll.slice(0, lastNl).split("\n"));
  }

  return {
    lineBefore: lastNl >= 0 ? beforeAll.slice(lastNl + 1) : beforeAll,
    lineAfter: nextNl >= 0 ? afterAll.slice(0, nextNl) : afterAll,
    previousLines,
    lineStartPos: blockStart + (lastNl >= 0 ? lastNl + 1 : 0),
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
      } else if (action.kind === "replace") {
        editor.view.dispatch(editor.state.tr.insertText(action.replacement, line.lineStartPos, line.caretPos));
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

    // Tab / Shift+Tab indents or outdents list items (with hierarchical 1.1. / 2.1. numbering).
    if (event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const fullLine = line.lineBefore + line.lineAfter;
      if (!isListLine(fullLine)) return;
      const action = listIndentAction(fullLine, line.previousLines, event.shiftKey ? "outdent" : "indent");
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!action) return;
      editor.view.dispatch(
        editor.state.tr.insertText(action.replacement, line.lineStartPos, line.lineStartPos + action.replaceLen),
      );
    }
  };

  document.addEventListener("keydown", onKeyDown, true);
  return () => document.removeEventListener("keydown", onKeyDown, true);
}
