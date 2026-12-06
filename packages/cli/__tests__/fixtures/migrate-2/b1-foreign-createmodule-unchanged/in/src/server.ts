import { t } from "@directive-run/core";
import { createModule } from "./graphql-modules";

export const shape = t.number();
export const api = createModule("api", {
  schema: "./schema.graphql",
  sources: { main: { url: "https://example.com" } },
  resolvers: { Query: { batch: { enabled: true, size: 5 } } },
  constraints: { c: { when: { a: 1 } } },
});
