import cors from "cors";
import express from "express";
import path from "node:path";
import { z } from "zod";
import { SERVICE_CATALOG } from "../src/lib/catalog.js";
import { ensureBootstrapState, getAccessState, getBootstrapState, getSecrets } from "./secrets.js";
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
  imdbId?: string;
  title?: string;
  year?: number;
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

async function arrJson<T>(port: number, pathName: string, apiKey: string): Promise<T | undefined> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${pathName}`, {
      headers: {
        "X-Api-Key": apiKey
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
app.use(express.json({ limit: "64kb" }));

app.get("/api/catalog", (_request, response) => {
  response.json({
    services: SERVICE_CATALOG
  });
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

app.listen(port, () => {
  console.log(`ArrStack API listening on http://127.0.0.1:${port}`);
});
