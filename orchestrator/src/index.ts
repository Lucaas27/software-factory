import { loadConfig } from "./config";

// The orchestrator's entry point. Milestone 2 adds the issue source and the claim loop.
const config = loadConfig();
console.log(JSON.stringify({ event: "start", placement: config.placement, controlRepo: config.controlRepo }));
