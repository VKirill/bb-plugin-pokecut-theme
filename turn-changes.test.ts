// node --experimental-strip-types --test turn-changes.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { addChanges, diffStats, topFiles, type FileChange } from "./turn-changes.ts";

test("diffStats counts added and removed lines without headers", () => {
  const diff = ["--- a/file.ts", "+++ b/file.ts", "@@ -1,2 +1,3 @@", " same", "-old", "+new1", "+new2"].join("\n");
  assert.deepEqual(diffStats(diff), { added: 2, removed: 1 });
});

test("addChanges accumulates per workspace-relative file and skips outside paths", () => {
  const files = new Map<string, FileChange>();
  addChanges(
    files,
    [
      { path: "/repo/src/a.ts", diff: "+one\n-two" },
      { path: "/repo/src/a.ts", diff: "+three" },
      { path: "/outside/secret.txt", diff: "+nope" },
    ],
    "/repo",
  );
  assert.deepEqual([...files.values()], [{ path: "src/a.ts", added: 2, removed: 1 }]);
});

test("topFiles orders most-changed first and reports overflow count", () => {
  const res = topFiles(
    [
      { path: "small.ts", added: 1, removed: 0 },
      { path: "big.ts", added: 10, removed: 5 },
      { path: "mid.ts", added: 4, removed: 2 },
      { path: "tiny.ts", added: 1, removed: 0 },
    ],
    2,
  );
  assert.deepEqual(
    res.shown.map((f) => f.path),
    ["big.ts", "mid.ts"],
  );
  assert.equal(res.more, 2);
});
