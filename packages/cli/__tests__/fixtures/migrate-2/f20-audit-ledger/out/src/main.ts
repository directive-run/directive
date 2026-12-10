import { createSystem } from "@directive-run/core";
import { inspect } from "@directive-run/core/inspect";
import { meta } from "@directive-run/core/meta";
import { observe } from "@directive-run/core/observe";
import { createAuditLedger } from "@directive-run/core/plugins";
import { counter } from "./counter";

const ledger = createAuditLedger();
const raw = createAuditLedger({ capturePII: true });

export const audited = createSystem({
  module: counter,
  plugins: [ledger.plugin],
  inspect: inspect(),
  observe: observe(),
  meta: meta(),
});

export const unredacted = createSystem({
  module: counter,
  plugins: [raw.plugin],
  inspect: inspect(),
  observe: observe(),
});
