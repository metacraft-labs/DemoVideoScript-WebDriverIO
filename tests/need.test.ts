// The arm tells the binding which roles a request is about, so a binding that
// draws parts of the page in separate frames (the VS Code panels' webviews)
// can read only the frames that hold them. Driven over the protocol through
// main.ts, against tests/support/need-binding.ts, which records each `need`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const root = new URL("..", import.meta.url).pathname;

async function session(
  env: Record<string, string>,
  calls: object[],
): Promise<{ replies: any[]; needs: any[] }> {
  const dir = mkdtempSync(join(tmpdir(), "dvs-wd-need-"));
  const log = join(dir, "need.log");
  try {
    const arm = spawn(
      "node",
      [
        join(root, "src/main.ts"),
        "--binding",
        join(root, "tests/support/need-binding.ts"),
      ],
      {
        env: { ...process.env, ...env, DVS_TEST_NEED_LOG: log },
        stdio: ["pipe", "pipe", "inherit"],
      },
    );
    const lines = createInterface({ input: arm.stdout })[
      Symbol.asyncIterator
    ]();
    const replies: any[] = [];
    let id = 0;
    for (const c of [{ call: "stage", use: "open", with: {} }, ...calls]) {
      arm.stdin.write(JSON.stringify({ id: ++id, ...c }) + "\n");
      replies.push(JSON.parse((await lines.next()).value as string));
    }
    arm.stdin.end();
    await new Promise((r) => arm.on("exit", r));
    const needs = readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    return { replies: replies.slice(1), needs };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const vars = { segments: [{ role: "variables", keys: {} }] };

test("a locate, a child locate and a read each pass the roles they resolve through", async () => {
  const { replies, needs } = await session({}, [
    { call: "locate", locator: vars },
    {
      call: "locate",
      locator: {
        parent: "i1",
        segments: [{ role: "variable", keys: {}, ordinal: 2 }],
      },
    },
    { call: "read", instance: "i2", properties: ["name"] },
    { call: "locate", locator: { segments: [{ focused: true }] } },
  ]);
  assert.equal(replies[0].outcome, "one", JSON.stringify(replies[0]));
  assert.equal(replies[1].outcome, "one", JSON.stringify(replies[1]));
  assert.deepEqual(replies[2].values, { name: "b" });
  assert.deepEqual(needs.slice(0, 3), [
    { roles: ["variables"] },
    { roles: ["variables", "variable"] },
    { roles: ["variables", "variable"] },
  ]);
  // `focused` can be anywhere: the binding is not told to narrow
  assert.equal(needs[3], null);
});

test("a narrowed read that misses is checked against a full read before 'none' or 'gone'", async () => {
  const { replies, needs } = await session({ DVS_TEST_STALE_SCOPE: "1" }, [
    {
      call: "locate",
      locator: {
        segments: [
          { role: "variables", keys: {} },
          { role: "variable", keys: { name: "a" } },
        ],
      },
    },
    { call: "read", instance: "i1", properties: ["name"] },
  ]);
  assert.equal(replies[0].outcome, "one", JSON.stringify(replies[0]));
  assert.deepEqual(replies[1].values, { name: "a" });
  assert.deepEqual(needs, [
    { roles: ["variables", "variable"] },
    null,
    { roles: ["variables", "variable"] },
    null,
  ]);
});
