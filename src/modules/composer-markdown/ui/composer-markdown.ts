// Browser UI layer for full Markdown in BB's composer:
// 1. Exports `COMPOSER_MARKDOWN_EFFECTS` for BB's native `app.composer.customize({ richText })`.
// 2. Mounts keyboard ergonomics (Mod+B/I/E/Shift+X/K on selections, plus
//    newline auto-continuation and one-press Backspace for blockquotes & task lists).
import {
  computeInlineWrapToggle,
  computeLinkWrap,
  getMarkdownEffectRanges,
  isEmptyMarkdownBlockMarker,
  markdownEnterAction,
  type MarkdownEffectKey,
  type TextRange,
  type WrapToggleResult,
} from "../models/markdown-ranges.ts";

export interface ComposerRichTextEffect {
  id: string;
  className: string;
  match: (text: string) => readonly TextRange[];
}

const EFFECT_SPECS: readonly { key: MarkdownEffectKey; id: string; className: string }[] = [
  { key: "fence", id: "pk-md-fence", className: "pk-md-fence" },
  { key: "fenceOpen", id: "pk-md-fence-open", className: "pk-md-fence-open" },
  { key: "fenceClose", id: "pk-md-fence-close", className: "pk-md-fence-close" },
  { key: "codeInfo", id: "pk-md-code-info", className: "pk-md-code-info" },
  { key: "codeBlock", id: "pk-md-code-block", className: "pk-md-code-block" },
  { key: "hr", id: "pk-md-hr", className: "pk-md-hr" },
  { key: "headingMark", id: "pk-md-heading-mark", className: "pk-md-heading-mark" },
  { key: "h1", id: "pk-md-h1", className: "pk-md-h1" },
  { key: "h2", id: "pk-md-h2", className: "pk-md-h2" },
  { key: "h3", id: "pk-md-h3", className: "pk-md-h3" },
  { key: "quoteMark", id: "pk-md-quote-mark", className: "pk-md-quote-mark" },
  { key: "quote", id: "pk-md-quote", className: "pk-md-quote" },
  { key: "tableHeader", id: "pk-md-table-header", className: "pk-md-table-header" },
  { key: "tableDelim", id: "pk-md-table-delim", className: "pk-md-table-delim" },
  { key: "tableRow", id: "pk-md-table-row", className: "pk-md-table-row" },
  { key: "taskOpen", id: "pk-md-task-open", className: "pk-md-task-open" },
  { key: "taskDone", id: "pk-md-task-done", className: "pk-md-task-done" },
  { key: "taskDoneText", id: "pk-md-task-done-text", className: "pk-md-task-done-text" },
  { key: "bold", id: "pk-md-bold", className: "pk-md-bold" },
  { key: "italic", id: "pk-md-italic", className: "pk-md-italic" },
  { key: "strike", id: "pk-md-strike", className: "pk-md-strike" },
  { key: "code", id: "pk-md-code", className: "pk-md-code" },
  { key: "link", id: "pk-md-link", className: "pk-md-link" },
  { key: "linkUrl", id: "pk-md-link-url", className: "pk-md-link-url" },
  { key: "syntax", id: "pk-md-syntax", className: "pk-md-syntax" },
];

export const COMPOSER_MARKDOWN_EFFECTS: readonly ComposerRichTextEffect[] = EFFECT_SPECS.map((spec) => ({
  id: spec.id,
  className: spec.className,
  match: getMarkdownEffectRanges(spec.key),
}));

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
      from: number;
      to: number;
      $from: {
        pos: number;
        parentOffset: number;
        start(): number;
        parent: TipTapNodeLike;
      };
      $to: {
        pos: number;
        parentOffset: number;
        parent: TipTapNodeLike;
      };
    };
    tr: {
      delete(from: number, to: number): unknown;
      insertText(text: string, from?: number, to?: number): unknown;
    };
  };
  view: { dispatch(tr: unknown): void };
  commands?: {
    setTextSelection?(range: { from: number; to: number }): boolean;
  };
  chain(): {
    splitBlock(): { insertContent(content: string): { run(): boolean } };
  };
}

const LEAF_TEXT = (node: { type: { name: string } }) => (node.type.name === "hardBreak" ? "\n" : "\ufffc");

function readCurrentLine(editor: TipTapEditorLike): {
  lineBefore: string;
  lineAfter: string;
  lineStartPos: number;
  caretPos: number;
} | null {
  const { selection } = editor.state;
  if (!selection.empty) return null;
  const { $from } = selection;
  const blockStart = $from.start();
  const beforeAll = $from.parent.textBetween(0, $from.parentOffset, "\n", LEAF_TEXT);
  const afterAll = $from.parent.textBetween($from.parentOffset, $from.parent.content.size, "\n", LEAF_TEXT);
  const lastNl = beforeAll.lastIndexOf("\n");
  const nextNl = afterAll.indexOf("\n");
  return {
    lineBefore: lastNl >= 0 ? beforeAll.slice(lastNl + 1) : beforeAll,
    lineAfter: nextNl >= 0 ? afterAll.slice(0, nextNl) : afterAll,
    lineStartPos: blockStart + (lastNl >= 0 ? lastNl + 1 : 0),
    caretPos: $from.pos,
  };
}

function applySelectionEdit(editor: TipTapEditorLike, blockStart: number, edit: WrapToggleResult): void {
  editor.view.dispatch(
    editor.state.tr.insertText(edit.replacement, blockStart + edit.from, blockStart + edit.to),
  );
  try {
    editor.commands?.setTextSelection?.({
      from: blockStart + edit.selectionFrom,
      to: blockStart + edit.selectionTo,
    });
  } catch {}
}

/** Mounts Markdown keyboard formatting shortcuts and blockquote/task continuation. */
export function mountComposerMarkdown(): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.defaultPrevented) return;
    const target = event.target as Element | null;
    const pm = target?.closest?.('[data-app-composer] .ProseMirror[contenteditable="true"]') as
      | (HTMLElement & { editor?: TipTapEditorLike })
      | null;
    const editor = pm?.editor;
    if (!pm || !editor) return;
    if (document.querySelector("[data-promptbox-typeahead-menu]")) return;

    const { selection } = editor.state;
    const mod = event.metaKey || event.ctrlKey;

    // Inline formatting shortcuts only fire when text is selected inside one block,
    // so BB's Cmd+B (sidebar) and Cmd+K (command palette) keep working with an empty caret.
    if (mod && !event.altKey && !selection.empty && selection.$from.parent === selection.$to.parent) {
      const key = event.key.toLowerCase();
      const blockText = selection.$from.parent.textBetween(0, selection.$from.parent.content.size, "\n", LEAF_TEXT);
      // Only operate on single-line plain text segments without embedded mention nodes or hardBreaks.
      const selFrom = selection.$from.parentOffset;
      const selTo = selection.$to.parentOffset;
      if (!blockText.includes("\ufffc") && !blockText.slice(selFrom, selTo).includes("\n")) {
        const blockStart = selection.$from.start();

        let edit: WrapToggleResult | null = null;
        if (!event.shiftKey && key === "b") edit = computeInlineWrapToggle(blockText, selFrom, selTo, "**");
        else if (!event.shiftKey && key === "i") edit = computeInlineWrapToggle(blockText, selFrom, selTo, "*");
        else if (!event.shiftKey && key === "e") edit = computeInlineWrapToggle(blockText, selFrom, selTo, "`");
        else if (event.shiftKey && key === "x") edit = computeInlineWrapToggle(blockText, selFrom, selTo, "~~");
        else if (!event.shiftKey && key === "k") edit = computeLinkWrap(blockText, selFrom, selTo);

        if (edit) {
          event.preventDefault();
          event.stopImmediatePropagation();
          applySelectionEdit(editor, blockStart, edit);
          return;
        }
      }
    }

    const line = readCurrentLine(editor);
    if (!line) return;

    // Newline continuation / exit for task lists (`- [ ] `) and blockquotes (`> `).
    const isNewlineEnter =
      event.key === "Enter" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      (event.shiftKey || pm.getAttribute("enterkeyhint") !== "send");

    if (isNewlineEnter) {
      const action = markdownEnterAction(line.lineBefore, line.lineAfter);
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

    // One-press Backspace removal of empty task-list (`- [ ] `) or blockquote (`> `) markers.
    if (
      event.key === "Backspace" &&
      !event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      isEmptyMarkdownBlockMarker(line.lineBefore, line.lineAfter)
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      editor.view.dispatch(editor.state.tr.delete(line.lineStartPos, line.caretPos));
    }
  };

  document.addEventListener("keydown", onKeyDown, true);
  return () => document.removeEventListener("keydown", onKeyDown, true);
}
