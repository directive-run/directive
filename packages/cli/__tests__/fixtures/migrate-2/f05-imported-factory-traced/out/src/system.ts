import { createSystem } from "@directive-run/core";
import { inspect } from "@directive-run/core/inspect";
import { observe } from "@directive-run/core/observe";
import { scoringModule } from "./scoring.js";

export function createStatwireSystem(options: { debug?: boolean } = {}) {
	const isDev = options.debug === true;
	return createSystem({
		modules: { scoring: scoringModule },
		plugins: [],
		inspect: inspect(),
	});
}

export const createLite = () => createSystem({
	module: scoringModule,
	observe: observe(),
});
