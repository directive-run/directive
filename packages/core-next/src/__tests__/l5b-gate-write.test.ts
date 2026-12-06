import * as core from "../api/core.js";
import { t } from "../api/schema-builders.js";
import { gateWriteCases } from "./l5b-gate-write.cases.js";
import { createSystem } from "./with-features.js";

gateWriteCases({ ...core, createSystem, t }, "development");
