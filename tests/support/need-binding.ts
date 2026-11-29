// A binding that records the `need` each surface read is given, for the test
// that the arm passes a request's roles (tests/need.test.ts). No browser: the
// stage hands the arm a placeholder, since nothing here sends input. With
// DVS_TEST_STALE_SCOPE=1 a narrowed read leaves out the variables, the way a
// binding whose idea of where a role is drawn is out of date would.
import { appendFileSync } from "node:fs";
import type { Binding } from "../../src/arm.ts";
import type { SurfaceNode } from "../../src/surface.ts";

const node = (
  role: string,
  keys: Array<[string, string]>,
  children: SurfaceNode[] = [],
): SurfaceNode => ({
  role,
  keys,
  props: { name: keys[0]?.[1] ?? "" },
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  visible: true,
  children,
});

const binding: Binding = {
  name: "need recorder",
  roles: {},
  async stage(ctx) {
    ctx.browser = {
      deleteSession: async () => {},
    } as unknown as WebdriverIO.Browser;
  },
  async surface(_ctx, need) {
    appendFileSync(
      process.env.DVS_TEST_NEED_LOG!,
      JSON.stringify(need ?? null) + "\n",
    );
    const variables = node(
      "variables",
      [],
      [node("variable", [["name", "a"]]), node("variable", [["name", "b"]])],
    );
    const kids = [
      node("editor", [], [node("line", [["number", "1"]])]),
      node("call-trace", [], [node("call", [["name", "main"]])]),
    ];
    if (!(need && process.env.DVS_TEST_STALE_SCOPE === "1"))
      kids.push(variables);
    return node("window", [], kids);
  },
  async condition() {
    return undefined;
  },
  async resolveChord() {
    return null;
  },
};

export default binding;
