// node --experimental-strip-types --test src/modules/composer-markdown/models/markdown-ranges.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  computeInlineWrapToggle,
  computeLinkWrap,
  getMarkdownEffectRanges,
  isEmptyMarkdownBlockMarker,
  markdownEnterAction,
  parseComposerMarkdown,
  type TextRange,
} from "./markdown-ranges.ts";

function sliceAll(text: string, ranges: readonly TextRange[]): string[] {
  return ranges.map(({ from, to }) => text.slice(from, to));
}

test("formats the exact Russian draft from the composer screenshot without false snake_case matches", () => {
  const sample = [
    "Приведи все наши плагины BB к единому стандарту: основная ветка `main`, установленный AI Factory.",
    "",
    "**1. Основная ветка `main`**",
    "- Проверь `git.base_branch` в `.ai-factory/config.yaml`.",
    "- Сохрани профиль из @thread:thr_gqw39ae4t5.",
    "",
    "**3. Архитектура**",
    "- При выборе архитектуры бери **Structured Modules (Technical Layer)**: код в `src/modules/<модуль>/`.",
  ].join("\n");

  const parsed = parseComposerMarkdown(sample);
  assert.deepEqual(sliceAll(sample, parsed.bold), [
    "1. Основная ветка `main`",
    "3. Архитектура",
    "Structured Modules (Technical Layer)",
  ]);
  assert.deepEqual(sliceAll(sample, parsed.code), [
    "main",
    "main",
    "git.base_branch",
    ".ai-factory/config.yaml",
    "src/modules/<модуль>/",
  ]);
  // Underscores inside identifiers (`git.base_branch`, `thr_gqw39ae4t5`) must not trigger italic.
  assert.deepEqual(sliceAll(sample, parsed.italic), []);
});

test("parses headings (h1-h3), nested inline code, and optional closing hashes", () => {
  const sample = [
    "# Top heading",
    "## Branch `main`",
    "### Deep **sub** ##",
    "#### Level 4",
    "#not-a-heading",
  ].join("\n");

  const parsed = parseComposerMarkdown(sample);
  assert.deepEqual(sliceAll(sample, parsed.headingMark), ["#", "##", "###", "####"]);
  assert.deepEqual(sliceAll(sample, parsed.h1), ["Top heading"]);
  assert.deepEqual(sliceAll(sample, parsed.h2), ["Branch `main`"]);
  assert.deepEqual(sliceAll(sample, parsed.h3), ["Deep **sub**", "Level 4"]);
  assert.deepEqual(sliceAll(sample, parsed.code), ["main"]);
  assert.deepEqual(sliceAll(sample, parsed.bold), ["sub"]);
});

test("parses bold, italic, bold+italic, nested emphasis, strikethrough, and ignores math or escapes", () => {
  const sample = [
    "**bold** and *italic* and _under_ and __double__ and ***both***",
    "**foo *bar*** and ~~deleted~~",
    "2 * 3 * 4 and foo_bar_baz and \\*escaped\\* and \\`notcode\\`",
    "* **bold bullet** with *italic*",
    "**unclosed bold",
  ].join("\n");

  const parsed = parseComposerMarkdown(sample);
  assert.deepEqual(sliceAll(sample, parsed.bold), ["bold", "double", "both", "foo *bar*", "bold bullet"]);
  // CommonMark parses `***both***` as Emphasis wrapping StrongEmphasis (`**both**`).
  assert.deepEqual(sliceAll(sample, parsed.italic), ["italic", "under", "**both**", "bar", "italic"]);
  assert.deepEqual(sliceAll(sample, parsed.strike), ["deleted"]);
});

test("parses inline code spans (including multi-backtick) and ignores Markdown inside code", () => {
  const sample = "Use `**not bold**` and ``code with `tick` inside`` and ```inline```";
  const parsed = parseComposerMarkdown(sample);
  assert.deepEqual(sliceAll(sample, parsed.code), ["**not bold**", "code with `tick` inside", "inline"]);
  assert.deepEqual(sliceAll(sample, parsed.bold), []);
  assert.deepEqual(sliceAll(sample, parsed.fence), []);
});

test("parses fenced code blocks (backticks, tildes, and unclosed typing fence) without inline parsing inside", () => {
  const sample = [
    "```ts",
    "const x = **notBold**;",
    "# not heading",
    "```",
    "~~~",
    "tilde line",
    "~~~",
    "```py",
    "still_typing = True",
  ].join("\n");

  const parsed = parseComposerMarkdown(sample);
  assert.deepEqual(sliceAll(sample, parsed.fence), ["```ts", "```", "~~~", "~~~", "```py"]);
  assert.deepEqual(sliceAll(sample, parsed.codeBlock), [
    "const x = **notBold**;",
    "# not heading",
    "tilde line",
    "still_typing = True",
  ]);
  assert.deepEqual(sliceAll(sample, parsed.bold), []);
  assert.deepEqual(sliceAll(sample, parsed.h1), []);
});

test("parses indented fenced code blocks inside list items, indented quotes, tables, tasks, and autolinks", () => {
  const sample = [
    "  - Если пользователь вписал короткое имя (`Astra`, `Sonnet 5.6`):",
    "    ```bash",
    '    bb provider list --environment "$BB_ENVIRONMENT_ID" --json',
    '    bb provider models <provider-id> --environment "$BB_ENVIRONMENT_ID" --json',
    "    ```",
    "    > Вложенная цитата с **жирным**",
    "  + [ ] Задача с плюсом",
    "  1. [x] Нумерованная задача",
    "| Колонка | Значение |",
    "| --- | :---: |",
    "| **Имя** | `Astra` |",
    "Ссылка <https://example.com/a> и https://example.com/b_(1). И шаблон <provider-id>.",
  ].join("\n");

  const parsed = parseComposerMarkdown(sample);
  assert.deepEqual(sliceAll(sample, parsed.fence), ["```bash", "```"]);
  assert.deepEqual(sliceAll(sample, parsed.fenceOpen), ["```bash"]);
  assert.deepEqual(sliceAll(sample, parsed.fenceClose), ["```"]);
  assert.deepEqual(sliceAll(sample, parsed.codeInfo), ["bash"]);
  assert.deepEqual(sliceAll(sample, parsed.codeBlock), [
    'bb provider list --environment "$BB_ENVIRONMENT_ID" --json',
    'bb provider models <provider-id> --environment "$BB_ENVIRONMENT_ID" --json',
  ]);
  assert.deepEqual(sliceAll(sample, parsed.quoteMark), [">"]);
  assert.deepEqual(sliceAll(sample, parsed.quote), ["Вложенная цитата с **жирным**"]);
  assert.deepEqual(sliceAll(sample, parsed.taskOpen), ["[ ]"]);
  assert.deepEqual(sliceAll(sample, parsed.taskDone), ["[x]"]);
  assert.deepEqual(sliceAll(sample, parsed.taskDoneText), ["Нумерованная задача"]);
  assert.deepEqual(sliceAll(sample, parsed.tableHeader), ["| Колонка | Значение |"]);
  assert.deepEqual(sliceAll(sample, parsed.tableDelim), ["| --- | :---: |"]);
  assert.deepEqual(sliceAll(sample, parsed.tableRow), ["| **Имя** | `Astra` |"]);
  assert.deepEqual(sliceAll(sample, parsed.bold), ["жирным", "Имя"]);
  assert.deepEqual(sliceAll(sample, parsed.code), ["Astra", "Sonnet 5.6", "Astra"]);
  assert.deepEqual(sliceAll(sample, parsed.link), ["https://example.com/a", "https://example.com/b_(1)"]);
  assert.ok(sliceAll(sample, parsed.syntax).includes("| --- | :---: |"));
});

test("parses blockquotes, horizontal rules, task lists, and links with nested formatting", () => {
  const sample = [
    "> Quote with **bold** and `code`",
    "> > Nested quote",
    "---",
    "- [ ] Open task with `cmd`",
    "- [x] Done task",
    "* [X] Uppercase done",
    "See [Pokecut **docs**](https://example.com/a_(b)) and ![img](https://example.com/i.png)",
  ].join("\n");

  const parsed = parseComposerMarkdown(sample);
  assert.deepEqual(sliceAll(sample, parsed.quoteMark), [">", ">", ">"]);
  assert.deepEqual(sliceAll(sample, parsed.quote), ["Quote with **bold** and `code`", "Nested quote"]);
  assert.deepEqual(sliceAll(sample, parsed.hr), ["---"]);
  assert.deepEqual(sliceAll(sample, parsed.taskOpen), ["[ ]"]);
  assert.deepEqual(sliceAll(sample, parsed.taskDone), ["[x]", "[X]"]);
  assert.deepEqual(sliceAll(sample, parsed.taskDoneText), ["Done task", "Uppercase done"]);
  assert.deepEqual(sliceAll(sample, parsed.link), ["Pokecut **docs**", "img"]);
  assert.deepEqual(sliceAll(sample, parsed.linkUrl), ["https://example.com/a_(b)", "https://example.com/i.png"]);
  assert.deepEqual(sliceAll(sample, parsed.bold), ["bold", "docs"]);
  assert.deepEqual(sliceAll(sample, parsed.code), ["code", "cmd"]);
});

test("getMarkdownEffectRanges returns memoized slices by key", () => {
  const text = "**hi** `ok`";
  const boldMatcher = getMarkdownEffectRanges("bold");
  const codeMatcher = getMarkdownEffectRanges("code");
  assert.deepEqual(sliceAll(text, boldMatcher(text)), ["hi"]);
  assert.deepEqual(sliceAll(text, codeMatcher(text)), ["ok"]);
});

test("continues or exits task lists and blockquotes on newline and detects empty markers", () => {
  assert.deepEqual(markdownEnterAction("- [ ] first", ""), { kind: "continue", nextPrefix: "- [ ] " });
  assert.deepEqual(markdownEnterAction("  - [x] done", ""), { kind: "continue", nextPrefix: "  - [ ] " });
  assert.deepEqual(markdownEnterAction("- [ ] ", ""), { kind: "exit" });
  assert.deepEqual(markdownEnterAction("> quoted", ""), { kind: "continue", nextPrefix: "> " });
  assert.deepEqual(markdownEnterAction("> ", ""), { kind: "exit" });
  assert.equal(markdownEnterAction("plain line", ""), null);

  assert.equal(isEmptyMarkdownBlockMarker("- [ ] ", ""), true);
  assert.equal(isEmptyMarkdownBlockMarker("> ", ""), true);
  assert.equal(isEmptyMarkdownBlockMarker("- [ ] item", ""), false);
  assert.equal(isEmptyMarkdownBlockMarker("> text", ""), false);
});

test("computeInlineWrapToggle wraps, unwraps outside/inside, and preserves edge spaces", () => {
  // Wrap plain word
  assert.deepEqual(computeInlineWrapToggle("hello world", 6, 11, "**"), {
    from: 6,
    to: 11,
    replacement: "**world**",
    selectionFrom: 8,
    selectionTo: 13,
  });
  // Unwrap markers immediately outside selection
  assert.deepEqual(computeInlineWrapToggle("hello **world**", 8, 13, "**"), {
    from: 6,
    to: 15,
    replacement: "world",
    selectionFrom: 6,
    selectionTo: 11,
  });
  // Unwrap markers included inside selection
  assert.deepEqual(computeInlineWrapToggle("hello **world**", 6, 15, "**"), {
    from: 6,
    to: 15,
    replacement: "world",
    selectionFrom: 6,
    selectionTo: 11,
  });
  // Keep leading/trailing whitespace outside markers
  assert.deepEqual(computeInlineWrapToggle("a word b", 1, 7, "`"), {
    from: 1,
    to: 7,
    replacement: " `word` ",
    selectionFrom: 3,
    selectionTo: 7,
  });
  // Empty selection is a no-op
  assert.equal(computeInlineWrapToggle("hello", 2, 2, "**"), null);
});

test("computeLinkWrap wraps label or URL selections cleanly", () => {
  assert.deepEqual(computeLinkWrap("check docs here", 6, 10), {
    from: 6,
    to: 10,
    replacement: "[docs]()",
    selectionFrom: 13,
    selectionTo: 13,
  });
  assert.deepEqual(computeLinkWrap("https://example.com", 0, 19), {
    from: 0,
    to: 19,
    replacement: "[](https://example.com)",
    selectionFrom: 1,
    selectionTo: 1,
  });
});
