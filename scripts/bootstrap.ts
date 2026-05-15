import { ensureBootstrapState } from "../server/secrets.js";

const state = await ensureBootstrapState();

console.log(`ArrStack bootstrap complete: ${state.stackId}`);
console.log(`Environment: ${state.envPath}`);
console.log(`Secrets: ${state.secretsPath}`);
console.log(`Media root: ${state.mediaPath}`);
