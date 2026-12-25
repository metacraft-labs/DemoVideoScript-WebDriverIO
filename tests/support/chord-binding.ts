// A binding for a page that lists the keys pressed (chord-page.html), and
// counts the WebDriver action sequences the arm performs: a multi-key chord
// must reach the page as ONE sequence, typed back to back. The count is the
// one stand-in, and why it is not a mock: a view of the real session that
// counts its `performActions` calls and passes every call through; the
// page, the browser and the input are real.
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import type { Binding } from "../../src/arm.ts";

let performs = 0;

const binding: Binding = {
  name: "chord",
  roles: {},
  async stage(ctx, use) {
    if (use !== "launch-chord") throw new Error(`no stage procedure '${use}'`);
    await ctx.open(
      pathToFileURL(join(import.meta.dirname, "chord-page.html")).href,
    );
    // The session's own object refuses a new property, so the arm is
    // handed a view of it that counts the calls and forwards everything.
    const b: any = ctx.browser!;
    ctx.browser = new Proxy(b, {
      get(target, prop, view) {
        // an action sequence built on the view performs through it
        if (prop === "action") return target.action.bind(view);
        if (prop === "performActions") {
          return (...args: unknown[]) => {
            performs++;
            return target.performActions(...args);
          };
        }
        const v = Reflect.get(target, prop, target);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
  },
  async surface(ctx) {
    const text = await ctx.browser!.execute(
      () => document.getElementById("text")!.textContent,
    );
    return {
      role: "screen",
      keys: [],
      props: { text, performs },
      x: 0,
      y: 0,
      w: 100,
      h: 20,
      visible: true,
      children: [],
    };
  },
  async condition() {
    return undefined;
  },
  async resolveChord() {
    return null;
  },
};

export default binding;
