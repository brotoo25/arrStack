import path from "node:path";

export const rootDir = path.resolve(process.env.ARRSTACK_ROOT ?? process.cwd());
export const stateDir = path.join(rootDir, ".arrstack");
export const configDir = path.join(stateDir, "config");
export const dataDir = path.join(rootDir, "data");
export const mediaDir = path.join(dataDir, "media");
export const downloadsDir = path.join(dataDir, "downloads");
export const composeFile = path.join(rootDir, "docker", "compose.media.yml");
export const envFile = path.join(stateDir, "arrstack.env");
export const secretsFile = path.join(stateDir, "secrets.json");
export const provisioningFile = path.join(stateDir, "provisioning.json");
