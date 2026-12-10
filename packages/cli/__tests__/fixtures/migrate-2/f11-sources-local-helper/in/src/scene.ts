import { createModule, type SourcePublish, t } from "@directive-run/core";
import { exitProgress } from "./timeline";

// a DOM listener as a source: attached on start, removed on stop
const listen = (target: EventTarget, type: string, on: (publish: SourcePublish, e: Event) => void, opts?: AddEventListenerOptions) => ({
  attach: (publish: SourcePublish) => {
    const handler = (e: Event) => on(publish, e);
    target.addEventListener(type, handler, opts);
    return () => target.removeEventListener(type, handler);
  },
});

function poll(ms: number) {
  if (ms <= 0) return { attach: () => () => {} };
  return {
    attach: (publish: SourcePublish) => {
      const id = setInterval(() => publish("tick"), ms);
      return () => clearInterval(id);
    },
  };
}

export const scene = createModule("scene", {
  schema: { facts: { visible: t.boolean() } },
  sources: {
    hash: listen(window, "hashchange", (publish) => publish("routeChanged")),
    visibility: listen(document, "visibilitychange", (publish) => publish("tabVisibility", { visible: !document.hidden })),
    scroll: listen(window, "scroll", (publish) => publish("scrolled", { exit: exitProgress() }), { passive: true }),
    clock: poll(1000),
  },
});
