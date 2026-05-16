import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  composeFile,
  configDir,
  downloadsDir,
  envFile,
  mediaDir,
  provisioningFile,
  rootDir,
  stateDir
} from "./paths.js";
import { requireSecrets, type SecretsFile } from "./secrets.js";
import { applyGeneratedOwnership } from "./ownership.js";
import { arrstackBrowserUrl, serviceUrl } from "./service-urls.js";

const execFileAsync = promisify(execFile);
const jellyfinInternalHost = "jellyfin";
const jellyfinExternalUrl = `${arrstackBrowserUrl()}/jellyfin-handoff`;

type ProvisionStatus = "idle" | "running" | "ready" | "failed";
type ProvisionStepStatus = "pending" | "running" | "configured" | "skipped" | "failed";
type ArrServiceId = "sonarr" | "radarr" | "prowlarr";

export interface ProvisionStep {
  id: string;
  label: string;
  serviceIds: string[];
  status: ProvisionStepStatus;
  message?: string;
  updatedAt?: string;
}

export interface ProvisioningState {
  status: ProvisionStatus;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  steps: ProvisionStep[];
}

interface ArrField {
  name?: string;
  value?: unknown;
  selectOptions?: Array<{ value?: unknown; name?: string }>;
  [key: string]: unknown;
}

interface ArrResource {
  id?: number;
  name?: string;
  definitionName?: string;
  implementation?: string;
  configContract?: string;
  protocol?: string;
  fields?: ArrField[];
  [key: string]: unknown;
}

interface ArrHostConfig {
  id?: number;
  [key: string]: unknown;
}

interface JellyfinAuth {
  AccessToken?: string;
  User?: {
    Id?: string;
    ServerId?: string;
    Name?: string;
  };
}

interface JellyfinKey {
  AppName?: string;
  AccessToken?: string;
  DateCreated?: string;
}

interface JellyfinApiKeys {
  arrstack: string;
  jellyseerr: string;
}

interface JellyfinLibrary {
  Name?: string;
  Id?: string;
  CollectionType?: string;
  Locations?: string[];
}

interface JellyseerrArrSetting {
  id?: number;
  name?: string;
  hostname?: string;
  isDefault?: boolean;
}

interface JellyseerrJellyfinSetting {
  ip?: string;
  port?: number;
  useSsl?: boolean;
  urlBase?: string;
  externalHostname?: string;
  jellyfinForgotPasswordUrl?: string;
  apiKey?: string;
}

interface BazarrLanguage {
  code2?: string;
  enabled?: boolean;
}

interface BazarrLanguageProfile {
  profileId?: number;
  name?: string;
  items?: Array<{ language?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

interface BazarrSettings {
  general?: {
    enabled_providers?: unknown;
    movie_default_profile?: string | number;
    serie_default_profile?: string | number;
  };
}

interface ProwlarrIndexerPreset {
  definitionFile: string;
  name: string;
}

interface ProwlarrAppProfile {
  id?: number;
}

interface ProwlarrIndexerProxy {
  id?: number;
  name?: string;
  implementation?: string;
}

interface ProwlarrTag {
  id?: number;
  label?: string;
}

const defaultProwlarrIndexerPresets: ProwlarrIndexerPreset[] = [
  {
    definitionFile: "bitsearch",
    name: "BitSearch"
  },
  {
    definitionFile: "eztv",
    name: "EZTV"
  },
  {
    definitionFile: "idope",
    name: "iDope"
  },
  {
    definitionFile: "kickasstorrents-ws",
    name: "kickasstorrents.ws"
  },
  {
    definitionFile: "limetorrents",
    name: "LimeTorrents"
  },
  {
    definitionFile: "thepiratebay",
    name: "The Pirate Bay"
  },
  {
    definitionFile: "torrentdownload",
    name: "TorrentDownload"
  },
  {
    definitionFile: "torrentgalaxyclone",
    name: "TorrentGalaxyClone"
  },
  {
    definitionFile: "uindex",
    name: "Uindex"
  },
  {
    definitionFile: "yts",
    name: "YTS"
  }
];

const prowlarrFlareSolverrProxyName = "ArrStack FlareSolverr";
const prowlarrFlareSolverrTagLabel = "arrstack-flaresolverr";
const legacyArrStackProwlarrIndexerNames = ["ArrStack Internet Archive", "ArrStack LinuxTracker"];

const stepsTemplate: ProvisionStep[] = [
  {
    id: "seed-config",
    label: "Seed service credentials",
    serviceIds: ["sonarr", "radarr", "prowlarr", "bazarr"],
    status: "pending"
  },
  {
    id: "wait-services",
    label: "Wait for local APIs",
    serviceIds: [
      "gluetun",
      "qbittorrent",
      "sonarr",
      "radarr",
      "prowlarr",
      "flaresolverr",
      "bazarr",
      "jellyfin",
      "jellyseerr"
    ],
    status: "pending"
  },
  {
    id: "qbittorrent",
    label: "Configure qBittorrent",
    serviceIds: ["qbittorrent"],
    status: "pending"
  },
  {
    id: "arr-apps",
    label: "Configure Sonarr and Radarr",
    serviceIds: ["sonarr", "radarr", "qbittorrent"],
    status: "pending"
  },
  {
    id: "prowlarr",
    label: "Connect Prowlarr",
    serviceIds: ["prowlarr", "flaresolverr", "sonarr", "radarr"],
    status: "pending"
  },
  {
    id: "bazarr",
    label: "Connect Bazarr",
    serviceIds: ["bazarr", "sonarr", "radarr"],
    status: "pending"
  },
  {
    id: "jellyfin",
    label: "Initialize Jellyfin",
    serviceIds: ["jellyfin"],
    status: "pending"
  },
  {
    id: "jellyseerr",
    label: "Initialize Jellyseerr",
    serviceIds: ["jellyseerr", "jellyfin", "sonarr", "radarr"],
    status: "pending"
  }
];

let activeProvisioning: Promise<ProvisioningState> | undefined;

function cloneTemplate(): ProvisionStep[] {
  return stepsTemplate.map((step) => ({ ...step }));
}

function now(): string {
  return new Date().toISOString();
}

async function writeState(state: ProvisioningState): Promise<void> {
  await mkdir(stateDir, { recursive: true });
  await writeFile(provisioningFile, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  await applyGeneratedOwnership([stateDir, provisioningFile]);
}

export async function getProvisioningState(): Promise<ProvisioningState> {
  try {
    return JSON.parse(await readFile(provisioningFile, "utf8")) as ProvisioningState;
  } catch {
    return {
      status: "idle",
      steps: cloneTemplate()
    };
  }
}

async function updateStep(
  state: ProvisioningState,
  stepId: string,
  status: ProvisionStepStatus,
  message?: string
): Promise<void> {
  const step = state.steps.find((item) => item.id === stepId);

  if (!step) {
    return;
  }

  step.status = status;
  step.updatedAt = now();
  step.message = message;
  await writeState(state);
}

function composeArgs(extra: string[]): string[] {
  return ["compose", "-f", composeFile, "--env-file", envFile, ...extra];
}

async function compose(extra: string[], timeout = 120000): Promise<void> {
  await execFileAsync("docker", composeArgs(extra), {
    cwd: rootDir,
    timeout
  });
}

async function restartServices(serviceIds: string[]): Promise<void> {
  const unique = Array.from(new Set(serviceIds));

  if (unique.length === 0) {
    return;
  }

  await compose(["restart", ...unique], 180000);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

async function readTextIfExists(filePath: string): Promise<string> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return "";
  }
}

async function writeIfChanged(filePath: string, content: string): Promise<boolean> {
  const current = await readTextIfExists(filePath);

  if (current === content) {
    await applyGeneratedOwnership([path.dirname(filePath), filePath]);
    return false;
  }

  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, { mode: 0o600 });
  await applyGeneratedOwnership([path.dirname(filePath), filePath]);
  return true;
}

function ensureXmlTag(content: string, tag: string, value: string): string {
  const escaped = value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const tagPattern = new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`);
  const replacement = `<${tag}>${escaped}</${tag}>`;

  if (tagPattern.test(content)) {
    return content.replace(tagPattern, replacement);
  }

  return content.replace("</Config>", `  ${replacement}\n</Config>`);
}

const arrPorts: Record<ArrServiceId, number> = {
  prowlarr: 9696,
  radarr: 7878,
  sonarr: 8989
};

const arrSslPorts: Record<ArrServiceId, number> = {
  prowlarr: 6969,
  radarr: 9898,
  sonarr: 9898
};

const arrBranches: Record<ArrServiceId, string> = {
  prowlarr: "master",
  radarr: "master",
  sonarr: "main"
};

const arrNames: Record<ArrServiceId, string> = {
  prowlarr: "Prowlarr",
  radarr: "Radarr",
  sonarr: "Sonarr"
};

function arrApiPrefix(serviceId: ArrServiceId): "/api/v1" | "/api/v3" {
  return serviceId === "prowlarr" ? "/api/v1" : "/api/v3";
}

function arrWebCredentials(secrets: SecretsFile, serviceId: ArrServiceId): { username: string; password: string } {
  return {
    username: secrets.services[serviceId]?.username ?? secrets.admin.username,
    password: secrets.services[serviceId]?.password ?? secrets.admin.password
  };
}

function arrConfig(serviceId: ArrServiceId, apiKey: string, username?: string, password?: string): string {
  const authenticationMethod = username && password ? "Forms" : "None";
  const authTags =
    username && password
      ? `  <Username>${username}</Username>
  <Password>${password}</Password>
`
      : "";

  return `<Config>
  <BindAddress>*</BindAddress>
  <Port>${arrPorts[serviceId]}</Port>
  <SslPort>${arrSslPorts[serviceId]}</SslPort>
  <EnableSsl>False</EnableSsl>
  <LaunchBrowser>False</LaunchBrowser>
  <ApiKey>${apiKey}</ApiKey>
  <AuthenticationMethod>${authenticationMethod}</AuthenticationMethod>
  <AuthenticationRequired>DisabledForLocalAddresses</AuthenticationRequired>
${authTags}  <Branch>${arrBranches[serviceId]}</Branch>
  <LogLevel>info</LogLevel>
  <SslCertPath></SslCertPath>
  <SslCertPassword></SslCertPassword>
  <UrlBase></UrlBase>
  <InstanceName>${arrNames[serviceId]}</InstanceName>
  <UpdateMechanism>Docker</UpdateMechanism>
</Config>
`;
}

async function seedArrConfig(serviceId: ArrServiceId, apiKey: string, username?: string, password?: string): Promise<boolean> {
  const configFile = path.join(configDir, serviceId, "config.xml");
  let content = await readTextIfExists(configFile);
  const authenticationMethod = username && password ? "Forms" : "None";

  if (!content.trim()) {
    content = arrConfig(serviceId, apiKey, username, password);
  } else {
    content = ensureXmlTag(content, "ApiKey", apiKey);
    content = ensureXmlTag(content, "LaunchBrowser", "False");
    content = ensureXmlTag(content, "AuthenticationMethod", authenticationMethod);
    content = ensureXmlTag(content, "AuthenticationRequired", "DisabledForLocalAddresses");
    if (username && password) {
      content = ensureXmlTag(content, "Username", username);
      content = ensureXmlTag(content, "Password", password);
    }
    content = ensureXmlTag(content, "UpdateMechanism", "Docker");
  }

  return writeIfChanged(configFile, content);
}

function setYamlValue(content: string, section: string, key: string, value: string | number | boolean): string {
  const lines = content.split(/\r?\n/);
  const formattedValue = typeof value === "string" ? value : String(value);
  let sectionIndex = lines.findIndex((line) => line.trim() === `${section}:`);

  if (sectionIndex === -1) {
    if (lines.at(-1)?.trim()) {
      lines.push("");
    }
    lines.push(`${section}:`);
    sectionIndex = lines.length - 1;
  }

  let insertIndex = sectionIndex + 1;

  for (let index = sectionIndex + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";

    if (/^\S/.test(line) && line.trim().endsWith(":")) {
      break;
    }

    insertIndex = index + 1;

    if (line.match(new RegExp(`^\\s{2}${key}:`))) {
      lines[index] = `  ${key}: ${formattedValue}`;
      return lines.join("\n");
    }
  }

  lines.splice(insertIndex, 0, `  ${key}: ${formattedValue}`);
  return lines.join("\n");
}

async function seedBazarrConfig(secrets: SecretsFile): Promise<boolean> {
  const configFile = path.join(configDir, "bazarr", "config", "config.yaml");
  let content = await readTextIfExists(configFile);

  if (!content.trim()) {
    content = "---\n";
  }

  const sonarrKey = secrets.services.sonarr?.apiKey ?? "";
  const radarrKey = secrets.services.radarr?.apiKey ?? "";
  const bazarrKey = secrets.services.bazarr?.apiKey ?? "";

  content = setYamlValue(content, "auth", "apikey", bazarrKey);
  content = setYamlValue(content, "general", "use_sonarr", true);
  content = setYamlValue(content, "general", "use_radarr", true);
  content = setYamlValue(content, "sonarr", "ip", "sonarr");
  content = setYamlValue(content, "sonarr", "port", 8989);
  content = setYamlValue(content, "sonarr", "apikey", sonarrKey);
  content = setYamlValue(content, "sonarr", "base_url", "\"\"");
  content = setYamlValue(content, "sonarr", "ssl", false);
  content = setYamlValue(content, "radarr", "ip", "radarr");
  content = setYamlValue(content, "radarr", "port", 7878);
  content = setYamlValue(content, "radarr", "apikey", radarrKey);
  content = setYamlValue(content, "radarr", "base_url", "\"\"");
  content = setYamlValue(content, "radarr", "ssl", false);

  return writeIfChanged(configFile, `${content.replace(/\s+$/, "")}\n`);
}

async function seedServiceConfigs(secrets: SecretsFile): Promise<string[]> {
  const changedServices: string[] = [];

  if (
    secrets.services.sonarr?.apiKey &&
    (await seedArrConfig(
      "sonarr",
      secrets.services.sonarr.apiKey,
      secrets.services.sonarr.username,
      secrets.services.sonarr.password
    ))
  ) {
    changedServices.push("sonarr");
  }

  if (
    secrets.services.radarr?.apiKey &&
    (await seedArrConfig(
      "radarr",
      secrets.services.radarr.apiKey,
      secrets.services.radarr.username,
      secrets.services.radarr.password
    ))
  ) {
    changedServices.push("radarr");
  }

  if (
    secrets.services.prowlarr?.apiKey &&
    (await seedArrConfig(
      "prowlarr",
      secrets.services.prowlarr.apiKey,
      secrets.services.prowlarr.username,
      secrets.services.prowlarr.password
    ))
  ) {
    changedServices.push("prowlarr");
  }

  if (await seedBazarrConfig(secrets)) {
    changedServices.push("bazarr");
  }

  const movieDownloadsDir = path.join(downloadsDir, "complete", "movies");
  const tvDownloadsDir = path.join(downloadsDir, "complete", "tv");
  const moviesDir = path.join(mediaDir, "Movies");
  const tvDir = path.join(mediaDir, "TV");

  await mkdir(movieDownloadsDir, { recursive: true });
  await mkdir(tvDownloadsDir, { recursive: true });
  await mkdir(moviesDir, { recursive: true });
  await mkdir(tvDir, { recursive: true });
  await applyGeneratedOwnership([movieDownloadsDir, tvDownloadsDir, moviesDir, tvDir]);

  return changedServices;
}

async function waitForHttp(url: string, timeoutMs = 120000): Promise<void> {
  const started = Date.now();

  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);

      if (response.status < 500) {
        return;
      }
    } catch {
      // The service may still be binding its HTTP socket.
    }

    await new Promise((resolve) => setTimeout(resolve, 2500));
  }

  throw new Error(`Timed out waiting for ${url}`);
}

async function waitForCoreApis(): Promise<void> {
  await Promise.all([
    waitForHttp(serviceUrl(8080, "/api/v2/app/version")),
    waitForHttp(serviceUrl(8989, "/ping")),
    waitForHttp(serviceUrl(7878, "/ping")),
    waitForHttp(serviceUrl(9696, "/ping")),
    waitForHttp(serviceUrl(8191, "/")),
    waitForHttp(serviceUrl(6767, "/api/system/status")),
    waitForHttp(serviceUrl(8096, "/System/Info/Public")),
    waitForHttp(serviceUrl(5055, "/api/v1/status"))
  ]);
}

async function request(
  url: string,
  options: RequestInit = {},
  allowedStatuses: number[] = []
): Promise<Response> {
  let response: Response;

  try {
    response = await fetch(url, {
      ...options,
      signal: options.signal ?? AbortSignal.timeout(10000)
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(`${url} timed out.`);
    }

    throw error;
  }

  if (allowedStatuses.includes(response.status) || (response.status >= 200 && response.status < 300)) {
    return response;
  }

  const text = await response.text().catch(() => "");
  throw new Error(`${url} returned ${response.status}${text ? `: ${text.slice(0, 240)}` : ""}`);
}

async function jsonRequest<T>(url: string, options: RequestInit = {}, allowedStatuses: number[] = []): Promise<T> {
  const response = await request(url, options, allowedStatuses);
  const text = await response.text();

  if (!text) {
    return undefined as T;
  }

  return JSON.parse(text) as T;
}

function formBody(values: Record<string, string | number | boolean>): URLSearchParams {
  const body = new URLSearchParams();

  for (const [key, value] of Object.entries(values)) {
    body.set(key, String(value));
  }

  return body;
}

async function qbitLogin(username: string, password: string): Promise<string | undefined> {
  const response = await fetch(serviceUrl(8080, "/api/v2/auth/login"), {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: formBody({ username, password })
  });
  const text = await response.text();

  if (!response.ok || (text.trim() && text.trim() !== "Ok.")) {
    return undefined;
  }

  return response.headers.get("set-cookie")?.split(";")[0];
}

async function getQbitTemporaryPassword(): Promise<string | undefined> {
  try {
    const { stdout, stderr } = await execFileAsync("docker", ["logs", "arrstack-qbittorrent"], {
      cwd: rootDir,
      timeout: 10000
    });
    const logs = `${stdout}\n${stderr}`;
    const match = logs.match(/temporary password is provided for this session:\s*([^\s]+)/i);
    return match?.[1];
  } catch {
    return undefined;
  }
}

async function configureQbittorrent(secrets: SecretsFile): Promise<void> {
  const username = secrets.services.qbittorrent?.username ?? "admin";
  const password = secrets.services.qbittorrent?.password;

  if (!password) {
    throw new Error("qBittorrent password is missing from ArrStack secrets.");
  }

  let cookie = await qbitLogin(username, password);

  if (!cookie) {
    const temporaryPassword = await getQbitTemporaryPassword();

    if (temporaryPassword) {
      cookie = await qbitLogin("admin", temporaryPassword);
    }
  }

  if (!cookie) {
    throw new Error("Could not authenticate to qBittorrent.");
  }

  const preferences = {
    web_ui_username: username,
    web_ui_password: password,
    save_path: "/downloads/complete",
    temp_path: "/downloads/incomplete",
    temp_path_enabled: true,
    create_subfolder_enabled: true
  };

  await request(serviceUrl(8080, "/api/v2/app/setPreferences"), {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookie
    },
    body: formBody({ json: JSON.stringify(preferences) })
  });

  for (const [category, savePath] of [
    ["movies", "/downloads/complete/movies"],
    ["tv", "/downloads/complete/tv"]
  ] as const) {
    await request(
      serviceUrl(8080, "/api/v2/torrents/createCategory"),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Cookie: cookie
        },
        body: formBody({ category, savePath })
      },
      [400, 409]
    );
  }
}

function arrHeaders(apiKey: string): HeadersInit {
  return {
    "Content-Type": "application/json",
    "X-Api-Key": apiKey
  };
}

async function arrGet<T>(port: number, pathName: string, apiKey: string): Promise<T> {
  return jsonRequest<T>(serviceUrl(port, pathName), {
    headers: arrHeaders(apiKey)
  });
}

async function arrPost<T>(port: number, pathName: string, apiKey: string, body: unknown): Promise<T> {
  return jsonRequest<T>(serviceUrl(port, pathName), {
    method: "POST",
    headers: arrHeaders(apiKey),
    body: JSON.stringify(body)
  });
}

async function arrPut<T>(port: number, pathName: string, apiKey: string, body: unknown): Promise<T> {
  return jsonRequest<T>(serviceUrl(port, pathName), {
    method: "PUT",
    headers: arrHeaders(apiKey),
    body: JSON.stringify(body)
  });
}

async function arrDelete(port: number, pathName: string, apiKey: string): Promise<void> {
  await request(
    serviceUrl(port, pathName),
    {
      method: "DELETE",
      headers: arrHeaders(apiKey)
    },
    [404]
  );
}

function bazarrHeaders(apiKey: string, contentType?: string): HeadersInit {
  return {
    ...(contentType ? { "Content-Type": contentType } : {}),
    "X-API-KEY": apiKey
  };
}

async function bazarrGet<T>(pathName: string, apiKey: string): Promise<T> {
  return jsonRequest<T>(serviceUrl(6767, pathName), {
    headers: bazarrHeaders(apiKey)
  });
}

async function bazarrPostForm(pathName: string, apiKey: string, body: URLSearchParams): Promise<void> {
  await request(serviceUrl(6767, pathName), {
    method: "POST",
    headers: bazarrHeaders(apiKey, "application/x-www-form-urlencoded"),
    body
  });
}

async function bazarrPatch(pathName: string, apiKey: string): Promise<void> {
  await request(serviceUrl(6767, pathName), {
    method: "PATCH",
    headers: bazarrHeaders(apiKey)
  });
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string" && item.length > 0);
  }

  if (typeof value === "string" && value.length > 0) {
    return [value];
  }

  return [];
}

function firstBazarrProfileId(profiles: BazarrLanguageProfile[]): number | undefined {
  return profiles.find((profile) => typeof profile.profileId === "number")?.profileId;
}

function defaultBazarrEnglishProfile(profileId: number): BazarrLanguageProfile {
  return {
    profileId,
    name: "English",
    cutoff: null,
    items: [
      {
        id: 1,
        language: "en",
        hi: "False",
        forced: "False",
        audio_exclude: "False",
        audio_only_include: "False"
      }
    ],
    mustContain: [],
    mustNotContain: [],
    originalFormat: 0,
    tag: null
  };
}

function setField(fields: ArrField[] | undefined, names: string[], value: unknown): ArrField[] {
  return (fields ?? []).map((field) => {
    if (field.name && names.includes(field.name)) {
      return { ...field, value };
    }

    return field;
  });
}

function selectFieldValue(fields: ArrField[] | undefined, names: string[], preferred: unknown): unknown {
  const field = (fields ?? []).find((item) => item.name && names.includes(item.name));
  const options = field?.selectOptions ?? [];

  if (options.some((option) => option.value === preferred)) {
    return preferred;
  }

  return options[0]?.value ?? preferred;
}

function withFields(resource: ArrResource, values: Record<string, unknown>): ArrResource {
  let fields = resource.fields ?? [];

  for (const [name, value] of Object.entries(values)) {
    fields = setField(fields, [name], value);
  }

  return {
    ...resource,
    fields
  };
}

async function ensureRootFolder(
  port: number,
  apiKey: string,
  rootFolderPath: "/movies" | "/tv"
): Promise<void> {
  const folders = asArray(await arrGet<unknown>(port, "/api/v3/rootfolder", apiKey));

  if (folders.some((folder) => isRecord(folder) && folder.path === rootFolderPath)) {
    return;
  }

  await arrPost(port, "/api/v3/rootfolder", apiKey, { path: rootFolderPath });
}

async function defaultQualityProfile(port: number, apiKey: string): Promise<{ id: number; name: string }> {
  const profiles = asArray(await arrGet<unknown>(port, "/api/v3/qualityprofile", apiKey));
  const profile =
    profiles.find(
      (item) =>
        isRecord(item) &&
        typeof item.id === "number" &&
        typeof item.name === "string" &&
        item.name.toLowerCase() === "any"
    ) ?? profiles.find((item) => isRecord(item) && typeof item.id === "number");

  if (!isRecord(profile) || typeof profile.id !== "number") {
    throw new Error("No quality profile is available.");
  }

  return {
    id: profile.id,
    name: typeof profile.name === "string" ? profile.name : "Default"
  };
}

async function normalizeMissingRadarrMovieProfiles(apiKey: string): Promise<number[]> {
  const defaultProfile = await defaultQualityProfile(7878, apiKey);
  const movies = asArray(await arrGet<unknown>(7878, "/api/v3/movie", apiKey));
  const missingMovieIds: number[] = [];

  for (const movie of movies) {
    if (
      !isRecord(movie) ||
      movie.monitored === false ||
      movie.movieFile ||
      typeof movie.id !== "number"
    ) {
      continue;
    }

    missingMovieIds.push(movie.id);

    if (movie.qualityProfileId !== defaultProfile.id) {
      await arrPut(7878, `/api/v3/movie/${movie.id}`, apiKey, {
        ...movie,
        qualityProfileId: defaultProfile.id,
        monitored: true
      });
    }
  }

  return missingMovieIds;
}

async function ensureArrHostAuthentication(serviceId: ArrServiceId, secrets: SecretsFile): Promise<void> {
  const apiKey = secrets.services[serviceId]?.apiKey;

  if (!apiKey) {
    return;
  }

  const { username, password } = arrWebCredentials(secrets, serviceId);
  const apiPrefix = arrApiPrefix(serviceId);
  const config = await arrGet<unknown>(arrPorts[serviceId], `${apiPrefix}/config/host`, apiKey);

  if (!isRecord(config)) {
    return;
  }

  const payload: ArrHostConfig = {
    ...config,
    launchBrowser: false,
    authenticationMethod: "forms",
    authenticationRequired: "disabledForLocalAddresses",
    username,
    password,
    passwordConfirmation: password,
    apiKey,
    updateMechanism: "docker"
  };

  await arrPut(arrPorts[serviceId], `${apiPrefix}/config/host`, apiKey, payload);
}

async function ensureDownloadClient(
  service: "sonarr" | "radarr",
  secrets: SecretsFile
): Promise<void> {
  const port = service === "sonarr" ? 8989 : 7878;
  const apiKey = secrets.services[service]?.apiKey;
  const qbitUsername = secrets.services.qbittorrent?.username ?? "admin";
  const qbitPassword = secrets.services.qbittorrent?.password ?? "";
  const category = service === "sonarr" ? "tv" : "movies";

  if (!apiKey) {
    throw new Error(`${service} API key is missing from ArrStack secrets.`);
  }

  await ensureRootFolder(port, apiKey, service === "sonarr" ? "/tv" : "/movies");

  const schemas = asArray(await arrGet<unknown>(port, "/api/v3/downloadclient/schema", apiKey));
  const schema = schemas.find(
    (item) =>
      isRecord(item) &&
      typeof item.implementation === "string" &&
      item.implementation.toLowerCase().includes("qbittorrent")
  );

  if (!isRecord(schema)) {
    throw new Error(`Could not find qBittorrent schema in ${service}.`);
  }

  const existingClients = asArray(await arrGet<unknown>(port, "/api/v3/downloadclient", apiKey));
  const existing = existingClients.find(
    (item) =>
      isRecord(item) &&
      (item.name === "ArrStack qBittorrent" ||
        (typeof item.implementation === "string" && item.implementation.toLowerCase().includes("qbittorrent")))
  );
  const existingId = isRecord(existing) && typeof existing.id === "number" ? existing.id : undefined;
  const payload = withFields(schema as ArrResource, {
    host: "gluetun",
    port: 8080,
    urlBase: "",
    username: qbitUsername,
    password: qbitPassword,
    category,
    movieCategory: category,
    tvCategory: category,
    recentMoviePriority: 0,
    olderMoviePriority: 0,
    recentTvPriority: 0,
    olderTvPriority: 0,
    initialState: selectFieldValue((schema as ArrResource).fields, ["initialState"], 0),
    contentLayout: selectFieldValue((schema as ArrResource).fields, ["contentLayout"], "Original")
  });
  payload.name = "ArrStack qBittorrent";
  payload.enable = true;
  payload.priority = 1;
  payload.protocol = "torrent";

  if (existingId !== undefined) {
    payload.id = existingId;
    await arrPut(port, `/api/v3/downloadclient/${existingId}`, apiKey, payload);
    return;
  }

  await arrPost(port, "/api/v3/downloadclient", apiKey, payload);
}

async function configureArrApps(secrets: SecretsFile): Promise<void> {
  await ensureDownloadClient("sonarr", secrets);
  await ensureDownloadClient("radarr", secrets);
  await ensureArrHostAuthentication("sonarr", secrets);
  await ensureArrHostAuthentication("radarr", secrets);
}

async function ensureJellyfinNotification(
  service: "sonarr" | "radarr",
  secrets: SecretsFile,
  jellyfinApiKey: string
): Promise<void> {
  const port = service === "sonarr" ? 8989 : 7878;
  const apiKey = secrets.services[service]?.apiKey;

  if (!apiKey) {
    return;
  }

  const schemas = asArray(await arrGet<unknown>(port, "/api/v3/notification/schema", apiKey));
  const schema = schemas.find(
    (item) => isRecord(item) && typeof item.implementation === "string" && item.implementation === "MediaBrowser"
  );

  if (!isRecord(schema)) {
    return;
  }

  const existingNotifications = asArray(await arrGet<unknown>(port, "/api/v3/notification", apiKey));
  const existing = existingNotifications.find(
    (item) =>
      isRecord(item) &&
      (item.name === "ArrStack Jellyfin" ||
        (typeof item.implementation === "string" && item.implementation === "MediaBrowser"))
  );
  const existingId = isRecord(existing) && typeof existing.id === "number" ? existing.id : undefined;
  const payload = withFields(schema as ArrResource, {
    host: "jellyfin",
    port: 8096,
    useSsl: false,
    urlBase: "",
    apiKey: jellyfinApiKey,
    notify: false,
    updateLibrary: true,
    mapFrom: service === "sonarr" ? "/tv" : "/movies",
    mapTo: service === "sonarr" ? "/media/TV" : "/media/Movies"
  });

  payload.name = "ArrStack Jellyfin";
  payload.onGrab = false;
  payload.onDownload = true;
  payload.onUpgrade = true;
  payload.onRename = true;

  if (service === "sonarr") {
    payload.onImportComplete = true;
  }

  if (existingId !== undefined) {
    payload.id = existingId;
    await arrPut(port, `/api/v3/notification/${existingId}`, apiKey, payload);
    return;
  }

  await arrPost(port, "/api/v3/notification", apiKey, payload);
}

async function ensureArrStackJellyfinRefreshWebhook(service: "sonarr" | "radarr", secrets: SecretsFile): Promise<void> {
  const port = service === "sonarr" ? 8989 : 7878;
  const apiKey = secrets.services[service]?.apiKey;

  if (!apiKey) {
    return;
  }

  const schemas = asArray(await arrGet<unknown>(port, "/api/v3/notification/schema", apiKey));
  const schema = schemas.find(
    (item) => isRecord(item) && typeof item.implementation === "string" && item.implementation === "Webhook"
  );

  if (!isRecord(schema)) {
    return;
  }

  const apiPort = Number(process.env.ARRSTACK_API_PORT ?? 4174);
  const webhookUrl = `http://host.docker.internal:${apiPort}/api/hooks/media-import?source=${service}`;
  const existingNotifications = asArray(await arrGet<unknown>(port, "/api/v3/notification", apiKey));
  const existing = existingNotifications.find(
    (item) => isRecord(item) && item.name === "ArrStack Jellyfin Refresh"
  );
  const existingId = isRecord(existing) && typeof existing.id === "number" ? existing.id : undefined;
  const payload = withFields(schema as ArrResource, {
    url: webhookUrl,
    method: 1,
    username: "",
    password: "",
    headers: [
      {
        key: "X-ArrStack-Token",
        value: secrets.webhookToken
      }
    ]
  });

  payload.name = "ArrStack Jellyfin Refresh";
  payload.enable = true;
  payload.tags = [];
  payload.onGrab = false;
  payload.onDownload = true;
  payload.onUpgrade = true;
  payload.onRename = true;
  payload.onMovieAdded = service === "radarr";

  if (service === "sonarr") {
    payload.onImportComplete = true;
  }

  if (existingId !== undefined) {
    payload.id = existingId;
    await arrPut(port, `/api/v3/notification/${existingId}`, apiKey, payload);
    return;
  }

  await arrPost(port, "/api/v3/notification", apiKey, payload);
}

async function configureJellyfinNotifications(secrets: SecretsFile, jellyfinApiKey: string): Promise<void> {
  await ensureJellyfinNotification("radarr", secrets, jellyfinApiKey);
  await ensureJellyfinNotification("sonarr", secrets, jellyfinApiKey);
  await ensureArrStackJellyfinRefreshWebhook("radarr", secrets);
  await ensureArrStackJellyfinRefreshWebhook("sonarr", secrets);
}

async function ensureProwlarrApplication(
  service: "sonarr" | "radarr",
  secrets: SecretsFile
): Promise<void> {
  const apiKey = secrets.services.prowlarr?.apiKey;
  const targetApiKey = secrets.services[service]?.apiKey;

  if (!apiKey || !targetApiKey) {
    throw new Error("Prowlarr or target Arr API key is missing.");
  }

  const schemas = asArray(await arrGet<unknown>(9696, "/api/v1/applications/schema", apiKey));
  const schema = schemas.find(
    (item) =>
      isRecord(item) &&
      typeof item.implementation === "string" &&
      item.implementation.toLowerCase().includes(service)
  );

  if (!isRecord(schema)) {
    throw new Error(`Could not find ${service} application schema in Prowlarr.`);
  }

  const existingApplications = asArray(await arrGet<unknown>(9696, "/api/v1/applications", apiKey));
  const existing = existingApplications.find(
    (item) =>
      isRecord(item) &&
      (item.name === `ArrStack ${service}` ||
        (typeof item.implementation === "string" && item.implementation.toLowerCase().includes(service)))
  );
  const existingId = isRecord(existing) && typeof existing.id === "number" ? existing.id : undefined;
  const payload = withFields(schema as ArrResource, {
    prowlarrUrl: "http://prowlarr:9696",
    baseUrl: service === "sonarr" ? "http://sonarr:8989" : "http://radarr:7878",
    apiKey: targetApiKey,
    host: service,
    hostname: service,
    port: service === "sonarr" ? 8989 : 7878,
    syncLevel: selectFieldValue((schema as ArrResource).fields, ["syncLevel"], "fullSync")
  });
  payload.name = `ArrStack ${service}`;
  payload.enable = true;
  payload.tags = [];

  if (existingId !== undefined) {
    payload.id = existingId;
    await arrPut(9696, `/api/v1/applications/${existingId}`, apiKey, payload);
    return;
  }

  await arrPost(9696, "/api/v1/applications", apiKey, payload);
}

function matchesDefinition(indexer: unknown, definitionFile: string): boolean {
  if (!isRecord(indexer)) {
    return false;
  }

  if (indexer.definitionName === definitionFile) {
    return true;
  }

  if (!Array.isArray(indexer.fields)) {
    return false;
  }

  return indexer.fields.some(
    (field) => isRecord(field) && field.name === "definitionFile" && field.value === definitionFile
  );
}

async function defaultProwlarrAppProfileId(apiKey: string): Promise<number> {
  const profiles = asArray(await arrGet<unknown>(9696, "/api/v1/appProfile", apiKey));
  const profile = profiles.find((item): item is ProwlarrAppProfile => isRecord(item) && typeof item.id === "number");

  return profile?.id ?? 1;
}

async function ensureProwlarrTag(apiKey: string, label: string): Promise<number> {
  const tags = asArray(await arrGet<unknown>(9696, "/api/v1/tag", apiKey));
  const existing = tags.find(
    (item): item is ProwlarrTag => isRecord(item) && item.label === label && typeof item.id === "number"
  );

  if (existing?.id !== undefined) {
    return existing.id;
  }

  const created = await arrPost<unknown>(9696, "/api/v1/tag", apiKey, { label });

  if (isRecord(created) && typeof created.id === "number") {
    return created.id;
  }

  const refreshedTags = asArray(await arrGet<unknown>(9696, "/api/v1/tag", apiKey));
  const refreshed = refreshedTags.find(
    (item): item is ProwlarrTag => isRecord(item) && item.label === label && typeof item.id === "number"
  );

  if (refreshed?.id !== undefined) {
    return refreshed.id;
  }

  throw new Error("Could not create the FlareSolverr routing tag in Prowlarr.");
}

async function ensureProwlarrFlareSolverrProxy(apiKey: string, tagId: number): Promise<void> {
  const proxies = asArray(await arrGet<unknown>(9696, "/api/v1/indexerProxy", apiKey));
  const existing = proxies.find(
    (item): item is ProwlarrIndexerProxy =>
      isRecord(item) &&
      (item.name === prowlarrFlareSolverrProxyName ||
        (typeof item.implementation === "string" && item.implementation === "FlareSolverr"))
  );
  const schemas = asArray(await arrGet<unknown>(9696, "/api/v1/indexerProxy/schema", apiKey));
  const schema = schemas.find(
    (item) => isRecord(item) && typeof item.implementation === "string" && item.implementation === "FlareSolverr"
  );

  if (!isRecord(schema)) {
    return;
  }

  const payload = withFields(schema as ArrResource, {
    host: "http://flaresolverr:8191/",
    requestTimeout: 90
  });
  payload.id = existing?.id;
  payload.name = prowlarrFlareSolverrProxyName;
  payload.tags = [tagId];

  if (payload.id !== undefined) {
    await arrPut(9696, `/api/v1/indexerProxy/${payload.id}`, apiKey, payload);
    return;
  }

  await arrPost(9696, "/api/v1/indexerProxy", apiKey, payload);
}

async function ensureProwlarrIndexer(
  preset: ProwlarrIndexerPreset,
  apiKey: string,
  appProfileId: number,
  proxyTagId: number
): Promise<void> {
  const indexers = asArray(await arrGet<unknown>(9696, "/api/v1/indexer", apiKey));
  const existingByName = indexers.find((item) => isRecord(item) && item.name === preset.name);
  const existingByDefinition = indexers.find((item) => matchesDefinition(item, preset.definitionFile));

  if (existingByDefinition && !existingByName) {
    return;
  }

  const schemas = asArray(await arrGet<unknown>(9696, "/api/v1/indexer/schema", apiKey));
  const schema = schemas.find((item) => matchesDefinition(item, preset.definitionFile));

  if (!isRecord(schema)) {
    return;
  }

  const payload = {
    ...schema,
    id: isRecord(existingByName) && typeof existingByName.id === "number" ? existingByName.id : undefined,
    name: preset.name,
    enable: true,
    appProfileId,
    priority: 25,
    tags: [proxyTagId]
  };

  if (payload.id !== undefined) {
    try {
      await arrPut(9696, `/api/v1/indexer/${payload.id}`, apiKey, payload);
    } catch {
      await arrPut(9696, `/api/v1/indexer/${payload.id}?forceSave=true`, apiKey, payload);
    }
    return;
  }

  try {
    await arrPost(9696, "/api/v1/indexer", apiKey, payload);
  } catch {
    await arrPost(9696, "/api/v1/indexer?forceSave=true", apiKey, payload);
  }
}

async function removeLegacyProwlarrIndexers(apiKey: string): Promise<void> {
  const indexers = asArray(await arrGet<unknown>(9696, "/api/v1/indexer", apiKey));

  for (const indexer of indexers) {
    if (
      isRecord(indexer) &&
      typeof indexer.id === "number" &&
      typeof indexer.name === "string" &&
      legacyArrStackProwlarrIndexerNames.includes(indexer.name)
    ) {
      await arrDelete(9696, `/api/v1/indexer/${indexer.id}`, apiKey);
    }
  }
}

async function ensureDefaultProwlarrIndexers(apiKey: string): Promise<void> {
  const appProfileId = await defaultProwlarrAppProfileId(apiKey);
  const proxyTagId = await ensureProwlarrTag(apiKey, prowlarrFlareSolverrTagLabel);

  await removeLegacyProwlarrIndexers(apiKey);
  await ensureProwlarrFlareSolverrProxy(apiKey, proxyTagId);

  for (const preset of defaultProwlarrIndexerPresets) {
    try {
      await ensureProwlarrIndexer(preset, apiKey, appProfileId, proxyTagId);
    } catch {
      // Public indexers can be temporarily down or blocked; setup should continue with the ones Prowlarr accepts.
    }
  }
}

async function configureProwlarr(secrets: SecretsFile): Promise<void> {
  await ensureProwlarrApplication("sonarr", secrets);
  await ensureProwlarrApplication("radarr", secrets);
  const apiKey = secrets.services.prowlarr?.apiKey;

  if (apiKey) {
    await ensureDefaultProwlarrIndexers(apiKey);

    try {
      await arrPost(9696, "/api/v1/command", apiKey, { name: "ApplicationIndexerSync" });
    } catch {
      // Prowlarr will run the same sync task on its normal schedule.
    }

    await ensureArrHostAuthentication("prowlarr", secrets);
  }
}

async function configureBazarr(secrets: SecretsFile): Promise<void> {
  const apiKey = secrets.services.bazarr?.apiKey;

  if (!apiKey) {
    throw new Error("Bazarr API key is missing from ArrStack secrets.");
  }

  const [settings, languages, existingProfiles] = await Promise.all([
    bazarrGet<BazarrSettings>("/api/system/settings", apiKey),
    bazarrGet<BazarrLanguage[]>("/api/system/languages", apiKey),
    bazarrGet<BazarrLanguageProfile[]>("/api/system/languages/profiles", apiKey)
  ]);
  const profiles = Array.isArray(existingProfiles) ? existingProfiles : [];
  const profileId = firstBazarrProfileId(profiles) ?? 1;
  const profilePayload = profiles.length > 0 ? profiles : [defaultBazarrEnglishProfile(profileId)];
  const providerList = new Set(stringList(settings.general?.enabled_providers));
  providerList.add("embeddedsubtitles");

  const enabledLanguages = new Set(
    (Array.isArray(languages) ? languages : [])
      .filter((language) => language.enabled && language.code2)
      .map((language) => language.code2 as string)
  );
  for (const profile of profilePayload) {
    for (const item of profile.items ?? []) {
      if (item.language) {
        enabledLanguages.add(item.language);
      }
    }
  }
  enabledLanguages.add("en");

  const body = new URLSearchParams();
  for (const language of enabledLanguages) {
    body.append("languages-enabled", language);
  }
  if (profiles.length === 0) {
    body.set("languages-profiles", JSON.stringify(profilePayload));
  }
  for (const provider of providerList) {
    body.append("settings-general-enabled_providers", provider);
  }
  body.set("settings-general-movie_default_enabled", "true");
  body.set("settings-general-movie_default_profile", String(settings.general?.movie_default_profile || profileId));
  body.set("settings-general-serie_default_enabled", "true");
  body.set("settings-general-serie_default_profile", String(settings.general?.serie_default_profile || profileId));

  await bazarrPostForm("/api/system/settings", apiKey, body);

  await Promise.allSettled([
    bazarrPatch("/api/movies?action=sync", apiKey),
    bazarrPatch("/api/series?action=sync", apiKey)
  ]);
}

async function searchExistingRequests(secrets: SecretsFile): Promise<void> {
  const radarrApiKey = secrets.services.radarr?.apiKey;
  const sonarrApiKey = secrets.services.sonarr?.apiKey;

  if (radarrApiKey) {
    try {
      const missingMovieIds = await normalizeMissingRadarrMovieProfiles(radarrApiKey);

      if (missingMovieIds.length > 0) {
        await arrPost(7878, "/api/v3/command", radarrApiKey, {
          name: "MoviesSearch",
          movieIds: missingMovieIds
        });
      }
    } catch {
      // Existing requests will be searched again by the scheduled Arr tasks.
    }
  }

  if (sonarrApiKey) {
    try {
      await arrPost(8989, "/api/v3/command", sonarrApiKey, { name: "MissingEpisodeSearch" });
    } catch {
      // Existing requests will be searched again by the scheduled Arr tasks.
    }
  }
}

function jellyfinAuthHeader(token?: string): string {
  const parts = [
    'MediaBrowser Client="ArrStack"',
    'Device="ArrStack"',
    'DeviceId="arrstack-local"',
    'Version="0.1.0"'
  ];

  if (token) {
    parts.push(`Token="${token}"`);
  }

  return parts.join(", ");
}

async function authenticateJellyfin(secrets: SecretsFile): Promise<JellyfinAuth> {
  const username = secrets.services.jellyfin?.username ?? secrets.admin.username;
  const password = secrets.services.jellyfin?.password ?? secrets.admin.password;

  return jsonRequest<JellyfinAuth>(serviceUrl(8096, "/Users/AuthenticateByName"), {
    method: "POST",
    headers: {
      Authorization: jellyfinAuthHeader(),
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      Username: username,
      Pw: password
    })
  });
}

function newestJellyfinKey(keys: JellyfinKey[], appName: string): JellyfinKey | undefined {
  return keys
    .filter((item) => item.AppName === appName && item.AccessToken)
    .sort((left, right) => {
      const leftCreated = Date.parse(left.DateCreated ?? "");
      const rightCreated = Date.parse(right.DateCreated ?? "");

      return (Number.isNaN(rightCreated) ? 0 : rightCreated) - (Number.isNaN(leftCreated) ? 0 : leftCreated);
    })[0];
}

async function listJellyfinApiKeys(token: string): Promise<JellyfinKey[]> {
  const keys = await jsonRequest<{ Items?: JellyfinKey[] }>(serviceUrl(8096, "/Auth/Keys"), {
    headers: {
      Authorization: jellyfinAuthHeader(token)
    }
  });

  return keys.Items ?? [];
}

async function ensureJellyfinApiKey(token: string, appName: "ArrStack" | "Jellyseerr"): Promise<string> {
  const existing = newestJellyfinKey(await listJellyfinApiKeys(token), appName);

  if (existing?.AccessToken) {
    return existing.AccessToken;
  }

  await request(
    serviceUrl(8096, `/Auth/Keys?app=${encodeURIComponent(appName)}`),
    {
      method: "POST",
      headers: {
        Authorization: jellyfinAuthHeader(token)
      }
    },
    [204]
  );

  const key = newestJellyfinKey(await listJellyfinApiKeys(token), appName);

  if (!key?.AccessToken) {
    throw new Error(`Jellyfin did not return an API key for ${appName}.`);
  }

  return key.AccessToken;
}

async function ensureJellyfinLibrary(
  token: string,
  name: "Movies" | "TV",
  collectionType: "movies" | "tvshows",
  location: "/media/Movies" | "/media/TV"
): Promise<void> {
  const libraries = await jsonRequest<JellyfinLibrary[]>(serviceUrl(8096, "/Library/VirtualFolders"), {
    headers: {
      Authorization: jellyfinAuthHeader(token)
    }
  });
  const existingLibrary =
    libraries.find((library) => library.Name === name) ??
    libraries.find((library) => library.CollectionType === collectionType);
  const libraryName = existingLibrary?.Name ?? name;

  if (!existingLibrary) {
    await request(
      serviceUrl(8096, `/Library/VirtualFolders?name=${encodeURIComponent(
        name
      )}&collectionType=${collectionType}&refreshLibrary=false`),
      {
        method: "POST",
        headers: {
          Authorization: jellyfinAuthHeader(token),
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          Locations: [],
          LibraryOptions: {}
        })
      },
      [204]
    );
  }

  if (existingLibrary?.Locations?.includes(location)) {
    return;
  }

  await request(
    serviceUrl(8096, `/Library/VirtualFolders/Paths?name=${encodeURIComponent(libraryName)}`),
    {
      method: "POST",
      headers: {
        Authorization: jellyfinAuthHeader(token),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        Name: libraryName,
        Path: location
      })
    },
    [204]
  );
}

async function refreshJellyfinLibrary(token: string): Promise<void> {
  await request(
    serviceUrl(8096, "/Library/Refresh"),
    {
      method: "POST",
      headers: {
        Authorization: jellyfinAuthHeader(token)
      }
    },
    [204]
  );
}

async function configureJellyfin(secrets: SecretsFile): Promise<JellyfinApiKeys> {
  const publicInfo = await jsonRequest<{ StartupWizardCompleted?: boolean }>(
    serviceUrl(8096, "/System/Info/Public")
  );
  const username = secrets.services.jellyfin?.username ?? secrets.admin.username;
  const password = secrets.services.jellyfin?.password ?? secrets.admin.password;

  if (!publicInfo.StartupWizardCompleted) {
    await request(serviceUrl(8096, "/Startup/Configuration"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        ServerName: "ArrStack",
        UICulture: "en-US",
        MetadataCountryCode: "US",
        PreferredMetadataLanguage: "en"
      })
    });
    // Jellyfin 10.11 initializes the editable startup user from this GET.
    await request(serviceUrl(8096, "/Startup/User"));
    await request(serviceUrl(8096, "/Startup/User"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        Name: username,
        Password: password
      })
    });
    await request(serviceUrl(8096, "/Startup/RemoteAccess"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        EnableRemoteAccess: false,
        EnableAutomaticPortMapping: false
      })
    });
    await request(serviceUrl(8096, "/Startup/Complete"), { method: "POST" }, [204]);
  }

  const auth = await authenticateJellyfin(secrets);

  if (!auth.AccessToken) {
    throw new Error("Jellyfin authentication did not return an access token.");
  }

  await ensureJellyfinLibrary(auth.AccessToken, "Movies", "movies", "/media/Movies");
  await ensureJellyfinLibrary(auth.AccessToken, "TV", "tvshows", "/media/TV");
  await refreshJellyfinLibrary(auth.AccessToken);

  return {
    arrstack: await ensureJellyfinApiKey(auth.AccessToken, "ArrStack"),
    jellyseerr: await ensureJellyfinApiKey(auth.AccessToken, "Jellyseerr")
  };
}

function cookieFrom(response: Response): string {
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}

async function jellyseerrRequest<T>(
  pathName: string,
  cookie: string,
  options: RequestInit = {},
  allowedStatuses: number[] = []
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Cookie", cookie);

  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  return jsonRequest<T>(
    serviceUrl(5055, pathName),
    {
      ...options,
      headers
    },
    allowedStatuses
  );
}

async function jellyseerrJellyfinLogin(
  username: string,
  password: string,
  includeServer: boolean
): Promise<Response> {
  const body: Record<string, string | number | boolean> = {
    username,
    password,
    email: "arrstack@local",
    serverType: 2
  };

  if (includeServer) {
    body.hostname = jellyfinInternalHost;
    body.port = 8096;
    body.useSsl = false;
    body.urlBase = "";
  }

  return fetch(serviceUrl(5055, "/api/v1/auth/jellyfin"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
}

async function defaultArrProfileForJellyseerr(
  service: "sonarr" | "radarr",
  secrets: SecretsFile
): Promise<{ profileId: number; profileName: string; rootFolder: string }> {
  const port = service === "sonarr" ? 8989 : 7878;
  const apiKey = secrets.services[service]?.apiKey;

  if (!apiKey) {
    throw new Error(`${service} API key is missing.`);
  }

  const profile = await defaultQualityProfile(port, apiKey);

  return {
    profileId: profile.id,
    profileName: profile.name,
    rootFolder: service === "sonarr" ? "/tv" : "/movies"
  };
}

async function upsertJellyseerrArrSetting(
  service: "sonarr" | "radarr",
  cookie: string,
  payload: Record<string, unknown> & { hostname: string; name: string; isDefault: boolean }
): Promise<void> {
  const existingSettings = asArray(
    await jellyseerrRequest<unknown>(`/api/v1/settings/${service}`, cookie, { method: "GET" })
  ) as JellyseerrArrSetting[];
  const existing = existingSettings.find((setting) => setting.hostname === payload.hostname) ??
    existingSettings.find((setting) => setting.name === payload.name) ??
    existingSettings.find((setting) => setting.isDefault) ??
    existingSettings[0];
  const existingId = typeof existing?.id === "number" ? existing.id : undefined;

  if (existingId !== undefined) {
    await jellyseerrRequest(`/api/v1/settings/${service}/${existingId}`, cookie, {
      method: "PUT",
      body: JSON.stringify(payload)
    });
    return;
  }

  await jellyseerrRequest(`/api/v1/settings/${service}`, cookie, {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

async function configureJellyseerrJellyfinSettings(cookie: string, jellyfinApiKey: string): Promise<void> {
  const current = await jellyseerrRequest<JellyseerrJellyfinSetting>(
    "/api/v1/settings/jellyfin",
    cookie,
    {
      method: "GET"
    }
  );

  await jellyseerrRequest("/api/v1/settings/jellyfin", cookie, {
    method: "POST",
    body: JSON.stringify({
      ip: jellyfinInternalHost,
      port: 8096,
      useSsl: false,
      urlBase: "",
      externalHostname: jellyfinExternalUrl,
      jellyfinForgotPasswordUrl: current.jellyfinForgotPasswordUrl ?? "",
      apiKey: jellyfinApiKey
    })
  });
}

async function configureJellyseerr(secrets: SecretsFile, jellyfinApiKey: string): Promise<void> {
  const username = secrets.services.jellyfin?.username ?? secrets.admin.username;
  const password = secrets.services.jellyfin?.password ?? secrets.admin.password;
  let response = await jellyseerrJellyfinLogin(username, password, false);

  if (!response.ok) {
    const text = await response.text();

    if (!text.includes("No hostname provided")) {
      throw new Error(
        `${serviceUrl(5055, "/api/v1/auth/jellyfin")} returned ${response.status}: ${text.slice(0, 240)}`
      );
    }

    response = await jellyseerrJellyfinLogin(username, password, true);
  }

  if (!response.ok) {
    const text = await response.text();
    throw new Error(
      `${serviceUrl(5055, "/api/v1/auth/jellyfin")} returned ${response.status}: ${text.slice(0, 240)}`
    );
  }

  const cookie = cookieFrom(response);

  if (!cookie) {
    throw new Error("Jellyseerr did not return a session cookie.");
  }

  const radarrDefaults = await defaultArrProfileForJellyseerr("radarr", secrets);
  const sonarrDefaults = await defaultArrProfileForJellyseerr("sonarr", secrets);

  await configureJellyseerrJellyfinSettings(cookie, jellyfinApiKey);

  await upsertJellyseerrArrSetting("radarr", cookie, {
    name: "Radarr",
    hostname: "radarr",
    port: 7878,
    apiKey: secrets.services.radarr?.apiKey,
    useSsl: false,
    baseUrl: "",
    externalUrl: "http://localhost:7878",
    activeProfileId: radarrDefaults.profileId,
    activeProfileName: radarrDefaults.profileName,
    activeDirectory: radarrDefaults.rootFolder,
    minimumAvailability: "released",
    tags: [],
    is4k: false,
    isDefault: true
  });

  await upsertJellyseerrArrSetting("sonarr", cookie, {
    name: "Sonarr",
    hostname: "sonarr",
    port: 8989,
    apiKey: secrets.services.sonarr?.apiKey,
    useSsl: false,
    baseUrl: "",
    externalUrl: "http://localhost:8989",
    activeProfileId: sonarrDefaults.profileId,
    activeProfileName: sonarrDefaults.profileName,
    activeDirectory: sonarrDefaults.rootFolder,
    activeAnimeProfileId: sonarrDefaults.profileId,
    activeAnimeProfileName: sonarrDefaults.profileName,
    activeAnimeDirectory: sonarrDefaults.rootFolder,
    activeLanguageProfileId: 1,
    activeAnimeLanguageProfileId: 1,
    animeSeriesType: "anime",
    seriesType: "standard",
    tags: [],
    animeTags: [],
    is4k: false,
    isDefault: true,
    enableSeasonFolders: true
  });

  try {
    const libraries = await jellyseerrRequest<Array<{ id: string }>>(
      "/api/v1/settings/jellyfin/library?sync=true",
      cookie,
      {
        method: "GET"
      }
    );
    const enabled = libraries.map((library) => library.id).filter(Boolean).join(",");

    if (enabled) {
      await jellyseerrRequest(`/api/v1/settings/jellyfin/library?enable=${encodeURIComponent(enabled)}`, cookie);
    }
  } catch {
    // Jellyseerr can still finish setup if the first library sync runs after Jellyfin's library scan.
  }

  await jellyseerrRequest("/api/v1/settings/initialize", cookie, { method: "POST" });
}

async function runProvisioning(): Promise<ProvisioningState> {
  const state: ProvisioningState = {
    status: "running",
    startedAt: now(),
    steps: cloneTemplate()
  };
  await writeState(state);

  try {
    const secrets = await requireSecrets();
    await updateStep(state, "seed-config", "running");
    const changedServices = await seedServiceConfigs(secrets);

    if (changedServices.length > 0) {
      await restartServices(changedServices);
      await updateStep(state, "seed-config", "configured", `Updated ${changedServices.join(", ")}.`);
    } else {
      await updateStep(state, "seed-config", "skipped", "Generated config already matches.");
    }

    await updateStep(state, "wait-services", "running");
    await waitForCoreApis();
    await updateStep(state, "wait-services", "configured", "All local service APIs responded.");

    await updateStep(state, "qbittorrent", "running");
    await configureQbittorrent(secrets);
    await updateStep(state, "qbittorrent", "configured", "Download paths and categories are ready.");

    await updateStep(state, "arr-apps", "running");
    await configureArrApps(secrets);
    await updateStep(state, "arr-apps", "configured", "Sonarr and Radarr can send downloads to qBittorrent.");

    await updateStep(state, "prowlarr", "running");
    await configureProwlarr(secrets);
    await updateStep(
      state,
      "prowlarr",
      "configured",
      "Prowlarr can use FlareSolverr and sync indexers into Sonarr and Radarr."
    );

    await updateStep(state, "bazarr", "running");
    await seedBazarrConfig(secrets);
    await restartServices(["bazarr"]);
    await waitForHttp(serviceUrl(6767, "/api/system/status"));
    await configureBazarr(secrets);
    await updateStep(
      state,
      "bazarr",
      "configured",
      "Bazarr points at Sonarr and Radarr with a default English subtitle profile."
    );

    await updateStep(state, "jellyfin", "running");
    const jellyfinApiKeys = await configureJellyfin(secrets);
    await configureJellyfinNotifications(secrets, jellyfinApiKeys.arrstack);
    await updateStep(
      state,
      "jellyfin",
      "configured",
      "Jellyfin admin, media libraries, and Arr import notifications are ready."
    );

    await updateStep(state, "jellyseerr", "running");
    await configureJellyseerr(secrets, jellyfinApiKeys.jellyseerr);
    await searchExistingRequests(secrets);
    await updateStep(
      state,
      "jellyseerr",
      "configured",
      "Jellyseerr is initialized, connected, and existing requests were searched."
    );

    state.status = "ready";
    state.finishedAt = now();
    await writeState(state);
    return state;
  } catch (error) {
    state.status = "failed";
    state.finishedAt = now();
    state.error = error instanceof Error ? error.message : "Provisioning failed.";

    const runningStep = state.steps.find((step) => step.status === "running");

    if (runningStep) {
      runningStep.status = "failed";
      runningStep.message = state.error;
      runningStep.updatedAt = now();
    }

    await writeState(state);
    throw error;
  }
}

export async function provisionStack(): Promise<ProvisioningState> {
  if (activeProvisioning) {
    return activeProvisioning;
  }

  activeProvisioning = runProvisioning().finally(() => {
    activeProvisioning = undefined;
  });

  return activeProvisioning;
}
