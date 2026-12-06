const { createModule, createSystem } = require("@directive-run/core");
const Directive = require("@directive-run/core");
const { history } = require("@directive-run/core/history");
const { trace } = require("@directive-run/core/trace");

const m = createModule("m", { schema: { facts: {} } });
const a = createSystem({ module: m, history: history() });
const b = Directive.createSystem({ module: m, trace: trace() });
module.exports = { a, b };
