import { createModule, t } from "@directive-run/core";

const listen = (type: string) => ({
  attach: () => {
    const h = () => {};
    window.addEventListener(type, h);
    return () => window.removeEventListener(type, h);
  },
});

// Used outside a sources: map too, so the codemod cannot prove every return is a def.
export const raw = listen("resize");

export const scene = createModule("scene", {
  schema: { facts: { visible: t.boolean() } },
  sources: {
    // TODO(directive-2): sources.hash is not an object literal; wrap it in source() from "@directive-run/core/source" unless it comes from @directive-run/sources or @directive-run/query (already wrapped)
    hash: listen("hashchange"),
  },
});
