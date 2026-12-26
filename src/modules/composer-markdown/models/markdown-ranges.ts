// Pure Markdown range scanner and formatting actions for BB's composer.
// Produces non-mutating UTF-16 decoration ranges for headings, bold, italic,
// strikethrough, inline code, fenced code blocks, blockquotes, horizontal rules,
// task checkboxes, and links, plus pure keyboard edit helpers.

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
  codeBlock: TextRange[];
  quoteMark: TextRange[];
  quote: TextRange[];
  hr: TextRange[];
  taskOpen: TextRange[];
  taskDone: TextRange[];
  taskDoneText: TextRange[];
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

const FENCE_OPEN = /^([ \t]*)(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^([ \t]*)(`{3,}|~{3,})[ \t]*$/;
const HR_LINE = /^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const HEADING_LINE = /^([ ]{0,3})(#{1,6})([ \t]+)(.*)$/;
const QUOTE_LINE = /^([ \t]*)((?:>[ \t]?)+)(.*)$/;
const TASK_LINE = /^([ \t]*(?:[-*+]|\d+(?:\.\d+)*\.)[ \t]+)(\[[ xX]\])(?:([ \t]+)(.*)|()())$/;
const LIST_PREFIX = /^[ \t]*(?:[-*+]|\d+(?:\.\d+)*\.)[ \t]+/;
const TABLE_SEP_LINE = /^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?[ \t]*$/;
const TABLE_ROW_LINE = /^[ \t]*\|.+\|[ \t]*$/;
const AUTOLINK = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i;
const BARE_URL = /^https?:\/\/[^\s<>]+/i;
const ESCAPABLE = /^[*_`~[\]\\|<>]/;
const WORD_CHAR = /[\p{L}\p{N}]/u;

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
    codeBlock: [],
    quoteMark: [],
    quote: [],
    hr: [],
    taskOpen: [],
    taskDone: [],
    taskDoneText: [],
    link: [],
    linkUrl: [],
  };
}

function pushRange(list: TextRange[], from: number, to: number): void {
  if (from < to) list.push({ from, to });
}

function isWhitespace(ch: string | undefined): boolean {
  return ch === undefined || ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch);
}

/** Find a closing run of exact length `tickLen` backticks inside `[start, to)`. */
function findClosingTicks(text: string, start: number, to: number, tickLen: number): number {
  let i = start;
  while (i < to) {
    if (text[i] === "`") {
      let end = i;
      while (end < to && text[end] === "`") end += 1;
      if (end - i === tickLen) return i;
      i = end;
      continue;
    }
    i += 1;
  }
  return -1;
}

/** Advance past an inline code span starting at `i`, returning index after closing ticks or -1. */
function skipCodeSpan(text: string, i: number, to: number): number {
  let tickEnd = i;
  while (tickEnd < to && text[tickEnd] === "`") tickEnd += 1;
  const tickLen = tickEnd - i;
  const close = findClosingTicks(text, tickEnd, to, tickLen);
  if (close > tickEnd) return close + tickLen;
  return -1;
}

/** Find matching `]` for `[` at `openPos`, respecting escapes, code spans, and one level of nesting. */
function findLinkLabelEnd(text: string, openPos: number, to: number): number {
  let depth = 1;
  let i = openPos + 1;
  while (i < to) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < to) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const after = skipCodeSpan(text, i, to);
      if (after !== -1) {
        i = after;
        continue;
      }
    }
    if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

/** Find matching `)` for `(` at `openPos` in a Markdown link destination. */
function findLinkUrlEnd(text: string, openPos: number, to: number): number {
  let depth = 1;
  let i = openPos + 1;
  if (i >= to) return -1;
  if (text[i] === "<") {
    const angleClose = text.indexOf(">", i + 1);
    if (angleClose === -1 || angleClose + 1 >= to || text[angleClose + 1] !== ")") return -1;
    return angleClose + 1;
  }
  while (i < to) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < to) {
      i += 2;
      continue;
    }
    if (isWhitespace(ch)) return -1;
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

/** Find closing `~~` skipping code spans and escapes. */
function findClosingStrike(text: string, start: number, to: number): number {
  let i = start;
  while (i + 1 < to) {
    if (text[i] === "\\" && i + 1 < to) {
      i += 2;
      continue;
    }
    if (text[i] === "`") {
      const after = skipCodeSpan(text, i, to);
      if (after !== -1) {
        i = after;
        continue;
      }
    }
    if (text[i] === "~" && text[i + 1] === "~" && !isWhitespace(text[i - 1])) {
      return i;
    }
    i += 1;
  }
  return -1;
}

/** Find closing emphasis delimiter of `ch` repeated `len` times (1, 2, or 3). */
function findClosingEmphasis(
  text: string,
  contentStart: number,
  to: number,
  ch: "*" | "_",
  len: 1 | 2 | 3,
): number {
  let i = contentStart;
  let singleOpen = false;
  while (i < to) {
    if (text[i] === "\\" && i + 1 < to) {
      i += 2;
      continue;
    }
    if (text[i] === "`") {
      const after = skipCodeSpan(text, i, to);
      if (after !== -1) {
        i = after;
        continue;
      }
    }
    if (text[i] !== ch) {
      i += 1;
      continue;
    }

    let runEnd = i;
    while (runEnd < to && text[runEnd] === ch) runEnd += 1;
    const runLen = runEnd - i;

    const prev = text[i - 1];
    const next = runEnd < to ? text[runEnd] : undefined;
    const canClose = !isWhitespace(prev) && (ch === "*" || !isWordChar(next));

    if (len === 1) {
      // Single delimiter: match exact length 1, or odd length >= 3 (e.g. closing `*` inside `***`).
      if (canClose && (runLen === 1 || runLen === 3)) return i;
    } else if (len === 2) {
      if (runLen === 1) {
        // Track nested `*...*` inside `**...**` so `**foo *bar***` closes `*` first and `**` second.
        if (!singleOpen && !isWhitespace(next)) singleOpen = true;
        else if (singleOpen && canClose) singleOpen = false;
      } else if (canClose && runLen >= 2) {
        if (runLen === 3 && singleOpen) return runEnd - 2;
        return i;
      }
    } else if (len === 3) {
      if (canClose && runLen >= 3) return i;
    }

    i = runEnd;
  }
  return -1;
}

/** Scan inline Markdown constructs in `text.slice(from, to)`. */
function scanInline(text: string, from: number, to: number, out: ComposerMarkdownRanges): void {
  let i = from;
  while (i < to) {
    const ch = text[i];

    // 1. Backslash escapes
    if (ch === "\\" && i + 1 < to && ESCAPABLE.test(text[i + 1])) {
      i += 2;
      continue;
    }

    // 2. Inline code spans (highest precedence; no nested Markdown inside)
    if (ch === "`") {
      let tickEnd = i;
      while (tickEnd < to && text[tickEnd] === "`") tickEnd += 1;
      const tickLen = tickEnd - i;
      const close = findClosingTicks(text, tickEnd, to, tickLen);
      if (close > tickEnd) {
        pushRange(out.syntax, i, tickEnd);
        pushRange(out.code, tickEnd, close);
        pushRange(out.syntax, close, close + tickLen);
        i = close + tickLen;
        continue;
      }
      i = tickEnd;
      continue;
    }

    // 3. Links `[label](url)` and images `![alt](url)`
    if (ch === "[" || (ch === "!" && i + 1 < to && text[i + 1] === "[")) {
      const openBracket = ch === "!" ? i + 1 : i;
      const closeBracket = findLinkLabelEnd(text, openBracket, to);
      if (closeBracket > openBracket && closeBracket + 1 < to && text[closeBracket + 1] === "(") {
        const closeParen = findLinkUrlEnd(text, closeBracket + 1, to);
        if (closeParen > closeBracket + 2) {
          pushRange(out.syntax, i, openBracket + 1);
          pushRange(out.link, openBracket + 1, closeBracket);
          scanInline(text, openBracket + 1, closeBracket, out);
          pushRange(out.syntax, closeBracket, closeBracket + 2);
          pushRange(out.linkUrl, closeBracket + 2, closeParen);
          pushRange(out.syntax, closeParen, closeParen + 1);
          i = closeParen + 1;
          continue;
        }
      }
    }

    // 3b. Angle-bracket autolinks `<https://...>` / `<mailto:...>`
    if (ch === "<") {
      const auto = AUTOLINK.exec(text.slice(i, to));
      if (auto) {
        const end = i + auto[0].length;
        pushRange(out.syntax, i, i + 1);
        pushRange(out.link, i + 1, end - 1);
        pushRange(out.syntax, end - 1, end);
        i = end;
        continue;
      }
    }

    // 3c. Bare URLs `https://...` (trim trailing sentence punctuation & unmatched `)`)
    if ((ch === "h" || ch === "H") && (i === from || !isWordChar(text[i - 1]))) {
      const bare = BARE_URL.exec(text.slice(i, to));
      if (bare) {
        let raw = bare[0];
        let openParens = 0;
        for (const c of raw) if (c === "(") openParens += 1;
        let closeParens = 0;
        for (const c of raw) if (c === ")") closeParens += 1;
        while (raw.length > 0) {
          const last = raw[raw.length - 1];
          if (last === ")" && closeParens > openParens) {
            raw = raw.slice(0, -1);
            closeParens -= 1;
          } else if (/[.,;:!?'"]/.test(last)) {
            raw = raw.slice(0, -1);
          } else {
            break;
          }
        }
        if (raw.length > 8) {
          pushRange(out.link, i, i + raw.length);
          i += raw.length;
          continue;
        }
      }
    }

    // 4. Strikethrough `~~text~~`
    if (ch === "~" && i + 1 < to && text[i + 1] === "~" && i + 2 < to && !isWhitespace(text[i + 2])) {
      const close = findClosingStrike(text, i + 2, to);
      if (close > i + 2) {
        pushRange(out.syntax, i, i + 2);
        pushRange(out.strike, i + 2, close);
        scanInline(text, i + 2, close, out);
        pushRange(out.syntax, close, close + 2);
        i = close + 2;
        continue;
      }
    }

    // 5. Emphasis: `***`, `**`, `*`, `___`, `__`, `_`
    if (ch === "*" || ch === "_") {
      const prev = i > from ? text[i - 1] : undefined;
      let runEnd = i;
      while (runEnd < to && text[runEnd] === ch) runEnd += 1;
      const runLen = runEnd - i;
      const canOpenBoundary = ch === "*" || !isWordChar(prev);

      if (canOpenBoundary && runLen <= 3 && !isWhitespace(text[runEnd])) {
        const len = runLen as 1 | 2 | 3;
        const close = findClosingEmphasis(text, runEnd, to, ch, len);
        if (close > runEnd) {
          pushRange(out.syntax, i, runEnd);
          if (len === 3) {
            pushRange(out.bold, runEnd, close);
            pushRange(out.italic, runEnd, close);
          } else if (len === 2) {
            pushRange(out.bold, runEnd, close);
          } else {
            pushRange(out.italic, runEnd, close);
          }
          scanInline(text, runEnd, close, out);
          pushRange(out.syntax, close, close + len);
          i = close + len;
          continue;
        }
      }
      i = runEnd;
      continue;
    }

    i += 1;
  }
}

/** Parse a line outside fenced code blocks for block markers and inline Markdown. */
function scanLineContent(
  text: string,
  lineStart: number,
  lineEnd: number,
  out: ComposerMarkdownRanges,
): void {
  const line = text.slice(lineStart, lineEnd);
  if (line.length === 0) return;

  // Horizontal rule (`---`, `***`, `___`)
  if (HR_LINE.test(line)) {
    pushRange(out.hr, lineStart, lineEnd);
    return;
  }

  // ATX heading (`# ` .. `###### `)
  const heading = HEADING_LINE.exec(line);
  if (heading) {
    const [, indent, hashes, spaces, body] = heading;
    const markStart = lineStart + indent.length;
    const markEnd = markStart + hashes.length;
    const contentStart = markEnd + spaces.length;
    pushRange(out.headingMark, markStart, markEnd);

    // Optional closing hashes (e.g. `## Title ##`)
    const closingMatch = /[ \t]+(#+)[ \t]*$/.exec(body);
    const contentEnd = closingMatch ? contentStart + closingMatch.index : lineEnd;
    if (closingMatch) {
      const closingHashStart = contentEnd + (closingMatch[0].length - closingMatch[1].length - (closingMatch[0].length - closingMatch[0].trimEnd().length));
      pushRange(out.syntax, closingHashStart, closingHashStart + closingMatch[1].length);
    }

    const bucket = hashes.length === 1 ? out.h1 : hashes.length === 2 ? out.h2 : out.h3;
    pushRange(bucket, contentStart, contentEnd);
    scanInline(text, contentStart, contentEnd, out);
    return;
  }

  // Blockquote (`> ...`, `> > ...`)
  const quote = QUOTE_LINE.exec(line);
  if (quote) {
    const [, indent, markers] = quote;
    const markersStart = lineStart + indent.length;
    for (let k = 0; k < markers.length; k += 1) {
      if (markers[k] === ">") {
        pushRange(out.quoteMark, markersStart + k, markersStart + k + 1);
      }
    }
    const contentStart = markersStart + markers.length;
    if (contentStart < lineEnd) {
      pushRange(out.quote, contentStart, lineEnd);
      scanLineContent(text, contentStart, lineEnd, out);
    }
    return;
  }

  // Task list item (`- [ ] `, `- [x] `, `* [X] `, `+ [ ] `, `1. [ ] `)
  const task = TASK_LINE.exec(line);
  if (task) {
    const [, listPrefix, box, space = "", rest = ""] = task;
    const boxStart = lineStart + listPrefix.length;
    const boxEnd = boxStart + box.length;
    const contentStart = boxEnd + space.length;
    const done = box[1] === "x" || box[1] === "X";
    pushRange(done ? out.taskDone : out.taskOpen, boxStart, boxEnd);
    if (done && rest.length > 0) pushRange(out.taskDoneText, contentStart, lineEnd);
    if (rest.length > 0) scanInline(text, contentStart, lineEnd, out);
    return;
  }

  // Markdown table separator row (`| --- | :---: |`)
  if (TABLE_SEP_LINE.test(line)) {
    pushRange(out.syntax, lineStart, lineEnd);
    return;
  }

  // Markdown table data row (`| cell | cell |`): dim unescaped `|` outside code spans
  if (TABLE_ROW_LINE.test(line)) {
    let cellStart = lineStart;
    let i = lineStart;
    while (i < lineEnd) {
      const ch = text[i];
      if (ch === "\\" && i + 1 < lineEnd) {
        i += 2;
        continue;
      }
      if (ch === "`") {
        const after = skipCodeSpan(text, i, lineEnd);
        if (after !== -1) {
          i = after;
          continue;
        }
      }
      if (ch === "|") {
        if (cellStart < i) scanInline(text, cellStart, i, out);
        pushRange(out.syntax, i, i + 1);
        cellStart = i + 1;
      }
      i += 1;
    }
    if (cellStart < lineEnd) scanInline(text, cellStart, lineEnd, out);
    return;
  }

  // Regular line or bullet/numbered list line (skip leading list marker so `* item` isn't italic)
  const listMatch = LIST_PREFIX.exec(line);
  const inlineStart = listMatch ? lineStart + listMatch[0].length : lineStart;
  scanInline(text, inlineStart, lineEnd, out);
}

/** Count how many leading whitespace chars of `line` match the opening fence's indent. */
function stripFenceIndent(line: string, maxIndentLen: number): number {
  let count = 0;
  while (count < maxIndentLen && count < line.length && (line[count] === " " || line[count] === "\t")) {
    count += 1;
  }
  return count;
}

let cachedText: string | null = null;
let cachedRanges: ComposerMarkdownRanges | null = null;

/** Single-pass memoized parser returning all Markdown decoration ranges for `text`. */
export function parseComposerMarkdown(text: string): ComposerMarkdownRanges {
  if (cachedText === text && cachedRanges) return cachedRanges;

  const out = createEmptyRanges();
  let offset = 0;
  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;
  let fenceIndentLen = 0;

  const lines = text.split("\n");
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const lineStart = offset;
    const lineEnd = offset + line.length;
    offset = lineEnd + 1;

    if (fenceChar !== null) {
      const close = FENCE_CLOSE.exec(line);
      if (close && close[2][0] === fenceChar && close[2].length >= fenceLen) {
        pushRange(out.fence, lineStart + close[1].length, lineEnd);
        fenceChar = null;
        fenceLen = 0;
        fenceIndentLen = 0;
      } else {
        const stripped = stripFenceIndent(line, fenceIndentLen);
        pushRange(out.codeBlock, lineStart + stripped, lineEnd);
      }
      continue;
    }

    const open = FENCE_OPEN.exec(line);
    if (open) {
      const indent = open[1];
      const marker = open[2];
      const info = open[3];
      // Backtick fences cannot contain backticks in their info string (keeps inline ```code``` intact).
      if (!(marker[0] === "`" && info.includes("`"))) {
        fenceChar = marker[0] as "`" | "~";
        fenceLen = marker.length;
        fenceIndentLen = indent.length;
        pushRange(out.fence, lineStart + indent.length, lineEnd);
        continue;
      }
    }

    scanLineContent(text, lineStart, lineEnd, out);
  }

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
