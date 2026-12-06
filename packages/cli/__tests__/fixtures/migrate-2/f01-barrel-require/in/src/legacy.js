const { createModule, createSystem } = require("@directive-run/core");
const Directive = require("@directive-run/core");

const m = createModule("m", { schema: { facts: {} } });
const a = createSystem({ module: m, history: true });
const b = Directive.createSystem({ module: m, trace: true });
module.exports = { a, b };
