// node --experimental-strip-types --test composer-lists.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  findBulletMarkerRanges,
  findOrderedMarkerRanges,
  isEmptyListMarker,
  isListLine,
  listEnterAction,
} from "./composer-lists.ts";

test("decorates leading bullet and numbered markers and skips code fences and decimals", () => {
  const sample = [
    "- first",
    "  - nested",
    "1. one",
    "10. ten",
    "0.5.54 is a version",
    "--flag is not a bullet",
    "```md",
    "- ignored inside fence",
    "1. ignored inside fence",
    "```",
    "* star bullet",
  ].join("\n");

  const bullets = findBulletMarkerRanges(sample).map(({ from, to }) => sample.slice(from, to));
  const numbers = findOrderedMarkerRanges(sample).map(({ from, to }) => sample.slice(from, to));
  assert.deepEqual(bullets, ["- ", "- ", "* "]);
  assert.deepEqual(numbers, ["1. ", "10. "]);
});

test("continues ordered and bullet lists on newline and exits on empty item", () => {
  assert.deepEqual(listEnterAction("1. first item", ""), { kind: "continue", nextPrefix: "2. " });
  assert.deepEqual(listEnterAction("  9. indented", ""), { kind: "continue", nextPrefix: "  10. " });
  assert.deepEqual(listEnterAction("2. ", ""), { kind: "exit" });
  assert.deepEqual(listEnterAction("- bullet item", ""), { kind: "continue", nextPrefix: "- " });
  assert.deepEqual(listEnterAction("  - nested", " tail"), { kind: "continue", nextPrefix: "  - " });
  assert.deepEqual(listEnterAction("- ", ""), { kind: "exit" });
  assert.equal(listEnterAction("plain text", ""), null);
});

test("detects empty list markers for one-press Backspace and list lines for Tab", () => {
  assert.equal(isEmptyListMarker("- ", ""), true);
  assert.equal(isEmptyListMarker("  3. ", ""), true);
  assert.equal(isEmptyListMarker("- text", ""), false);
  assert.equal(isEmptyListMarker("- ", "after"), false);
  assert.equal(isListLine("1. hello"), true);
  assert.equal(isListLine("- hello"), true);
  assert.equal(isListLine("hello"), false);
});
