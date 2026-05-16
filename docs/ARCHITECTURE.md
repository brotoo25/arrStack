# ArrStack Architecture

ArrStack is a local control plane for a self-hosted media stack. The project is intentionally split into independently upgradeable open-source services and a web app that owns orchestration, generated credentials, health checks, and cross-service workflows.

## Product Direction

- One local web app is the daily interface.
- Docker Compose is the primary deployment target for the ArrStack web app and the media stack, so each service can still be upgraded, replaced, or inspected independently.
- Service credentials are generated once and stored under `.arrstack/`; the UI talks to services through backend connectors instead of asking users to paste passwords into every app.
- Indexers, content sources, VPN credentials, and media files are never bundled. Users are responsible for connecting only lawful sources and media they have the right to use.

## Current Slice

- `src/` contains the React dashboard.
- `server/` exposes the local orchestration API.
- `Dockerfile` and root `compose.yml` run the built dashboard/API container.
- `docker/compose.media.yml` defines the first media profile: Gluetun, qBittorrent, Prowlarr, Sonarr, Radarr, Bazarr, Jellyfin, and Jellyseerr.
- `scripts/bootstrap.ts` creates `.arrstack/arrstack.env`, `.arrstack/secrets.json`, config directories, media directories, and download directories.
- The Setup API and Setup panel generate local WireGuard client keys, persist required WireGuard/Gluetun settings into `.arrstack/arrstack.env`, and keep saved private keys out of the browser.

The default run path is `docker compose up -d --build`, which starts only the ArrStack dashboard/API container. That container mounts the local project directory for generated state and the Docker socket for orchestration. Its backend reads the media Compose file from the image, stores generated state under the mounted project directory, writes host bind-mount paths into `.arrstack/arrstack.env`, and calls published service ports through `ARRSTACK_SERVICE_HOST`.

The dashboard Start stack action runs the full media Compose profile with `docker compose up -d` after VPN setup is complete. Per-service Docker actions are dry-run by default; start the API with `ARRSTACK_EXECUTE=1` only when you want the web UI to run individual service actions.

## Credential Model

ArrStack generates API keys and passwords up front. The first connector layer uses those secrets to call service APIs from the backend. That avoids copying credentials around the UI and gives the frontend one trust boundary: the ArrStack API.

Some services, especially Jellyfin and Jellyseerr, still require first-run setup in their native apps today. The long-term path is connector-owned bootstrap:

1. Start containers.
2. Wait for health.
3. Seed config files or call setup APIs.
4. Store only generated credentials in `.arrstack/secrets.json`.
5. Expose media search, requests, playback handoff, and service health from the ArrStack web app.

## Next Technical Milestones

- Add connector implementations for Sonarr, Radarr, Prowlarr, qBittorrent, Jellyfin, and Jellyseerr.
- Seed Arr API keys into service config files before first boot.
- Add an authenticated ArrStack user session before exposing full secret reveal or mutating actions.
- Add profile selection for media-only, library-only, and full stacks.
- Add update channels and per-service image pinning instead of always using `latest`.
