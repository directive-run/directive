import { createSystem } from "@directive-run/core";
import { clobberAlertPlugin, clobberLoopPlugin, createAuditLedger, devtoolsPlugin } from "@directive-run/core/plugins";
import { counter } from "./counter";
import { inspect } from "@directive-run/core/inspect";
import { observe } from "@directive-run/core/observe";
import { meta } from "@directive-run/core/meta";

const ledger = createAuditLedger();

export const dev = createSystem({
  module: counter,
  plugins: [devtoolsPlugin()],
  inspect: inspect(),
});

export const guarded = createSystem({
  module: counter,
  plugins: [clobberLoopPlugin(), clobberAlertPlugin(), ledger.plugin],
  inspect: inspect(),
  observe: observe(),
  meta: meta(),
});
