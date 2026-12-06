// No Directive import in this file at all.
export const meshConfig = {
  schema: "./schema.graphql",
  sources: {
    main: { url: "https://example.com" },
  },
  resolvers: {
    Query: { batch: { size: 5 } },
  },
  events: { click: { patch: { a: 1 } } },
};
