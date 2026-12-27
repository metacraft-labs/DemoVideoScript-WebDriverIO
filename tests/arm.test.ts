// The arm through the real runner, against the conformance application's web
// build in a real browser driven over WebDriver: recordings, target picking
// (hit), settle detection, and the generated protocol types. No stand-ins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const dvs = process.env.DVS_BIN!;
const dvsRoot = process.env.DVS_ROOT!;
const pack = join(dvsRoot, "conformance/pack/notes-app.pack.yaml");
const scenarios = join(dvsRoot, "conformance/scenarios");
const arm = `cmd:node ${join(root, "src/main.ts")} --binding ${join(root, "conformance/notes-binding.ts")}`;

function run(args: string[]) {
  return spawnSync(dvs, args, { encoding: "utf8", timeout: 600_000 });
}

test(
  "a realistic run records a playable video and a still per step",
  { timeout: 600_000 },
  () => {
    const dir = mkdtempSync(join(tmpdir(), "dvs-wd-rec-"));
    try {
      const r = run([
        "run",
        join(scenarios, "drag-to-reorder.yaml"),
        "--pack",
        pack,
        "--backend",
        arm,
        "--mode",
        "realistic",
        "--record",
        "always",
        "--out",
        dir,
      ]);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const video = join(dir, "session.mkv");
      assert.ok(statSync(video).size > 2_000, "the video has frames");
      // a Matroska file starts with the EBML magic
      assert.deepEqual(
        [...readFileSync(video).subarray(0, 4)],
        [0x1a, 0x45, 0xdf, 0xa3],
      );
      // lossless RGB: the screenshots as they were, for the one final encode
      const probe = spawnSync(
        (process.env.FFMPEG_BIN ?? "ffmpeg").replace(/ffmpeg$/, "ffprobe"),
        [
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=codec_name,pix_fmt",
          "-of",
          "csv=p=0",
          video,
        ],
        { encoding: "utf8" },
      );
      assert.equal(probe.stdout.trim(), "h264,gbrp");
      const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
      assert.equal(m.outcome, "passed");
      assert.deepEqual(m.media, [video]);
      for (const s of m.steps) {
        const png = join(dir, "steps", `${s.index}-${s.kind}.png`);
        assert.ok(existsSync(png), png);
        assert.deepEqual(
          [...readFileSync(png).subarray(1, 4)],
          [0x50, 0x4e, 0x47],
        ); // "PNG"
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test(
  "hit names the page object under a point by its semantic locator",
  { timeout: 180_000 },
  async () => {
    const { spawn } = await import("node:child_process");
    const { createInterface } = await import("node:readline");
    const p = spawn(
      "node",
      [
        join(root, "src/main.ts"),
        "--binding",
        join(root, "conformance/notes-binding.ts"),
      ],
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    const lines = createInterface({ input: p.stdout! })[Symbol.asyncIterator]();
    let id = 0;
    async function call(req: Record<string, unknown>): Promise<any> {
      p.stdin!.write(JSON.stringify({ ...req, id: ++id }) + "\n");
      const next = await Promise.race([
        lines.next(),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`no answer to ${req.call} within 60 s`)),
            60_000,
          ).unref(),
        ),
      ]);
      const res = JSON.parse(String(next.value));
      assert.equal(res.id, id);
      assert.equal(res.ok, true, JSON.stringify(res));
      return res;
    }
    try {
      await call({ call: "hello", protocol: 1 });
      await call({
        call: "stage",
        use: "seed-notes",
        with: {
          fixture: join(dvsRoot, "conformance/fixtures/three-notes.json"),
          $base: ".",
        },
      });
      await call({ call: "stage", use: "launch-app", with: { $base: "." } });
      await call({ call: "end-stage" });
      const loc = await call({
        call: "locate",
        locator: {
          segments: [
            { role: "note-list" },
            { role: "note", keys: { title: "Groceries" } },
          ],
        },
      });
      const g = (
        await call({
          call: "read",
          instance: loc.instance,
          properties: ["geometry"],
        })
      ).values.geometry;
      const h = await call({ call: "hit", x: g.x + g.w / 2, y: g.y + g.h / 2 });
      assert.equal(h.locator, 'note-list/note[title="Groceries"]');
      const amb = await call({
        call: "locate",
        locator: { segments: [{ role: "note-list" }, { role: "note" }] },
      });
      assert.equal(amb.outcome, "ambiguous");
      assert.deepEqual(amb.candidates.sort(), [
        'note[title="Groceries"]',
        'note[title="Recipes"]',
        'note[title="Taxes"]',
      ]);
      const none = await call({
        call: "locate",
        locator: {
          segments: [
            { role: "note-list" },
            { role: "note", keys: { title: "Nothing" } },
          ],
        },
      });
      assert.equal(none.outcome, "none");
      const outside = await call({ call: "hit", x: -5, y: -5 });
      assert.equal(outside.locator, null);
      await call({ call: "shutdown" });
    } finally {
      p.kill();
      p.stdout!.destroy();
    }
  },
);

test(
  "settled waits for the last of several redraw bursts",
  { timeout: 300_000 },
  () => {
    const slowArm = `cmd:node ${join(root, "src/main.ts")} --binding ${join(root, "tests/support/slow-binding.ts")}`;
    for (let i = 0; i < 3; i++) {
      const r = run([
        "run",
        join(root, "tests/scenarios/slow-redraw.yaml"),
        "--pack",
        join(root, "tests/support/slow.pack.yaml"),
        "--backend",
        slowArm,
        "--record",
        "off",
      ]);
      assert.equal(r.status, 0, r.stdout + r.stderr);
    }
  },
);

test(
  "the protocol types are the schema's: a changed schema makes them stale",
  { timeout: 60_000 },
  () => {
    const schema = JSON.parse(
      readFileSync(
        join(dvsRoot, "schemas/v1/backend-protocol.schema.json"),
        "utf8",
      ),
    );
    execFileSync(
      "node",
      [
        join(root, "scripts/gen-protocol-types.ts"),
        join(dvsRoot, "schemas/v1/backend-protocol.schema.json"),
        "--check",
      ],
      { cwd: root },
    );
    schema.$defs["response-await"].properties.extra = { type: "string" };
    const dir = mkdtempSync(join(tmpdir(), "dvs-wd-schema-"));
    try {
      const changed = join(dir, "s.json");
      writeFileSync(changed, JSON.stringify(schema));
      const r = spawnSync(
        "node",
        [join(root, "scripts/gen-protocol-types.ts"), changed, "--check"],
        { cwd: root, encoding: "utf8" },
      );
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /stale/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

// The arm on its own, over its protocol: a recording is encoded while it
// runs, so stopping it only finishes the file. When the whole run's
// screenshots were encoded at the stop, a long run's stop outlasted the
// runner's limit for the call and the video was cut short.
test(
  "a recording is encoded while it runs, and the video is as long as the recording",
  { timeout: 300_000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "dvs-wd-stream-"));
    const p = spawn(
      "node",
      [
        join(root, "src/main.ts"),
        "--binding",
        join(root, "conformance/notes-binding.ts"),
      ],
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    const replies = new Map<number, (r: any) => void>();
    createInterface({ input: p.stdout! }).on("line", (l) => {
      const r = JSON.parse(l);
      replies.get(r.id)?.(r);
    });
    let id = 0;
    const call = (req: Record<string, unknown>): Promise<any> =>
      new Promise((resolve, reject) => {
        const n = ++id;
        replies.set(n, (r) =>
          r.ok ? resolve(r) : reject(new Error(JSON.stringify(r.error))),
        );
        p.stdin!.write(JSON.stringify({ ...req, id: n }) + "\n");
      });
    try {
      await call({ call: "hello" });
      await call({
        call: "stage",
        use: "seed-notes",
        with: {
          fixture: join(dvsRoot, "conformance/fixtures/three-notes.json"),
        },
      });
      await call({ call: "stage", use: "launch-app", with: {} });
      await call({ call: "record", op: "start", dir });
      const started = Date.now();
      await new Promise((r) => setTimeout(r, 8_000));
      // the frames so far are in the file already
      const video = join(dir, "session.mkv");
      assert.ok(
        existsSync(video) && statSync(video).size > 1_000,
        "nothing encoded while recording",
      );
      const stopping = Date.now();
      const stop = await call({ call: "record", op: "stop", dir });
      assert.deepEqual(stop.files, [video]);
      const probe = spawnSync(
        (process.env.FFMPEG_BIN ?? "ffmpeg").replace(/ffmpeg$/, "ffprobe"),
        [
          "-v",
          "error",
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=codec_name,pix_fmt:format=duration",
          "-of",
          "csv=p=0",
          video,
        ],
        { encoding: "utf8" },
      );
      const [stream, duration] = probe.stdout.trim().split("\n");
      assert.equal(stream, "h264,gbrp");
      // as long as the recording, give or take its first screenshot and a frame
      const ms = Number(duration) * 1000;
      const wall = stopping - started;
      assert.ok(
        ms >= wall - 1_000 && ms <= wall + 1_000,
        `the video is ${ms} ms, the recording ${wall} ms`,
      );
      await call({ call: "shutdown" });
    } finally {
      p.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

// A page that keeps redrawing for 7 s after a key, longer than the settle
// timeout after an input: the arm reports it still changing (progress), so
// the runner waits on and the step passes. Without the report the settle
// fails at its timeout ("did not settle").
test(
  "a page still redrawing past the settle timeout is waited for, not failed",
  { timeout: 300_000 },
  () => {
    const slowArm = `cmd:node ${join(root, "src/main.ts")} --binding ${join(root, "tests/support/slow-binding.ts")}`;
    const r = run([
      "run",
      join(root, "tests/scenarios/slow-settle.yaml"),
      "--pack",
      join(root, "tests/support/slow.pack.yaml"),
      "--backend",
      slowArm,
      "--record",
      "off",
    ]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  },
);

// At the runner's settle cap the step fails, and says why: the arm's reason
// (the page was still changing, and how recently) is in the failure.
test(
  "a page still redrawing at the settle cap fails with the arm's reason",
  { timeout: 300_000 },
  () => {
    const slowArm = `cmd:node ${join(root, "src/main.ts")} --binding ${join(root, "tests/support/slow-binding.ts")}`;
    const r = run([
      "run",
      join(root, "tests/scenarios/slow-settle.yaml"),
      "--pack",
      join(root, "tests/support/slow.pack.yaml"),
      "--backend",
      slowArm,
      "--record",
      "off",
      "--settle-cap",
      "3000",
    ]);
    assert.notEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(
      r.stdout + r.stderr,
      /the page was still changing: it last changed \d+ ms before the wait ended/,
    );
  },
);

// A chord of several keys is typed back to back: one action sequence, so an
// application that leaves its chord mode after a pause (VS Code, after 5 s)
// gets every key while it waits. One round trip per key put seconds between
// them in a realistic run, whose screen capture keeps the session busy.
test(
  "a multi-key chord reaches the page as one burst of keys",
  { timeout: 300_000 },
  () => {
    const chordArm = `cmd:node ${join(root, "src/main.ts")} --binding ${join(root, "tests/support/chord-binding.ts")}`;
    const r = run([
      "run",
      join(root, "tests/scenarios/chord-burst.yaml"),
      "--pack",
      join(root, "tests/support/chord.pack.yaml"),
      "--backend",
      chordArm,
      "--record",
      "off",
    ]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  },
);
