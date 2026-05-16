import cors from "cors";
import express from "express";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { z } from "zod";
import { SERVICE_CATALOG } from "../src/lib/catalog.js";
import { ensureBootstrapState, getAccessState, getBootstrapState, getSecrets, requireSecrets } from "./secrets.js";
import type { SecretsFile } from "./secrets.js";
import { getServiceRuntimes, runServiceAction, runStackAction } from "./orchestrator.js";
import { rootDir } from "./paths.js";
import { getProvisioningState, provisionStack } from "./provisioner.js";
import { generateWireGuardKeys, getSetupState, saveSetupState } from "./setup.js";

const app = express();
const port = Number(process.env.ARRSTACK_API_PORT ?? 4174);
const archiveSearchUrl = "https://archive.org/advancedsearch.php";

const actionSchema = z.object({
  action: z.enum(["start", "stop", "restart", "update"])
});

const stackActionSchema = z.object({
  action: z.enum(["start", "stop", "restart", "update"])
});

const allowedOrigins = new Set([
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4174",
  "http://127.0.0.1:4174"
]);

type ReadinessState = "ready" | "waiting" | "blocked";

interface ReadinessItem {
  id: string;
  label: string;
  state: ReadinessState;
  message?: string;
}

interface ArchiveDoc {
  identifier?: string;
  title?: string;
  publicdate?: string;
  item_size?: number;
  downloads?: number;
  btih?: string;
}

interface ArchiveSearchResponse {
  response?: {
    docs?: ArchiveDoc[];
  };
}

interface RadarrMovie {
  id?: number;
  imdbId?: string;
  monitored?: boolean;
  movieFile?: unknown;
  qualityProfileId?: number;
  title?: string;
  year?: number;
}

interface ArrQualityProfile {
  id?: number;
  name?: string;
}

interface RadarrRepairResult {
  repairedProfiles: number;
  searchedMovies: number;
}

interface BazarrHealthIssue {
  object?: string;
  issue?: string;
}

interface BazarrHealthResponse {
  data?: BazarrHealthIssue[];
}

interface BazarrLanguageProfile {
  profileId?: number;
}

interface BazarrSettings {
  general?: {
    enabled_providers?: unknown;
    movie_default_enabled?: boolean;
    movie_default_profile?: string | number;
    serie_default_enabled?: boolean;
    serie_default_profile?: string | number;
  };
}

interface JellyfinAuthResponse {
  AccessToken?: string;
  ServerId?: string;
  User?: JellyfinUser;
}

interface JellyfinSystemInfo {
  Id?: string;
  LocalAddress?: string;
  ServerName?: string;
}

interface JellyfinUser {
  Id?: string;
  Name?: string;
  ServerId?: string;
  PrimaryImageTag?: string;
}

function textQuery(value: unknown): string {
  if (Array.isArray(value)) {
    return String(value[0] ?? "");
  }

  return typeof value === "string" ? value : "";
}

function xml(value: string | number | undefined): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function cleanArchiveQuery(query: string): string {
  return query
    .replace(/[()[\]{}^~*?:\\/!+-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function torznabCaps(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<caps>
  <server title="ArrStack Internet Archive" version="0.1.0" />
  <limits max="30" default="30" />
  <searching>
    <search available="yes" supportedParams="q" />
    <movie-search available="yes" supportedParams="q,imdbid" />
    <tv-search available="yes" supportedParams="q,season,ep" />
  </searching>
  <categories>
    <category id="2000" name="Movies" />
    <category id="5000" name="TV" />
  </categories>
</caps>`;
}

function torznabFeed(docs: ArchiveDoc[]): string {
  const items = docs
    .filter((doc) => doc.identifier)
    .map((doc) => {
      const identifier = doc.identifier ?? "";
      const title = doc.title || identifier;
      const details = `https://archive.org/details/${encodeURIComponent(identifier)}`;
      const download = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(
        identifier
      )}_archive.torrent`;
      const size = Number.isFinite(doc.item_size) ? Number(doc.item_size) : 0;
      const pubDate = doc.publicdate ? new Date(doc.publicdate).toUTCString() : new Date().toUTCString();
      const seeders = Math.max(1, Number(doc.downloads ?? 1));

      return `<item>
  <title>${xml(title)}</title>
  <guid isPermaLink="false">archive:${xml(identifier)}</guid>
  <link>${xml(download)}</link>
  <comments>${xml(details)}</comments>
  <pubDate>${xml(pubDate)}</pubDate>
  <category>Movies</category>
  <size>${size}</size>
  <enclosure url="${xml(download)}" length="${size}" type="application/x-bittorrent" />
  <torznab:attr name="category" value="2000" />
  <torznab:attr name="seeders" value="${seeders}" />
  <torznab:attr name="peers" value="${seeders}" />
  ${doc.btih ? `<torznab:attr name="infohash" value="${xml(doc.btih)}" />` : ""}
</item>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed">
  <channel>
    <title>ArrStack Internet Archive</title>
    <description>Public media from Internet Archive for ArrStack.</description>
    <link>https://archive.org/</link>
    ${items}
  </channel>
</rss>`;
}

async function archiveSearch(query: string): Promise<ArchiveDoc[]> {
  const cleaned = cleanArchiveQuery(query);

  const params = new URLSearchParams({
    q: cleaned
      ? `title:(${cleaned}) AND format:("Archive BitTorrent") AND mediatype:(movies)`
      : `format:("Archive BitTorrent") AND mediatype:(movies)`,
    sort: "-downloads",
    rows: "30",
    output: "json"
  });

  for (const field of ["identifier", "title", "mediatype", "item_size", "downloads", "btih", "publicdate"]) {
    params.append("fl[]", field);
  }

  const response = await fetch(`${archiveSearchUrl}?${params.toString()}`, {
    headers: {
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    return [];
  }

  const payload = (await response.json()) as ArchiveSearchResponse;
  return payload.response?.docs ?? [];
}

async function titleForImdbId(imdbId: string): Promise<string> {
  if (!imdbId) {
    return "";
  }

  const secrets = await getSecrets();
  const radarrKey = secrets?.services.radarr?.apiKey;

  if (!radarrKey) {
    return "";
  }

  const movies = await arrJson<RadarrMovie[]>(7878, "/api/v3/movie", radarrKey);
  const movie = movies?.find((item) => item.imdbId?.toLowerCase() === imdbId.toLowerCase());

  if (!movie?.title) {
    return "";
  }

  return movie.year ? `${movie.title} ${movie.year}` : movie.title;
}

async function torznabAuthorized(request: express.Request): Promise<boolean> {
  const secrets = await getSecrets();
  const provided = textQuery(request.query.apikey);

  if (!secrets || !provided) {
    return false;
  }

  return [secrets.services.prowlarr?.apiKey, secrets.services.radarr?.apiKey, secrets.services.sonarr?.apiKey]
    .filter(Boolean)
    .includes(provided);
}

async function arrFetch(
  port: number,
  pathName: string,
  apiKey: string,
  options: RequestInit = {},
  timeoutMs = 3000
): Promise<Response | undefined> {
  try {
    const headers = new Headers(options.headers);
    headers.set("X-Api-Key", apiKey);

    if (options.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const response = await fetch(`http://127.0.0.1:${port}${pathName}`, {
      ...options,
      headers,
      signal: options.signal ?? AbortSignal.timeout(timeoutMs)
    });

    if (!response.ok) {
      return undefined;
    }

    return response;
  } catch {
    return undefined;
  }
}

async function arrJson<T>(port: number, pathName: string, apiKey: string): Promise<T | undefined> {
  const response = await arrFetch(port, pathName, apiKey);

  if (!response) {
    return undefined;
  }

  try {
    return (await response.json()) as T;
  } catch {
    return undefined;
  }
}

async function arrJsonRequest<T>(
  port: number,
  pathName: string,
  apiKey: string,
  options: RequestInit = {}
): Promise<T | undefined> {
  const response = await arrFetch(port, pathName, apiKey, options, 10000);

  if (!response) {
    return undefined;
  }

  const text = await response.text().catch(() => "");

  if (!text) {
    return undefined;
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

async function defaultArrQualityProfile(
  port: number,
  apiKey: string
): Promise<{ id: number; name: string } | undefined> {
  const profiles = await arrJson<ArrQualityProfile[]>(port, "/api/v3/qualityprofile", apiKey);
  const profile =
    profiles?.find(
      (item) =>
        typeof item.id === "number" &&
        typeof item.name === "string" &&
        item.name.toLowerCase() === "any"
    ) ?? profiles?.find((item) => typeof item.id === "number");

  if (!profile || typeof profile.id !== "number") {
    return undefined;
  }

  return {
    id: profile.id,
    name: profile.name ?? "Default"
  };
}

async function repairRadarrMissingMovieProfiles(secrets: SecretsFile): Promise<RadarrRepairResult> {
  const apiKey = secrets.services.radarr?.apiKey;

  if (!apiKey) {
    return { repairedProfiles: 0, searchedMovies: 0 };
  }

  const defaultProfile = await defaultArrQualityProfile(7878, apiKey);
  const movies = await arrJson<RadarrMovie[]>(7878, "/api/v3/movie", apiKey);

  if (!defaultProfile || !movies) {
    return { repairedProfiles: 0, searchedMovies: 0 };
  }

  const missingMovieIds: number[] = [];
  let repairedProfiles = 0;

  for (const movie of movies) {
    if (movie.monitored === false || movie.movieFile || typeof movie.id !== "number") {
      continue;
    }

    missingMovieIds.push(movie.id);

    if (movie.qualityProfileId !== defaultProfile.id) {
      const updated = await arrJsonRequest<unknown>(7878, `/api/v3/movie/${movie.id}`, apiKey, {
        method: "PUT",
        body: JSON.stringify({
          ...movie,
          qualityProfileId: defaultProfile.id,
          monitored: true
        })
      });

      if (updated !== undefined) {
        repairedProfiles += 1;
      }
    }
  }

  if (missingMovieIds.length === 0) {
    return { repairedProfiles, searchedMovies: 0 };
  }

  const command = await arrJsonRequest<unknown>(7878, "/api/v3/command", apiKey, {
    method: "POST",
    body: JSON.stringify({
      name: "MoviesSearch",
      movieIds: missingMovieIds
    })
  });

  return {
    repairedProfiles,
    searchedMovies: command === undefined ? 0 : missingMovieIds.length
  };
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

async function authenticateJellyfinFromSecrets(): Promise<JellyfinAuthResponse> {
  const secrets = await requireSecrets();
  const username = secrets.services.jellyfin?.username ?? secrets.admin.username;
  const password = secrets.services.jellyfin?.password ?? secrets.admin.password;
  const auth = await fetch("http://127.0.0.1:8096/Users/AuthenticateByName", {
    method: "POST",
    headers: {
      Authorization: jellyfinAuthHeader(),
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      Username: username,
      Pw: password
    }),
    signal: AbortSignal.timeout(10000)
  });

  if (!auth.ok) {
    throw new Error(`Jellyfin authentication returned ${auth.status}.`);
  }

  return (await auth.json()) as JellyfinAuthResponse;
}

async function getJellyfinSystemInfo(accessToken: string): Promise<JellyfinSystemInfo> {
  const info = await fetch("http://127.0.0.1:8096/System/Info", {
    headers: {
      Authorization: jellyfinAuthHeader(accessToken)
    },
    signal: AbortSignal.timeout(10000)
  });

  if (!info.ok) {
    throw new Error(`Jellyfin system info returned ${info.status}.`);
  }

  return (await info.json()) as JellyfinSystemInfo;
}

async function refreshJellyfinFromSecrets(): Promise<void> {
  const payload = await authenticateJellyfinFromSecrets();

  if (!payload.AccessToken) {
    throw new Error("Jellyfin authentication did not return an access token.");
  }

  const refresh = await fetch("http://127.0.0.1:8096/Library/Refresh", {
    method: "POST",
    headers: {
      Authorization: jellyfinAuthHeader(payload.AccessToken)
    },
    signal: AbortSignal.timeout(10000)
  });

  if (!refresh.ok && refresh.status !== 204) {
    throw new Error(`Jellyfin library refresh returned ${refresh.status}.`);
  }
}

const jellyfinProxyPrefixes = [
  "/albums",
  "/artists",
  "/audio",
  "/auth",
  "/branding",
  "/channels",
  "/collections",
  "/devices",
  "/displaypreferences",
  "/emby",
  "/environment",
  "/genres",
  "/imagebyname",
  "/items",
  "/library",
  "/livetv",
  "/movies",
  "/musicgenres",
  "/packages",
  "/persons",
  "/playlists",
  "/plugins",
  "/repositories",
  "/scheduledtasks",
  "/search",
  "/sessions",
  "/shows",
  "/socket",
  "/studios",
  "/subtitle",
  "/syncplay",
  "/system",
  "/trailers",
  "/tvshows",
  "/users",
  "/userviews",
  "/videos",
  "/web",
  "/years"
];

const proxyRequestHeaderBlocklist = new Set([
  "accept-encoding",
  "connection",
  "content-length",
  "host",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade"
]);

const proxyResponseHeaderBlocklist = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade"
]);

function isJellyfinProxyPath(pathName: string): boolean {
  const lowerPath = pathName.toLowerCase();

  return jellyfinProxyPrefixes.some((prefix) => lowerPath === prefix || lowerPath.startsWith(`${prefix}/`));
}

function requestOrigin(request: express.Request): string {
  const host = request.get("host") ?? `127.0.0.1:${port}`;
  const protocol = request.protocol || "http";

  return `${protocol}://${host}`;
}

function proxyRequestHeaders(request: express.Request): Headers {
  const headers = new Headers();

  for (const [name, value] of Object.entries(request.headers)) {
    const lowerName = name.toLowerCase();

    if (value === undefined || proxyRequestHeaderBlocklist.has(lowerName)) {
      continue;
    }

    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }

  headers.set("X-Forwarded-Host", request.get("host") ?? `127.0.0.1:${port}`);
  headers.set("X-Forwarded-Proto", request.protocol || "http");

  return headers;
}

function rewriteJellyfinLocation(value: string, request: express.Request): string {
  const origin = requestOrigin(request);

  return value.replaceAll("http://127.0.0.1:8096", origin).replaceAll("http://localhost:8096", origin);
}

async function proxyJellyfinRequest(
  request: express.Request,
  response: express.Response,
  next: express.NextFunction
): Promise<void> {
  try {
    const target = new URL(request.originalUrl, "http://127.0.0.1:8096");
    const init: RequestInit & { duplex?: "half" } = {
      headers: proxyRequestHeaders(request),
      method: request.method,
      redirect: "manual"
    };

    if (!["GET", "HEAD"].includes(request.method.toUpperCase())) {
      init.body = request as unknown as BodyInit;
      init.duplex = "half";
    }

    const proxyResponse = await fetch(target, init);

    response.status(proxyResponse.status);
    proxyResponse.headers.forEach((value, name) => {
      const lowerName = name.toLowerCase();

      if (proxyResponseHeaderBlocklist.has(lowerName)) {
        return;
      }

      response.setHeader(name, lowerName === "location" ? rewriteJellyfinLocation(value, request) : value);
    });

    if (!proxyResponse.body) {
      response.end();
      return;
    }

    Readable.fromWeb(proxyResponse.body as unknown as NodeReadableStream<Uint8Array>).pipe(response);
  } catch (error) {
    if (error instanceof TypeError) {
      response.status(502).type("text/plain").send("Jellyfin is not reachable.");
      return;
    }

    next(error);
  }
}

function jellyfinHandoffHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Opening Jellyfin</title>
    <style>
      :root { color-scheme: dark; background: #070908; color: #f4f0e8; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      body { min-height: 100vh; display: grid; place-items: center; margin: 0; }
      main { display: grid; gap: 12px; justify-items: center; }
      .spinner { width: 30px; height: 30px; border: 3px solid #2d3432; border-top-color: #37e2d0; border-radius: 50%; animation: spin 0.8s linear infinite; }
      .error { color: #f09a8d; max-width: 34rem; text-align: center; }
      @keyframes spin { to { transform: rotate(360deg); } }
    </style>
  </head>
  <body>
    <main>
      <div class="spinner" aria-hidden="true"></div>
      <strong>Opening Jellyfin</strong>
      <p id="status">Signing in with the generated ArrStack login.</p>
    </main>
    <script>
      (async () => {
        const response = await fetch("/api/jellyfin/session", {
          cache: "no-store",
          credentials: "same-origin"
        });

        if (!response.ok) {
          throw new Error("Jellyfin session returned " + response.status + ".");
        }

        const session = await response.json();
        const origin = window.location.origin;
        const now = Date.now();
        const server = {
          AccessToken: session.accessToken,
          DateLastAccessed: now,
          Id: session.serverId,
          LastConnectionMode: 2,
          LocalAddress: origin,
          ManualAddress: origin,
          Name: session.serverName || "ArrStack Jellyfin",
          RemoteAddress: origin,
          UserId: session.userId
        };
        const stored = JSON.parse(localStorage.getItem("jellyfin_credentials") || "{}");
        const servers = Array.isArray(stored.Servers) ? stored.Servers.filter((item) => item && item.Id !== session.serverId) : [];

        localStorage.setItem("jellyfin_credentials", JSON.stringify({
          ...stored,
          Servers: [server, ...servers]
        }));

        if (session.user) {
          localStorage.setItem("user-" + session.userId + "-" + session.serverId, JSON.stringify(session.user));
        }

        window.location.replace("/web/index.html" + window.location.search + window.location.hash);
      })().catch((error) => {
        const status = document.getElementById("status");

        if (status) {
          status.className = "error";
          status.textContent = error instanceof Error ? error.message : "Jellyfin could not be opened.";
        }
      });
    </script>
  </body>
</html>`;
}

async function bazarrJson<T>(pathName: string, apiKey: string): Promise<T | undefined> {
  try {
    const response = await fetch(`http://127.0.0.1:6767${pathName}`, {
      headers: {
        "X-API-KEY": apiKey
      },
      signal: AbortSignal.timeout(3000)
    });

    if (!response.ok) {
      return undefined;
    }

    return (await response.json()) as T;
  } catch {
    return undefined;
  }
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

async function searchSourceReadiness(online: Set<string>): Promise<ReadinessItem> {
  if (!online.has("radarr")) {
    return {
      id: "search-sources",
      label: "Movie search source",
      state: "waiting",
      message: "Waiting for Radarr before checking movie search sources."
    };
  }

  const secrets = await getSecrets();
  const radarrKey = secrets?.services.radarr?.apiKey;

  if (!radarrKey) {
    return {
      id: "search-sources",
      label: "Movie search source",
      state: "blocked",
      message: "Movie search source status needs a generated Radarr API key."
    };
  }

  const radarrIndexers = await arrJson<
    Array<{ enable?: boolean; enableAutomaticSearch?: boolean; enableInteractiveSearch?: boolean }>
  >(7878, "/api/v3/indexer", radarrKey);
  const radarrReady = Boolean(
    radarrIndexers?.some(
      (indexer) =>
        indexer.enable !== false &&
        (indexer.enableAutomaticSearch !== false || indexer.enableInteractiveSearch !== false)
    )
  );

  if (radarrReady) {
    return {
      id: "search-sources",
      label: "Movie search source",
      state: "ready",
      message: "Radarr has an enabled movie search source."
    };
  }

  return {
    id: "search-sources",
    label: "Movie search source",
    state: "blocked",
    message:
      "No enabled movie search source is available yet. ArrStack will add its Internet Archive source during Start & configure, or you can add more legal sources in Prowlarr."
  };
}

async function subtitleReadiness(online: Set<string>): Promise<ReadinessItem> {
  if (!online.has("bazarr")) {
    return {
      id: "subtitle-automation",
      label: "Subtitle automation",
      state: "waiting",
      message: "Waiting for Bazarr before checking subtitle automation."
    };
  }

  const secrets = await getSecrets();
  const bazarrKey = secrets?.services.bazarr?.apiKey;

  if (!bazarrKey) {
    return {
      id: "subtitle-automation",
      label: "Subtitle automation",
      state: "blocked",
      message: "Subtitle automation needs a generated Bazarr API key."
    };
  }

  const [health, profiles, settings] = await Promise.all([
    bazarrJson<BazarrHealthResponse>("/api/system/health", bazarrKey),
    bazarrJson<BazarrLanguageProfile[]>("/api/system/languages/profiles", bazarrKey),
    bazarrJson<BazarrSettings>("/api/system/settings", bazarrKey)
  ]);

  if (!health || !profiles || !settings) {
    return {
      id: "subtitle-automation",
      label: "Subtitle automation",
      state: "waiting",
      message: "Waiting for Bazarr readiness data."
    };
  }

  const issues = health.data ?? [];
  const languageIssue = issues.find((item) => {
    const object = item.object?.toLowerCase() ?? "";
    const issue = item.issue?.toLowerCase() ?? "";
    return object.includes("languages profile") || issue.includes("languages profile");
  });
  const hasProfile = profiles.some((profile) => typeof profile.profileId === "number");
  const providers = stringList(settings.general?.enabled_providers);
  const hasDefaults =
    settings.general?.movie_default_enabled === true &&
    settings.general.movie_default_profile !== "" &&
    settings.general?.serie_default_enabled === true &&
    settings.general.serie_default_profile !== "";

  if (!hasProfile || languageIssue) {
    return {
      id: "subtitle-automation",
      label: "Subtitle automation",
      state: "blocked",
      message:
        languageIssue?.issue ??
        "Bazarr can see Sonarr and Radarr, but it does not have a subtitle language profile yet."
    };
  }

  if (!hasDefaults) {
    return {
      id: "subtitle-automation",
      label: "Subtitle automation",
      state: "blocked",
      message: "Bazarr has a subtitle profile, but it is not assigned as the default for new media yet."
    };
  }

  if (providers.length === 0) {
    return {
      id: "subtitle-automation",
      label: "Subtitle automation",
      state: "blocked",
      message: "Bazarr has no subtitle provider enabled yet."
    };
  }

  return {
    id: "subtitle-automation",
    label: "Subtitle automation",
    state: "ready",
    message: "Bazarr has a default subtitle profile and provider."
  };
}

app.disable("x-powered-by");
app.use(
  cors({
    allowedHeaders: ["Content-Type"],
    methods: ["GET", "POST"],
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error("Origin is not allowed by ArrStack."));
    }
  })
);

app.get(/^\/jellyfin-handoff(?:\/.*)?$/, (_request, response) => {
  response.type("html").send(jellyfinHandoffHtml());
});

app.use((request, response, next) => {
  if (!isJellyfinProxyPath(request.path)) {
    next();
    return;
  }

  void proxyJellyfinRequest(request, response, next);
});

app.use(express.json({ limit: "64kb" }));

app.get("/api/catalog", (_request, response) => {
  response.json({
    services: SERVICE_CATALOG
  });
});

app.get("/api/jellyfin/session", async (_request, response, next) => {
  try {
    const auth = await authenticateJellyfinFromSecrets();

    if (!auth.AccessToken || !auth.User?.Id) {
      throw new Error("Jellyfin authentication did not return a browser session.");
    }

    const system = await getJellyfinSystemInfo(auth.AccessToken);
    const serverId = auth.ServerId ?? auth.User.ServerId ?? system.Id;

    if (!serverId) {
      throw new Error("Jellyfin did not return a server id.");
    }

    response.setHeader("Cache-Control", "no-store");
    response.json({
      accessToken: auth.AccessToken,
      serverId,
      serverName: system.ServerName ?? "ArrStack Jellyfin",
      user: {
        ...auth.User,
        ServerId: auth.User.ServerId ?? serverId
      },
      userId: auth.User.Id,
      username: auth.User.Name
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/bootstrap", async (_request, response, next) => {
  try {
    response.json(await getBootstrapState());
  } catch (error) {
    next(error);
  }
});

app.post("/api/bootstrap", async (_request, response, next) => {
  try {
    response.json(await ensureBootstrapState());
  } catch (error) {
    next(error);
  }
});

app.get("/api/access", async (_request, response, next) => {
  try {
    response.json(await getAccessState());
  } catch (error) {
    next(error);
  }
});

app.get("/api/setup", async (_request, response, next) => {
  try {
    response.json(await getSetupState());
  } catch (error) {
    next(error);
  }
});

app.post("/api/setup", async (request, response, next) => {
  try {
    response.json(await saveSetupState(request.body));
  } catch (error) {
    next(error);
  }
});

app.post("/api/setup/generate-keys", async (_request, response, next) => {
  try {
    response.json(await generateWireGuardKeys());
  } catch (error) {
    next(error);
  }
});

app.get("/api/status", async (_request, response, next) => {
  try {
    response.json({
      generatedAt: new Date().toISOString(),
      services: await getServiceRuntimes()
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/provisioning", async (_request, response, next) => {
  try {
    response.json(await getProvisioningState());
  } catch (error) {
    next(error);
  }
});

app.post("/api/provisioning/run", async (_request, response, next) => {
  try {
    response.json(await provisionStack());
  } catch (error) {
    next(error);
  }
});

app.post("/api/services/:id/actions", async (request, response, next) => {
  try {
    const { action } = actionSchema.parse(request.body);
    response.json(await runServiceAction(request.params.id, action));
  } catch (error) {
    next(error);
  }
});

app.post("/api/stack/actions", async (request, response, next) => {
  try {
    const { action } = stackActionSchema.parse(request.body);
    const setup = await getSetupState();

    if (action !== "stop" && !setup.complete) {
      response.status(409).json({
        error: "Save a complete VPN config before starting the stack."
      });
      return;
    }

    const result = await runStackAction(action);

    if (action !== "stop") {
      await provisionStack();
    }

    response.json(result);
  } catch (error) {
    next(error);
  }
});

app.get("/api/torznab/internetarchive", async (request, response, next) => {
  try {
    if (!(await torznabAuthorized(request))) {
      response.status(401).type("text/plain").send("Unauthorized");
      return;
    }

    const searchType = textQuery(request.query.t).toLowerCase();

    if (searchType === "caps") {
      response.type("application/xml").send(torznabCaps());
      return;
    }

    const query = textQuery(request.query.q) || (await titleForImdbId(textQuery(request.query.imdbid)));

    if (!query && ["movie", "tvsearch"].includes(searchType)) {
      response.type("application/rss+xml").send(torznabFeed([]));
      return;
    }

    const docs = await archiveSearch(query);
    response.type("application/rss+xml").send(torznabFeed(docs));
  } catch (error) {
    next(error);
  }
});

app.post("/api/hooks/media-import", async (request, response, next) => {
  try {
    const secrets = await requireSecrets();
    const provided = String(request.header("X-ArrStack-Token") ?? "") || textQuery(request.query.token);

    if (!secrets.webhookToken || provided !== secrets.webhookToken) {
      response.status(403).json({ error: "Invalid hook token." });
      return;
    }

    const source = textQuery(request.query.source).toLowerCase() || "arr";
    const radarrRepair = source === "radarr" ? await repairRadarrMissingMovieProfiles(secrets) : undefined;
    let refreshed = false;
    let refreshError: string | undefined;

    try {
      await refreshJellyfinFromSecrets();
      refreshed = true;
    } catch (error) {
      refreshError = error instanceof Error ? error.message : "Jellyfin refresh failed.";
    }

    response.json({
      ok: true,
      source,
      refreshed: refreshed ? "jellyfin" : "pending",
      ...(refreshError ? { refreshError } : {}),
      ...(radarrRepair ? { radarr: radarrRepair } : {})
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/media/overview", async (_request, response, next) => {
  try {
    const bootstrap = await getBootstrapState();
    const runtimes = await getServiceRuntimes();
    const online = new Set(
      runtimes.filter((service) => service.status === "online").map((service) => service.id)
    );
    const sourceReadiness = await searchSourceReadiness(online);
    const subtitles = await subtitleReadiness(online);

    response.json({
      readiness: [
        {
          id: "control-plane",
          label: "Control plane",
          state: bootstrap.bootstrapped ? "ready" : "blocked"
        },
        {
          id: "library",
          label: "Library playback",
          state: online.has("jellyfin") ? "ready" : "waiting"
        },
        {
          id: "requests",
          label: "Request intake",
          state: online.has("jellyseerr") ? "ready" : "waiting"
        },
        {
          id: "automation",
          label: "Arr automation",
          state:
            online.has("sonarr") && online.has("radarr") && online.has("prowlarr") && online.has("flaresolverr")
              ? "ready"
              : "waiting"
        },
        sourceReadiness,
        subtitles,
        {
          id: "download-boundary",
          label: "Download boundary",
          state: online.has("gluetun") && online.has("qbittorrent") ? "ready" : "waiting"
        }
      ],
      lanes: [
        {
          label: "Discover",
          services: ["jellyseerr", "prowlarr", "flaresolverr"]
        },
        {
          label: "Organize",
          services: ["sonarr", "radarr", "bazarr"]
        },
        {
          label: "Acquire",
          services: ["gluetun", "qbittorrent"]
        },
        {
          label: "Watch",
          services: ["jellyfin"]
        }
      ]
    });
  } catch (error) {
    next(error);
  }
});

app.use("/api", (_request, response) => {
  response.status(404).json({ error: "API route not found." });
});

const clientDist = path.join(rootDir, "dist", "client");
app.use(express.static(clientDist));
app.get(/.*/, (_request, response) => {
  response.sendFile(path.join(clientDist, "index.html"));
});

app.use(
  (
    error: unknown,
    _request: express.Request,
    response: express.Response,
    _next: express.NextFunction
  ) => {
    const message =
      error instanceof z.ZodError
        ? error.issues.map((issue) => issue.message).join(" ")
        : error instanceof Error
          ? error.message
          : "Unknown server error";
    response.status(400).json({ error: message });
  }
);

app.listen(port, "0.0.0.0", () => {
  console.log(`ArrStack API listening on http://0.0.0.0:${port}`);
});
