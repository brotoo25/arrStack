import path from "node:path";

export const rootDir = path.resolve(process.env.ARRSTACK_ROOT ?? process.cwd());
export const stateRootDir = path.resolve(process.env.ARRSTACK_STATE_ROOT ?? rootDir);
export const hostRootDir = path.resolve(process.env.ARRSTACK_HOST_ROOT ?? stateRootDir);

export const stateDir = path.join(stateRootDir, ".arrstack");
export const configDir = path.join(stateDir, "config");
export const dataDir = path.join(stateRootDir, "data");
export const mediaDir = path.join(dataDir, "media");
export const downloadsDir = path.join(dataDir, "downloads");
export const composeFile = path.join(rootDir, "docker", "compose.media.yml");
export const envFile = path.join(stateDir, "arrstack.env");
export const secretsFile = path.join(stateDir, "secrets.json");
export const provisioningFile = path.join(stateDir, "provisioning.json");

export const hostStateDir = path.join(hostRootDir, ".arrstack");
export const hostConfigDir = path.join(hostStateDir, "config");
export const hostDataDir = path.join(hostRootDir, "data");
export const hostMediaDir = path.join(hostDataDir, "media");
export const hostDownloadsDir = path.join(hostDataDir, "downloads");
export const hostEnvFile = path.join(hostStateDir, "arrstack.env");
export const hostSecretsFile = path.join(hostStateDir, "secrets.json");
