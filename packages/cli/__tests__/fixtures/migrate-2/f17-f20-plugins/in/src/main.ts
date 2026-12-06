import { createSystem } from "@directive-run/core";
import { clobberAlertPlugin, clobberLoopPlugin, createAuditLedger, devtoolsPlugin } from "@directive-run/core/plugins";
import { counter } from "./counter";

const ledger = createAuditLedger();

export const dev = createSystem({
  module: counter,
  plugins: [devtoolsPlugin()],
});

export const guarded = createSystem({
  module: counter,
  plugins: [clobberLoopPlugin(), clobberAlertPlugin(), ledger.plugin],
});
