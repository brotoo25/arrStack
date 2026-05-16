# AGENTS.md

Guidance for coding agents working in this repository.

## Project Overview

ArrStack is a local web control plane for a single Docker Compose media stack. The product should feel like one app, but the stack must keep each upstream project in its own independently upgradeable container.

Core services:

- Jellyseerr: user-facing request and discovery flow.
- Jellyfin: playback library.
- Radarr: movie automation.
- Sonarr: TV automation.
- Prowlarr: indexer management and sync into Radarr/Sonarr.
- FlareSolverr: challenge solver for protected Prowlarr indexers.
- Bazarr: subtitle management.
- qBittorrent: download client.
- Gluetun: VPN boundary for qBittorrent traffic.

Do not bundle media, indexers, trackers, VPN credentials, or sources. Users are responsible for lawful sources and lawful media access.

## Important Paths

- `src/`: React frontend.
- `src/App.tsx`: main dashboard, setup flow, stack controls, service module cards, credential dialogs.
- `src/lib/catalog.ts`: service catalog, ports, health paths, credential strategies, capabilities.
- `server/`: local Express API and orchestration logic.
- `server/index.ts`: API routes, readiness overview, stack action endpoint.
- `server/orchestrator.ts`: Docker Compose status/actions. Uses the `arrstack` Compose project name.
- `server/provisioner.ts`: cross-service provisioning and automation.
- `server/secrets.ts`: generated credentials, access state, `.arrstack/arrstack.env` generation.
- `server/setup.ts`: WireGuard setup parsing and key generation.
- `server/paths.ts`: canonical local paths.
- `docker/compose.media.yml`: single Compose stack definition.
- `docs/ARCHITECTURE.md`: architectural notes.
- `.arrstack/`: generated local config/secrets/provisioning state. Ignored by git.
- `data/`: generated media/download folders. Ignored by git.

## Commands

Install and run:

```bash
docker compose up -d --build
```

Build and validate:

```bash
npm run build
npm run compose:config -- --quiet
```

Compose stack:

```bash
npm run compose:up
npm run compose:down
```

Development server:

```bash
npm install
npm run bootstrap
npm run dev
```

The dashboard stack actions run Docker Compose against project `arrstack`. Stack lifecycle belongs at the stack level: start, stop, restart, and update the whole stack. Service cards are modules inside the stack: open, credentials, and individual image update.

## Provisioning Responsibilities

`server/provisioner.ts` is responsible for making the stack usable without manual setup inside the upstream apps:

- Seed API keys and generated web logins for Sonarr, Radarr, and Prowlarr.
- Configure qBittorrent categories and download paths.
- Configure Radarr/Sonarr root folders and qBittorrent download clients.
- Configure Prowlarr applications for Radarr/Sonarr.
- Configure Prowlarr default public indexers when the running Prowlarr schema supports them.
- Configure the Prowlarr FlareSolverr indexer proxy using an internal `arrstack-flaresolverr` tag.
- Configure Bazarr to connect to Radarr/Sonarr.
- Initialize Jellyfin, add `/media/Movies` and `/media/TV`, refresh libraries, and create a Jellyfin API key.
- Configure Radarr/Sonarr Emby/Jellyfin notifications so imports refresh Jellyfin with path mappings:
  - Radarr `/movies` to Jellyfin `/media/Movies`.
  - Sonarr `/tv` to Jellyfin `/media/TV`.
- Configure the ArrStack import webhook in Radarr/Sonarr. Radarr should call it when movies are added and when imports complete so ArrStack can repair missing movie profiles, re-search new requests, and refresh Jellyfin.
- Initialize Jellyseerr with Jellyfin, Radarr, and Sonarr settings.
- Configure Jellyseerr's Jellyfin internal URL as `jellyfin:8096` and external browser URL as `http://127.0.0.1:8096`, so "Play on Jellyfin" opens the reachable Jellyfin web app instead of Jellyseerr's host.
- Search existing missing requests after provisioning.

Provisioning must be idempotent. Rerunning it should repair missing settings without destroying user data or generated credentials.

## Secrets and Generated State

Generated credentials live in `.arrstack/secrets.json`. Environment values live in `.arrstack/arrstack.env`. Do not commit either.

The frontend may reveal generated credentials through credential dialogs, but setup screens should not expose values that can be generated or managed automatically. Keep sensitive values hidden by default and copyable when needed.

WireGuard private key material should stay local. The setup flow can generate local keys and expose only the client public key for VPN-provider configuration.

## Docker and Paths

The Compose stack is named `arrstack`.

Important container paths:

- qBittorrent sees downloads at `/downloads`.
- Radarr sees movies at `/movies` and downloads at `/downloads`.
- Sonarr sees TV at `/tv` and downloads at `/downloads`.
- Jellyfin sees media at `/media` read-only.
- Bazarr sees movies at `/movies` and TV at `/tv`.

Important host paths:

- `data/downloads`
- `data/media/Movies`
- `data/media/TV`
- `.arrstack/config`

Keep path mappings consistent across qBittorrent, Radarr, Sonarr, Jellyfin, Jellyseerr, and Bazarr.

Radarr and Sonarr must be able to reach the ArrStack API from inside their containers through `host.docker.internal`; keep the Compose `extra_hosts` entries in place when changing the stack.

## Frontend Conventions

- Keep the app as an operational dashboard, not a landing page.
- Primary lifecycle controls are stack-level controls.
- Service cards represent modules in the stack.
- Credentials are available through per-service dialogs.
- Password fields should be hidden by default with show/copy controls.
- Avoid explanatory walls of text inside the UI. Prefer concise operational labels.
- Use icons from `lucide-react` for actions.

## Backend Conventions

- Keep local API routes under `server/index.ts`.
- Prefer backend connectors over asking users to manually configure upstream apps.
- Use service API calls where possible; seed config files only when needed before first boot or to repair host config.
- Keep actions idempotent and safe to rerun.
- Stack actions do not require `ARRSTACK_EXECUTE=1`; individual service start/stop/restart remain guarded. Individual service image update is allowed.

## Verification Checklist

Before finishing meaningful changes:

```bash
npm run build
npm run compose:config -- --quiet
```

For provisioning or Docker changes, also verify the live endpoints when the stack is running:

- `http://127.0.0.1:4174/api/status`
- `http://127.0.0.1:4174/api/provisioning`
- `http://localhost:5173/`

Use the in-app browser to verify frontend changes when the dev server is running.

## Current Known Constraints

- Prowlarr indexer definitions depend on the running Prowlarr image. If a preset definition is not exposed by `/api/v1/indexer/schema`, provisioning should skip it.
- Some public indexers may be blocked, down, or redirect during validation. Setup should continue with accepted indexers.
- FlareSolverr is wired for indexers through matching Prowlarr tags.
- Radarr can import disc images such as `.iso`; Jellyfin can index them, but playback may be less reliable than normal `.mkv` or `.mp4` releases.
- Do not delete `.arrstack/` or `data/` as part of normal development.
