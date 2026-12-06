import { createModule, createSystem } from "@directive-run/core";
import { counter } from "./counter";

const isDev = process.env.NODE_ENV !== "production";

export const system = createSystem({
  module: counter,
  history: isDev,
});
