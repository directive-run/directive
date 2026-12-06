import { createLite, createStatwireSystem } from "./system.js";

export async function stuck() {
	const system = createStatwireSystem();
	const insp = system.inspect();
	const lite = createLite();
	lite.observe(() => {});
	return insp;
}
