export type ServiceCategory =
  | "request"
  | "library"
  | "automation"
  | "indexing"
  | "download"
  | "subtitles"
  | "network";

export type CredentialStrategy =
  | "api-key"
  | "generated-password"
  | "first-run"
  | "none";

export type ServiceCapability =
  | "watch"
  | "request"
  | "search"
  | "index"
  | "download"
  | "organize"
  | "subtitle"
  | "vpn";

export interface StackService {
  id: string;
  name: string;
  image: string;
  category: ServiceCategory;
  port: number;
  containerPort: number;
  urlPath: string;
  healthPath: string;
  description: string;
  role: string;
  credentialStrategy: CredentialStrategy;
  capabilities: ServiceCapability[];
  dependsOn: string[];
  docsUrl: string;
  accent: string;
}

export const SERVICE_CATALOG: StackService[] = [
  {
    id: "jellyseerr",
    name: "Jellyseerr",
    image: "fallenbagel/jellyseerr",
    category: "request",
    port: 5055,
    containerPort: 5055,
    urlPath: "/",
    healthPath: "/api/v1/status",
    description: "Request intake and user-facing discovery for Jellyfin libraries.",
    role: "Requests",
    credentialStrategy: "first-run",
    capabilities: ["request", "search"],
    dependsOn: ["jellyfin", "sonarr", "radarr"],
    docsUrl: "https://docs.jellyseerr.dev/",
    accent: "#F26D5B"
  },
  {
    id: "jellyfin",
    name: "Jellyfin",
    image: "jellyfin/jellyfin",
    category: "library",
    port: 8096,
    containerPort: 8096,
    urlPath: "/web",
    healthPath: "/System/Info/Public",
    description: "Streaming server for owned, public-domain, or licensed media.",
    role: "Playback",
    credentialStrategy: "first-run",
    capabilities: ["watch"],
    dependsOn: [],
    docsUrl: "https://jellyfin.org/docs/",
    accent: "#7C5CFF"
  },
  {
    id: "sonarr",
    name: "Sonarr",
    image: "lscr.io/linuxserver/sonarr",
    category: "automation",
    port: 8989,
    containerPort: 8989,
    urlPath: "/",
    healthPath: "/ping",
    description: "Series library automation and calendar management.",
    role: "TV automation",
    credentialStrategy: "api-key",
    capabilities: ["organize"],
    dependsOn: ["prowlarr", "qbittorrent"],
    docsUrl: "https://wiki.servarr.com/sonarr",
    accent: "#3FB7A3"
  },
  {
    id: "radarr",
    name: "Radarr",
    image: "lscr.io/linuxserver/radarr",
    category: "automation",
    port: 7878,
    containerPort: 7878,
    urlPath: "/",
    healthPath: "/ping",
    description: "Movie library automation and quality profile management.",
    role: "Movie automation",
    credentialStrategy: "api-key",
    capabilities: ["organize"],
    dependsOn: ["prowlarr", "qbittorrent"],
    docsUrl: "https://wiki.servarr.com/radarr",
    accent: "#34A0A4"
  },
  {
    id: "prowlarr",
    name: "Prowlarr",
    image: "lscr.io/linuxserver/prowlarr",
    category: "indexing",
    port: 9696,
    containerPort: 9696,
    urlPath: "/",
    healthPath: "/ping",
    description: "Indexer manager that syncs lawful sources into Sonarr and Radarr.",
    role: "Indexing",
    credentialStrategy: "api-key",
    capabilities: ["index", "search"],
    dependsOn: [],
    docsUrl: "https://wiki.servarr.com/prowlarr",
    accent: "#F7C948"
  },
  {
    id: "flaresolverr",
    name: "FlareSolverr",
    image: "ghcr.io/flaresolverr/flaresolverr",
    category: "indexing",
    port: 8191,
    containerPort: 8191,
    urlPath: "/",
    healthPath: "/",
    description: "Challenge solver used by Prowlarr for indexers protected by browser checks.",
    role: "Indexer proxy",
    credentialStrategy: "none",
    capabilities: ["index", "search"],
    dependsOn: ["prowlarr"],
    docsUrl: "https://github.com/FlareSolverr/FlareSolverr",
    accent: "#FF8A3D"
  },
  {
    id: "qbittorrent",
    name: "qBittorrent",
    image: "lscr.io/linuxserver/qbittorrent",
    category: "download",
    port: 8080,
    containerPort: 8080,
    urlPath: "/",
    healthPath: "/api/v2/app/version",
    description: "Download client isolated behind the VPN network namespace.",
    role: "Downloads",
    credentialStrategy: "generated-password",
    capabilities: ["download"],
    dependsOn: ["gluetun"],
    docsUrl: "https://github.com/qbittorrent/qBittorrent/wiki",
    accent: "#4C9AFF"
  },
  {
    id: "bazarr",
    name: "Bazarr",
    image: "lscr.io/linuxserver/bazarr",
    category: "subtitles",
    port: 6767,
    containerPort: 6767,
    urlPath: "/",
    healthPath: "/api/system/status",
    description: "Subtitle management for Sonarr and Radarr libraries.",
    role: "Subtitles",
    credentialStrategy: "api-key",
    capabilities: ["subtitle"],
    dependsOn: ["sonarr", "radarr"],
    docsUrl: "https://wiki.bazarr.media/",
    accent: "#EF8A17"
  },
  {
    id: "gluetun",
    name: "Gluetun",
    image: "qmcgaw/gluetun",
    category: "network",
    port: 8000,
    containerPort: 8000,
    urlPath: "/v1/openvpn/status",
    healthPath: "/v1/openvpn/status",
    description: "VPN boundary for download traffic and network health checks.",
    role: "VPN tunnel",
    credentialStrategy: "none",
    capabilities: ["vpn"],
    dependsOn: [],
    docsUrl: "https://github.com/qdm12/gluetun-wiki",
    accent: "#1D7A8C"
  }
];

export const SERVICE_BY_ID = new Map(SERVICE_CATALOG.map((service) => [service.id, service]));

export function getLocalServiceUrl(service: StackService): string {
  return `http://127.0.0.1:${service.port}${service.urlPath}`;
}

export function getCategoryLabel(category: ServiceCategory): string {
  const labels: Record<ServiceCategory, string> = {
    automation: "Automation",
    download: "Downloads",
    indexing: "Indexing",
    library: "Library",
    network: "Network",
    request: "Requests",
    subtitles: "Subtitles"
  };

  return labels[category];
}
