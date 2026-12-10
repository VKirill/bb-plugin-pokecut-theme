// node --experimental-strip-types --test composer-lists.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  findBulletMarkerRanges,
  findOrderedMarkerRanges,
  isEmptyListMarker,
  isListLine,
  listEnterAction,
  listIndentAction,
} from "./composer-lists.ts";

test("decorates leading bullet and hierarchical numbered symbols only (leaves trailing space for caret)", () => {
  const sample = [
    "- first",
    "  - nested",
    "1. one",
    "  1.1. sub",
    "    2.1.3. deep",
    "10. ten",
    "0.5.54 is a version",
    "--flag is not a bullet",
    "```md",
    "- ignored inside fence",
    "1.1. ignored inside fence",
    "```",
    "* star bullet",
  ].join("\n");

  const bullets = findBulletMarkerRanges(sample).map(({ from, to }) => sample.slice(from, to));
  const numbers = findOrderedMarkerRanges(sample).map(({ from, to }) => sample.slice(from, to));
  assert.deepEqual(bullets, ["-", "-", "*"]);
  assert.deepEqual(numbers, ["1.", "1.1.", "2.1.3.", "10."]);
});

test("continues ordered, hierarchical, and bullet lists on newline; outdents or exits on empty item", () => {
  assert.deepEqual(listEnterAction("1. first item", ""), { kind: "continue", nextPrefix: "2. " });
  assert.deepEqual(listEnterAction("  1.1. subitem", ""), { kind: "continue", nextPrefix: "  1.2. " });
  assert.deepEqual(listEnterAction("    2.1.9. deep", ""), { kind: "continue", nextPrefix: "    2.1.10. " });
  assert.deepEqual(listEnterAction("  1.2. ", ""), { kind: "replace", replacement: "2. " });
  assert.deepEqual(listEnterAction("2. ", ""), { kind: "exit" });
  assert.deepEqual(listEnterAction("- bullet item", ""), { kind: "continue", nextPrefix: "- " });
  assert.deepEqual(listEnterAction("  - nested", " tail"), { kind: "continue", nextPrefix: "  - " });
  assert.deepEqual(listEnterAction("  - ", ""), { kind: "replace", replacement: "- " });
  assert.deepEqual(listEnterAction("- ", ""), { kind: "exit" });
  assert.equal(listEnterAction("plain text", ""), null);
});

test("Tab creates hierarchical 1.1. / 2.1. / 1.2. sub-items and Shift+Tab outdents cleanly", () => {
  // 2. after 1. → 1.1.
  assert.deepEqual(listIndentAction("2. ", ["1. First"], "indent"), {
    replaceLen: 3,
    replacement: "  1.1. ",
  });
  // 3. after 2. → 2.1.
  assert.deepEqual(listIndentAction("3. ", ["1. First", "2. Second"], "indent"), {
    replaceLen: 3,
    replacement: "  2.1. ",
  });
  // 2. after 1. and 1.1. → 1.2.
  assert.deepEqual(listIndentAction("2. ", ["1. First", "  1.1. Sub A"], "indent"), {
    replaceLen: 3,
    replacement: "  1.2. ",
  });
  // 1.2. after 1.1. → 1.1.1.
  assert.deepEqual(listIndentAction("  1.2. ", ["1. First", "  1.1. Sub A"], "indent"), {
    replaceLen: 7,
    replacement: "    1.1.1. ",
  });
  // Standalone 2. with no parent → 2.1.
  assert.deepEqual(listIndentAction("2. Solo", [], "indent"), {
    replaceLen: 3,
    replacement: "  2.1. ",
  });
  // Shift+Tab outdent: 1.2. → 2., 2.1.1. → 2.2.
  assert.deepEqual(listIndentAction("  1.2. ", ["1. First", "  1.1. Sub A"], "outdent"), {
    replaceLen: 7,
    replacement: "2. ",
  });
  assert.deepEqual(listIndentAction("    2.1.1. text", [], "outdent"), {
    replaceLen: 11,
    replacement: "  2.2. ",
  });
  // Bullet Tab / Shift+Tab
  assert.deepEqual(listIndentAction("- item", [], "indent"), { replaceLen: 2, replacement: "  - " });
  assert.deepEqual(listIndentAction("  - item", [], "outdent"), { replaceLen: 4, replacement: "- " });
  assert.equal(listIndentAction("- item", [], "outdent"), null);
});

test("detects empty list markers for one-press Backspace and list lines for Tab", () => {
  assert.equal(isEmptyListMarker("- ", ""), true);
  assert.equal(isEmptyListMarker("  3. ", ""), true);
  assert.equal(isEmptyListMarker("  1.1. ", ""), true);
  assert.equal(isEmptyListMarker("- text", ""), false);
  assert.equal(isEmptyListMarker("- ", "after"), false);
  assert.equal(isListLine("1.1. hello"), true);
  assert.equal(isListLine("- hello"), true);
  assert.equal(isListLine("hello"), false);
});
