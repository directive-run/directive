import { createSystem } from "@directive-run/core";
import { scoringModule } from "./scoring.js";

export function createStatwireSystem(options: { debug?: boolean } = {}) {
	const isDev = options.debug === true;
	return createSystem({
		modules: { scoring: scoringModule },
		plugins: [],
	});
}

export const createLite = () => createSystem({ module: scoringModule });
