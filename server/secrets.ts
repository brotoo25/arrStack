import { randomBytes } from "node:crypto";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SERVICE_CATALOG, getLocalServiceUrl, type CredentialStrategy } from "../src/lib/catalog.js";
import {
  configDir,
  dataDir,
  downloadsDir,
  envFile,
  hostConfigDir,
  hostDownloadsDir,
  hostEnvFile,
  hostMediaDir,
  hostSecretsFile,
  mediaDir,
  secretsFile,
  stateDir
} from "./paths.js";
import { envValue, readEnvValues, type EnvValues } from "./env-file.js";
import { applyGeneratedOwnership } from "./ownership.js";

export interface ServiceSecret {
  credentialStrategy: CredentialStrategy;
  username?: string;
  password?: string;
  apiKey?: string;
}

export interface SecretsFile {
  version: 1;
  generatedAt: string;
  stackId: string;
  webhookToken: string;
  admin: {
    username: string;
    password: string;
  };
  services: Record<string, ServiceSecret>;
}

export interface RedactedServiceSecret {
  id: string;
  name: string;
  credentialStrategy: CredentialStrategy;
  username?: string;
  password?: string;
  apiKey?: string;
}

export interface BootstrapState {
  bootstrapped: boolean;
  generatedAt?: string;
  stackId?: string;
  envPath: string;
  secretsPath: string;
  configPath: string;
  mediaPath: string;
  downloadsPath: string;
  admin?: {
    username: string;
    password: string;
  };
  services: RedactedServiceSecret[];
}

export interface AccessState {
  generated: boolean;
  jellyseerr?: {
    serviceId: "jellyseerr";
    serviceName: "Jellyseerr";
    localUrl: string;
    loginProvider: "Jellyfin";
    username: string;
    password: string;
  };
  services: Array<{
    id: string;
    name: string;
    localUrl: string;
    credentialStrategy: CredentialStrategy;
    loginProvider?: "Jellyfin";
    username?: string;
    password?: string;
    apiKey?: string;
  }>;
}

const arrWebLoginServiceIds = new Set(["sonarr", "radarr", "prowlarr"]);

function token(byteLength = 24): string {
  return randomBytes(byteLength).toString("hex");
}

function redact(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  if (value.length <= 10) {
    return "redacted";
  }

  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function buildSecrets(): SecretsFile {
  const services = Object.fromEntries(
    SERVICE_CATALOG.map((service) => {
      const base: ServiceSecret = {
        credentialStrategy: service.credentialStrategy
      };

      if (service.credentialStrategy === "api-key") {
        base.apiKey = token(32);
      }

      if (arrWebLoginServiceIds.has(service.id)) {
        base.username = "admin";
        base.password = token(18);
      }

      if (service.credentialStrategy === "generated-password") {
        base.username = "admin";
        base.password = token(18);
      }

      if (service.credentialStrategy === "first-run") {
        base.username = "arrstack-admin";
        base.password = token(18);
      }

      return [service.id, base];
    })
  );

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    stackId: `arr-${token(6)}`,
    webhookToken: token(32),
    admin: {
      username: "admin",
      password: token(20)
    },
    services
  };
}

function withRequiredServiceSecrets(secrets: SecretsFile): { secrets: SecretsFile; changed: boolean } {
  let changed = false;
  const services = { ...secrets.services };
  let webhookToken = secrets.webhookToken;

  if (!webhookToken) {
    webhookToken = token(32);
    changed = true;
  }

  for (const service of SERVICE_CATALOG) {
    const current = services[service.id] ?? {
      credentialStrategy: service.credentialStrategy
    };
    const next: ServiceSecret = { ...current };

    if (next.credentialStrategy !== service.credentialStrategy) {
      next.credentialStrategy = service.credentialStrategy;
      changed = true;
    }

    if (service.credentialStrategy === "api-key" && !next.apiKey) {
      next.apiKey = token(32);
      changed = true;
    }

    if (arrWebLoginServiceIds.has(service.id)) {
      if (!next.username) {
        next.username = "admin";
        changed = true;
      }

      if (!next.password) {
        next.password = token(18);
        changed = true;
      }
    }

    if (service.credentialStrategy === "generated-password") {
      if (!next.username) {
        next.username = "admin";
        changed = true;
      }

      if (!next.password) {
        next.password = token(18);
        changed = true;
      }
    }

    if (service.credentialStrategy === "first-run") {
      if (!next.username) {
        next.username = "arrstack-admin";
        changed = true;
      }

      if (!next.password) {
        next.password = token(18);
        changed = true;
      }
    }

    services[service.id] = next;
  }

  if (!changed) {
    return { secrets, changed };
  }

  return {
    secrets: {
      ...secrets,
      webhookToken,
      services
    },
    changed
  };
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readSecrets(): Promise<SecretsFile | null> {
  if (!(await exists(secretsFile))) {
    return null;
  }

  return JSON.parse(await readFile(secretsFile, "utf8")) as SecretsFile;
}

function setupEnvValue(existingEnv: EnvValues, key: string, fallback: string): string {
  return envValue(existingEnv[key] ?? fallback);
}

function buildEnv(secrets: SecretsFile, existingEnv: EnvValues = {}): string {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const uid = process.env.ARRSTACK_UID ?? (typeof process.getuid === "function" ? process.getuid() : 1000);
  const gid = process.env.ARRSTACK_GID ?? (typeof process.getgid === "function" ? process.getgid() : 1000);

  const lines = [
    "# Generated by ArrStack. Edit VPN settings here before starting the stack.",
    `ARRSTACK_UID=${envValue(uid)}`,
    `ARRSTACK_GID=${envValue(gid)}`,
    `TZ=${envValue(process.env.TZ || timeZone)}`,
    `CONFIG_ROOT=${envValue(hostConfigDir)}`,
    `MEDIA_ROOT=${envValue(hostMediaDir)}`,
    `DOWNLOADS_ROOT=${envValue(hostDownloadsDir)}`,
    `QBITTORRENT_PORT=8080`,
    `JELLYFIN_PORT=8096`,
    `JELLYSEERR_PORT=5055`,
    `SONARR_PORT=8989`,
    `RADARR_PORT=7878`,
    `PROWLARR_PORT=9696`,
    `FLARESOLVERR_PORT=8191`,
    `BAZARR_PORT=6767`,
    `GLUETUN_CONTROL_PORT=8000`,
    `SONARR_API_KEY=${envValue(secrets.services.sonarr?.apiKey ?? token(32))}`,
    `RADARR_API_KEY=${envValue(secrets.services.radarr?.apiKey ?? token(32))}`,
    `PROWLARR_API_KEY=${envValue(secrets.services.prowlarr?.apiKey ?? token(32))}`,
    `BAZARR_API_KEY=${envValue(secrets.services.bazarr?.apiKey ?? token(32))}`,
    `QBITTORRENT_USERNAME=${envValue(secrets.services.qbittorrent?.username ?? "admin")}`,
    `QBITTORRENT_PASSWORD=${envValue(secrets.services.qbittorrent?.password ?? token(18))}`,
    "",
    "# Required before enabling the VPN/download services.",
    `VPN_SERVICE_PROVIDER=${setupEnvValue(existingEnv, "VPN_SERVICE_PROVIDER", "custom")}`,
    "VPN_TYPE=wireguard",
    `WIREGUARD_PRIVATE_KEY=${setupEnvValue(existingEnv, "WIREGUARD_PRIVATE_KEY", "replace_me")}`,
    `WIREGUARD_CLIENT_PUBLIC_KEY=${setupEnvValue(existingEnv, "WIREGUARD_CLIENT_PUBLIC_KEY", "")}`,
    `WIREGUARD_ADDRESSES=${setupEnvValue(existingEnv, "WIREGUARD_ADDRESSES", "replace_me")}`,
    `WIREGUARD_ENDPOINT_IP=${setupEnvValue(existingEnv, "WIREGUARD_ENDPOINT_IP", "replace_me")}`,
    `WIREGUARD_ENDPOINT_PORT=${setupEnvValue(existingEnv, "WIREGUARD_ENDPOINT_PORT", "51820")}`,
    `WIREGUARD_PUBLIC_KEY=${setupEnvValue(existingEnv, "WIREGUARD_PUBLIC_KEY", "replace_me")}`,
    `WIREGUARD_PRESHARED_KEY=${setupEnvValue(existingEnv, "WIREGUARD_PRESHARED_KEY", "")}`,
    `SERVER_COUNTRIES=${setupEnvValue(existingEnv, "SERVER_COUNTRIES", "")}`,
    ""
  ];

  return lines.join(os.EOL);
}

function toRedactedState(secrets: SecretsFile | null): BootstrapState {
  return {
    bootstrapped: Boolean(secrets),
    generatedAt: secrets?.generatedAt,
    stackId: secrets?.stackId,
    envPath: hostEnvFile,
    secretsPath: hostSecretsFile,
    configPath: hostConfigDir,
    mediaPath: hostMediaDir,
    downloadsPath: hostDownloadsDir,
    admin: secrets
      ? {
          username: secrets.admin.username,
          password: redact(secrets.admin.password) ?? "redacted"
        }
      : undefined,
    services: SERVICE_CATALOG.map((service) => {
      const serviceSecret = secrets?.services[service.id];

      return {
        id: service.id,
        name: service.name,
        credentialStrategy: service.credentialStrategy,
        username: serviceSecret?.username,
        password: redact(serviceSecret?.password),
        apiKey: redact(serviceSecret?.apiKey)
      };
    })
  };
}

export async function getBootstrapState(): Promise<BootstrapState> {
  return toRedactedState(await readSecrets());
}

export async function getAccessState(): Promise<AccessState> {
  const secrets = await readSecrets();
  const jellyfin = secrets?.services.jellyfin;

  if (!secrets) {
    return { generated: false, services: [] };
  }

  const services = SERVICE_CATALOG.map((service) => {
    const serviceSecret = secrets.services[service.id];

    if (service.id === "jellyseerr" && jellyfin?.username && jellyfin.password) {
      return {
        id: service.id,
        name: service.name,
        localUrl: getLocalServiceUrl(service),
        credentialStrategy: service.credentialStrategy,
        loginProvider: "Jellyfin" as const,
        username: jellyfin.username,
        password: jellyfin.password
      };
    }

    return {
      id: service.id,
      name: service.name,
      localUrl: getLocalServiceUrl(service),
      credentialStrategy: service.credentialStrategy,
      username: serviceSecret?.username,
      password: serviceSecret?.password,
      apiKey: serviceSecret?.apiKey
    };
  });

  if (!jellyfin?.username || !jellyfin.password) {
    return { generated: true, services };
  }

  return {
    generated: true,
    jellyseerr: {
      serviceId: "jellyseerr",
      serviceName: "Jellyseerr",
      localUrl: "http://127.0.0.1:5055/",
      loginProvider: "Jellyfin",
      username: jellyfin.username,
      password: jellyfin.password
    },
    services
  };
}

export async function ensureBootstrapState(): Promise<BootstrapState> {
  const moviesDir = path.join(mediaDir, "Movies");
  const tvDir = path.join(mediaDir, "TV");
  const completeDownloadsDir = path.join(downloadsDir, "complete");
  const incompleteDownloadsDir = path.join(downloadsDir, "incomplete");

  await mkdir(stateDir, { recursive: true });
  await mkdir(configDir, { recursive: true });
  await mkdir(moviesDir, { recursive: true });
  await mkdir(tvDir, { recursive: true });
  await mkdir(completeDownloadsDir, { recursive: true });
  await mkdir(incompleteDownloadsDir, { recursive: true });
  await applyGeneratedOwnership([
    stateDir,
    configDir,
    dataDir,
    mediaDir,
    moviesDir,
    tvDir,
    downloadsDir,
    completeDownloadsDir,
    incompleteDownloadsDir
  ]);

  const existing = await readSecrets();
  const normalized = existing ? withRequiredServiceSecrets(existing) : { secrets: buildSecrets(), changed: true };
  const secrets = normalized.secrets;

  if (!existing || normalized.changed) {
    await writeFile(secretsFile, `${JSON.stringify(secrets, null, 2)}\n`, {
      mode: 0o600
    });
  }

  await writeFile(envFile, buildEnv(secrets, await readEnvValues()), { mode: 0o600 });
  await applyGeneratedOwnership([secretsFile, envFile]);

  return toRedactedState(secrets);
}

export async function getSecrets(): Promise<SecretsFile | null> {
  return readSecrets();
}

export async function requireSecrets(): Promise<SecretsFile> {
  const secrets = await readSecrets();

  if (!secrets) {
    await ensureBootstrapState();
  }

  const latest = await readSecrets();

  if (!latest) {
    throw new Error("ArrStack secrets are not available.");
  }

  const normalized = withRequiredServiceSecrets(latest);

  if (normalized.changed) {
    await writeFile(secretsFile, `${JSON.stringify(normalized.secrets, null, 2)}\n`, {
      mode: 0o600
    });
    await writeFile(envFile, buildEnv(normalized.secrets, await readEnvValues()), { mode: 0o600 });
    await applyGeneratedOwnership([secretsFile, envFile]);
  }

  return normalized.secrets;
}

export async function getServiceApiKey(serviceId: string): Promise<string | undefined> {
  const secrets = await readSecrets();
  return secrets?.services[serviceId]?.apiKey;
}
