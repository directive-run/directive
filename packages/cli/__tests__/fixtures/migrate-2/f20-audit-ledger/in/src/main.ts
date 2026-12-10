import { createSystem } from "@directive-run/core";
import { createAuditLedger } from "@directive-run/core/plugins";
import { counter } from "./counter";

const ledger = createAuditLedger();
const raw = createAuditLedger({ capturePII: true });

export const audited = createSystem({ module: counter, plugins: [ledger.plugin] });

export const unredacted = createSystem({
  module: counter,
  plugins: [raw.plugin],
});
