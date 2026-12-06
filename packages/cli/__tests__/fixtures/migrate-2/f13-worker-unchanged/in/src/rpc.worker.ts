import { handleWorkerMessages, registerWorkerModule } from "./rpc";

registerWorkerModule("math", { schema: {}, derive: { x: { compute: {} } } });
handleWorkerMessages();
