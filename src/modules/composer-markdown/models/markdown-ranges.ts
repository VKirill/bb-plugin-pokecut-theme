// Pure GFM Markdown range scanner powered by @lezer/markdown (the incremental
// CommonMark + GitHub Flavored Markdown parser used by CodeMirror 6 / Obsidian),
// plus pure keyboard edit helpers for BB's composer.
import { GFM, parser as baseMarkdownParser } from "@lezer/markdown";
import type { SyntaxNode } from "@lezer/common";

export interface TextRange {
  from: number;
  to: number;
}

export interface ComposerMarkdownRanges {
  syntax: TextRange[];
  headingMark: TextRange[];
  h1: TextRange[];
  h2: TextRange[];
  h3: TextRange[];
  bold: TextRange[];
  italic: TextRange[];
  strike: TextRange[];
  code: TextRange[];
  fence: TextRange[];
  fenceOpen: TextRange[];
  fenceClose: TextRange[];
  codeInfo: TextRange[];
  codeBlock: TextRange[];
  quoteMark: TextRange[];
  quote: TextRange[];
  hr: TextRange[];
  taskOpen: TextRange[];
  taskDone: TextRange[];
  taskDoneText: TextRange[];
  tableHeader: TextRange[];
  tableDelim: TextRange[];
  tableRow: TextRange[];
  link: TextRange[];
  linkUrl: TextRange[];
}

export type MarkdownEffectKey = keyof ComposerMarkdownRanges;

export type MarkdownEnterAction =
  | { kind: "continue"; nextPrefix: string }
  | { kind: "exit" };

export interface WrapToggleResult {
  from: number;
  to: number;
  replacement: string;
  selectionFrom: number;
  selectionTo: number;
}

const markdownParser = baseMarkdownParser.configure([GFM]);

const QUOTE_LINE = /^([ \t]*)((?:>[ \t]?)+)(.*)$/;
const TASK_LINE = /^([ \t]*(?:[-*+]|\d+(?:\.\d+)*\.)[ \t]+)(\[[ xX]\])(?:([ \t]+)(.*)|()())$/;

function createEmptyRanges(): ComposerMarkdownRanges {
  return {
    syntax: [],
    headingMark: [],
    h1: [],
    h2: [],
    h3: [],
    bold: [],
    italic: [],
    strike: [],
    code: [],
    fence: [],
    fenceOpen: [],
    fenceClose: [],
    codeInfo: [],
    codeBlock: [],
    quoteMark: [],
    quote: [],
    hr: [],
    taskOpen: [],
    taskDone: [],
    taskDoneText: [],
    tableHeader: [],
    tableDelim: [],
    tableRow: [],
    link: [],
    linkUrl: [],
  };
}

function pushRange(list: TextRange[], from: number, to: number): void {
  if (from < to) list.push({ from, to });
}

function directChildren(node: SyntaxNode, name?: string): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (!name || child.name === name) result.push(child);
  }
  return result;
}

function trimSpacesRange(text: string, from: number, to: number): TextRange {
  let start = from;
  let end = to;
  while (start < end && (text[start] === " " || text[start] === "\t")) start += 1;
  while (end > start && (text[end - 1] === " " || text[end - 1] === "\t")) end -= 1;
  return { from: start, to: end };
}

function pushLines(
  text: string,
  from: number,
  to: number,
  out: TextRange[],
  maxStripIndent = 0,
): void {
  let cursor = from;
  while (cursor < to) {
    const nl = text.indexOf("\n", cursor);
    const lineEnd = nl === -1 || nl > to ? to : nl;
    let lineStart = cursor;
    if (maxStripIndent > 0) {
      let stripped = 0;
      while (
        stripped < maxStripIndent &&
        lineStart < lineEnd &&
        (text[lineStart] === " " || text[lineStart] === "\t")
      ) {
        lineStart += 1;
        stripped += 1;
      }
    }
    pushRange(out, lineStart, lineEnd);
    if (nl === -1 || nl >= to) break;
    cursor = nl + 1;
  }
}

function leadingIndentOnLine(text: string, pos: number): number {
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
  return pos - lineStart;
}

let cachedText: string | null = null;
let cachedRanges: ComposerMarkdownRanges | null = null;

/** Single-pass memoized GFM parser returning all Markdown decoration ranges for `text`. */
export function parseComposerMarkdown(text: string): ComposerMarkdownRanges {
  if (cachedText === text && cachedRanges) return cachedRanges;

  const out = createEmptyRanges();
  if (text.length === 0) {
    cachedText = text;
    cachedRanges = out;
    return out;
  }

  const tree = markdownParser.parse(text);
  tree.iterate({
    enter(nodeRef) {
      const node = nodeRef.node;
      const { name, from, to } = node;

      // 1. ATX Headings (# .. ######)
      if (name.startsWith("ATXHeading")) {
        const level = Number.parseInt(name.slice("ATXHeading".length), 10);
        const marks = directChildren(node, "HeaderMark");
        if (marks.length === 0) return;
        const openMark = marks[0];
        const closeMark = marks.length > 1 ? marks[marks.length - 1] : null;
        pushRange(out.headingMark, openMark.from, openMark.to);
        if (closeMark) pushRange(out.syntax, closeMark.from, closeMark.to);
        const content = trimSpacesRange(text, openMark.to, closeMark ? closeMark.from : to);
        const bucket = level === 1 ? out.h1 : level === 2 ? out.h2 : out.h3;
        pushRange(bucket, content.from, content.to);
        return;
      }

      // 2. Setext Headings (=== / ---)
      if (name === "SetextHeading1" || name === "SetextHeading2") {
        const mark = directChildren(node, "HeaderMark")[0];
        if (!mark) return;
        pushRange(out.headingMark, mark.from, mark.to);
        const contentEnd = text[mark.from - 1] === "\n" ? mark.from - 1 : mark.from;
        const bucket = name === "SetextHeading1" ? out.h1 : out.h2;
        pushLines(text, from, contentEnd, bucket);
        return;
      }

      // 3. Fenced Code Blocks (``` / ~~~ at any nesting depth)
      if (name === "FencedCode") {
        const marks = directChildren(node, "CodeMark");
        const openMark = marks[0];
        const closeMark = marks.length > 1 ? marks[marks.length - 1] : null;
        const info = directChildren(node, "CodeInfo")[0];
        if (openMark) {
          const openLineNl = text.indexOf("\n", openMark.from);
          const openLineEnd = openLineNl === -1 || openLineNl > to ? to : openLineNl;
          pushRange(out.fence, openMark.from, openLineEnd);
          pushRange(out.fenceOpen, openMark.from, openLineEnd);
          pushRange(out.syntax, openMark.from, openMark.to);
          if (info) pushRange(out.codeInfo, info.from, info.to);
        }

        const codeTexts = directChildren(node, "CodeText");
        const indentLen = openMark ? leadingIndentOnLine(text, openMark.from) : 0;
        for (const codeText of codeTexts) {
          pushLines(text, codeText.from, codeText.to, out.codeBlock, indentLen);
        }

        if (closeMark) {
          pushRange(out.fence, closeMark.from, closeMark.to);
          pushRange(out.fenceClose, closeMark.from, closeMark.to);
          pushRange(out.syntax, closeMark.from, closeMark.to);
        }
        return false;
      }

      // 4. Indented Code Blocks (4+ spaces outside lists)
      if (name === "CodeBlock") {
        const codeTexts = directChildren(node, "CodeText");
        if (codeTexts.length > 0) {
          for (const codeText of codeTexts) pushLines(text, codeText.from, codeText.to, out.codeBlock);
        } else {
          pushLines(text, from, to, out.codeBlock);
        }
        return false;
      }

      // 5. Inline Code Spans (`code`, ``code``)
      if (name === "InlineCode") {
        const marks = directChildren(node, "CodeMark");
        if (marks.length >= 2) {
          const openMark = marks[0];
          const closeMark = marks[marks.length - 1];
          pushRange(out.syntax, openMark.from, openMark.to);
          pushRange(out.code, openMark.to, closeMark.from);
          pushRange(out.syntax, closeMark.from, closeMark.to);
        }
        return false;
      }

      // 6. Strong Emphasis (**bold**, __bold__)
      if (name === "StrongEmphasis") {
        const marks = directChildren(node, "EmphasisMark");
        if (marks.length >= 2) {
          const openMark = marks[0];
          const closeMark = marks[marks.length - 1];
          pushRange(out.syntax, openMark.from, openMark.to);
          pushRange(out.bold, openMark.to, closeMark.from);
          pushRange(out.syntax, closeMark.from, closeMark.to);
        }
        return;
      }

      // 7. Emphasis (*italic*, _italic_)
      if (name === "Emphasis") {
        const marks = directChildren(node, "EmphasisMark");
        if (marks.length >= 2) {
          const openMark = marks[0];
          const closeMark = marks[marks.length - 1];
          pushRange(out.syntax, openMark.from, openMark.to);
          pushRange(out.italic, openMark.to, closeMark.from);
          pushRange(out.syntax, closeMark.from, closeMark.to);
        }
        return;
      }

      // 8. Strikethrough (~~strike~~)
      if (name === "Strikethrough") {
        const marks = directChildren(node, "StrikethroughMark");
        if (marks.length >= 2) {
          const openMark = marks[0];
          const closeMark = marks[marks.length - 1];
          pushRange(out.syntax, openMark.from, openMark.to);
          pushRange(out.strike, openMark.to, closeMark.from);
          pushRange(out.syntax, closeMark.from, closeMark.to);
        }
        return;
      }

      // 9. Blockquotes (> ...)
      if (name === "QuoteMark") {
        pushRange(out.quoteMark, from, to);
        return;
      }
      if (name === "Paragraph" && node.parent?.name === "Blockquote") {
        // Strip leading `> ` on continuation lines inside multi-line quote paragraphs.
        let cursor = from;
        while (cursor < to) {
          const nl = text.indexOf("\n", cursor);
          const lineEnd = nl === -1 || nl > to ? to : nl;
          let lineStart = cursor;
          const q = /^[ \t]*(?:>[ \t]?)+/.exec(text.slice(lineStart, lineEnd));
          if (q) lineStart += q[0].length;
          pushRange(out.quote, lineStart, lineEnd);
          if (nl === -1 || nl >= to) break;
          cursor = nl + 1;
        }
        return;
      }

      // 10. Horizontal Rules (---, ***, ___)
      if (name === "HorizontalRule") {
        pushRange(out.hr, from, to);
        return false;
      }

      // 11. GFM Task List Items ([ ] / [x] / [X])
      if (name === "Task") {
        const marker = directChildren(node, "TaskMarker")[0];
        if (!marker) return;
        const raw = text.slice(marker.from, marker.to);
        const done = raw.length >= 2 && (raw[1] === "x" || raw[1] === "X");
        pushRange(done ? out.taskDone : out.taskOpen, marker.from, marker.to);
        if (done) {
          let restStart = marker.to;
          while (restStart < to && (text[restStart] === " " || text[restStart] === "\t")) restStart += 1;
          const nl = text.indexOf("\n", restStart);
          const lineEnd = nl === -1 || nl > to ? to : nl;
          pushRange(out.taskDoneText, restStart, lineEnd);
        }
        return;
      }

      // 12. GFM Tables
      if (name === "TableHeader") {
        pushRange(out.tableHeader, from, to);
        return;
      }
      if (name === "TableRow") {
        if (directChildren(node, "TableDelimiter").length > 0) {
          pushRange(out.tableRow, from, to);
        }
        return;
      }
      if (name === "TableDelimiter") {
        if (node.parent?.name === "Table") {
          pushRange(out.tableDelim, from, to);
        }
        pushRange(out.syntax, from, to);
        return false;
      }

      // 13. Links `[label](url)` / `[label][ref]` and Images `![alt](url)`
      if (name === "Link" || name === "Image") {
        const marks = directChildren(node, "LinkMark");
        for (const mark of marks) pushRange(out.syntax, mark.from, mark.to);
        if (marks.length >= 2) {
          pushRange(out.link, marks[0].to, marks[1].from);
        }
        for (const url of directChildren(node, "URL")) pushRange(out.linkUrl, url.from, url.to);
        for (const title of directChildren(node, "LinkTitle")) pushRange(out.linkUrl, title.from, title.to);
        for (const label of directChildren(node, "LinkLabel")) pushRange(out.linkUrl, label.from, label.to);
        return;
      }

      // 14. Link References `[id]: https://... "Title"`
      if (name === "LinkReference") {
        for (const mark of directChildren(node, "LinkMark")) pushRange(out.syntax, mark.from, mark.to);
        for (const label of directChildren(node, "LinkLabel")) pushRange(out.link, label.from, label.to);
        for (const url of directChildren(node, "URL")) pushRange(out.linkUrl, url.from, url.to);
        for (const title of directChildren(node, "LinkTitle")) pushRange(out.linkUrl, title.from, title.to);
        return false;
      }

      // 15. Angle-bracket Autolinks `<https://...>`
      if (name === "Autolink") {
        for (const mark of directChildren(node, "LinkMark")) pushRange(out.syntax, mark.from, mark.to);
        for (const url of directChildren(node, "URL")) pushRange(out.link, url.from, url.to);
        return false;
      }

      // 16. Bare GFM URLs (`https://...`)
      if (name === "URL") {
        const parentName = node.parent?.name;
        if (
          parentName !== "Link" &&
          parentName !== "Image" &&
          parentName !== "Autolink" &&
          parentName !== "LinkReference"
        ) {
          pushRange(out.link, from, to);
        }
        return false;
      }

      // 17. Backslash Escapes (`\*`, `\` `) — dim only the backslash
      if (name === "Escape") {
        pushRange(out.syntax, from, from + 1);
        return false;
      }
    },
  });

  cachedText = text;
  cachedRanges = out;
  return out;
}

/** Range getter factory for BB's `app.composer.customize({ richText: { effects } })`. */
export function getMarkdownEffectRanges(key: MarkdownEffectKey): (text: string) => TextRange[] {
  return (text: string) => parseComposerMarkdown(text)[key];
}

/** Decide what newline should do on a task-list (`- [ ] `) or blockquote (`> `) line. */
export function markdownEnterAction(lineBefore: string, lineAfter: string): MarkdownEnterAction | null {
  const task = TASK_LINE.exec(lineBefore);
  if (task) {
    const [, listPrefix, , , restBefore = ""] = task;
    if (restBefore.trim() === "" && lineAfter.trim() === "") return { kind: "exit" };
    return { kind: "continue", nextPrefix: `${listPrefix}[ ] ` };
  }

  const quote = QUOTE_LINE.exec(lineBefore);
  if (quote) {
    const [, indent, markers, restBefore] = quote;
    if (restBefore.trim() === "" && lineAfter.trim() === "") return { kind: "exit" };
    const normalizedMarkers = markers.endsWith(" ") || markers.endsWith("\t") ? markers : `${markers} `;
    return { kind: "continue", nextPrefix: `${indent}${normalizedMarkers}` };
  }

  return null;
}

/** True when caret sits right after an empty task marker (`- [ ] `) or empty blockquote (`> `). */
export function isEmptyMarkdownBlockMarker(lineBefore: string, lineAfter: string): boolean {
  if (lineAfter !== "") return false;
  const task = TASK_LINE.exec(lineBefore);
  if (task) return (task[3] ?? "").length > 0 && (task[4] ?? "") === "";
  const quote = QUOTE_LINE.exec(lineBefore);
  if (quote) return quote[3] === "";
  return false;
}

/** Pure toggle-wrap calculation for keyboard shortcuts (`**`, `*`, `` ` ``, `~~`). */
export function computeInlineWrapToggle(
  blockText: string,
  selFrom: number,
  selTo: number,
  marker: string,
): WrapToggleResult | null {
  if (selFrom >= selTo || selFrom < 0 || selTo > blockText.length) return null;
  const selected = blockText.slice(selFrom, selTo);
  const len = marker.length;

  // Case 1: markers sit immediately outside the selection -> unwrap them.
  const before = selFrom >= len ? blockText.slice(selFrom - len, selFrom) : "";
  const after = selTo + len <= blockText.length ? blockText.slice(selTo, selTo + len) : "";
  if (before === marker && after === marker) {
    return {
      from: selFrom - len,
      to: selTo + len,
      replacement: selected,
      selectionFrom: selFrom - len,
      selectionTo: selTo - len,
    };
  }

  // Case 2: selection itself starts and ends with the marker -> unwrap inside.
  if (selected.length > len * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
    const inner = selected.slice(len, -len);
    return {
      from: selFrom,
      to: selTo,
      replacement: inner,
      selectionFrom: selFrom,
      selectionTo: selFrom + inner.length,
    };
  }

  // Case 3: wrap the selection cleanly, keeping leading/trailing spaces outside the markers.
  const leadSpaces = /^[\s]+/.exec(selected)?.[0] ?? "";
  const trailSpaces = /[\s]+$/.exec(selected)?.[0] ?? "";
  const core = selected.slice(leadSpaces.length, selected.length - trailSpaces.length);
  if (core.length === 0) return null;

  const replacement = `${leadSpaces}${marker}${core}${marker}${trailSpaces}`;
  return {
    from: selFrom,
    to: selTo,
    replacement,
    selectionFrom: selFrom + leadSpaces.length + len,
    selectionTo: selFrom + leadSpaces.length + len + core.length,
  };
}

const URL_LIKE = /^(?:https?:\/\/|mailto:)\S+$/i;

/** Pure link-wrap calculation for `Mod+K` on a non-empty selection. */
export function computeLinkWrap(
  blockText: string,
  selFrom: number,
  selTo: number,
): WrapToggleResult | null {
  if (selFrom >= selTo || selFrom < 0 || selTo > blockText.length) return null;
  const selected = blockText.slice(selFrom, selTo);
  const trimmed = selected.trim();
  if (trimmed.length === 0) return null;

  if (URL_LIKE.test(trimmed)) {
    const replacement = `[](${trimmed})`;
    return {
      from: selFrom,
      to: selTo,
      replacement,
      selectionFrom: selFrom + 1,
      selectionTo: selFrom + 1,
    };
  }

  const replacement = `[${selected}]()`;
  const caret = selFrom + selected.length + 3;
  return {
    from: selFrom,
    to: selTo,
    replacement,
    selectionFrom: caret,
    selectionTo: caret,
  };
}
