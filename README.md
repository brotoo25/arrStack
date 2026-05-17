# ArrStack

<a href="https://www.buymeacoffee.com/broto" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" style="height: 60px !important;width: 217px !important;" ></a>

ArrStack is a local web dashboard for running one Docker Compose media stack. It gives you a single control plane for setup, stack lifecycle, health checks, generated credentials, and app handoff while keeping Jellyseerr, Jellyfin, Radarr, Sonarr, Prowlarr, FlareSolverr, Bazarr, qBittorrent, and Gluetun in their own upgradeable containers.

ArrStack does not include media, trackers, indexers, VPN credentials, or content sources. Use it only with media and sources you are legally allowed to access.

## Screenshots

![ArrStack setup flow](docs/screenshots/arrstack-setup.png)

![ArrStack operations center](docs/screenshots/arrstack-operations.png)

## What You Need

- Docker Engine or Docker Desktop with Docker Compose v2.
- A WireGuard configuration from your VPN provider for Gluetun.
- Enough local disk space for downloads, media, and app config.
- Node.js 18, 20, or 22+ with npm only if you are developing ArrStack without Docker.

## Quick Start

Start the ArrStack web app with Docker:

```bash
docker compose up -d --build
```

Open the dashboard:

```text
http://localhost:4174
```

The dashboard creates `.arrstack/` and `data/` as needed, then uses Docker Compose to start and provision the media stack.

Stop the dashboard:

```bash
docker compose down
```

ArrStack uses the mounted project directory owner for generated files. On Linux, you can override it with `ARRSTACK_UID=$(id -u) ARRSTACK_GID=$(id -g) docker compose up -d --build`.

## First Run

1. Open the dashboard.
2. Import or paste a WireGuard `.conf` from your VPN provider.
3. Save the VPN config.
4. Click **Start & configure**.

ArrStack starts the Docker Compose stack and provisions the upstream apps so they work together. It creates generated logins and API keys, configures qBittorrent categories, connects Radarr/Sonarr/Prowlarr/Bazarr/Jellyfin/Jellyseerr, and keeps generated secrets in local ignored files.

## Stack Commands

The dashboard is the primary way to start, stop, restart, update, and provision the media stack.

Validate the media Compose file after `.arrstack/arrstack.env` exists:

```bash
npm run compose:config -- --quiet
```

Start the media stack without using the dashboard:

```bash
npm run compose:up
```

Stop the media stack:

```bash
npm run compose:down
```

Build the app:

```bash
npm run build
```

Run the built server:

```bash
npm start
```

## Development

Run the API and Vite dev server directly when working on the app:

```bash
npm install
npm run bootstrap
npm run dev
```

Open the Vite URL, usually `http://localhost:5173`. If port `5173` is busy, Vite prints the next available localhost URL.

## Local State

ArrStack writes generated files to ignored local folders:

- `.arrstack/arrstack.env`: environment values used by Docker Compose.
- `.arrstack/secrets.json`: generated app credentials and API keys.
- `.arrstack/config/`: upstream app config directories.
- `data/downloads/`: download storage.
- `data/media/Movies/` and `data/media/TV/`: media folders mounted into the stack.

Do not commit `.arrstack/` or `data/`.

## Service URLs

The dashboard links to each app after the stack is running:

- Jellyseerr: `http://127.0.0.1:5055`
- Jellyfin: `http://127.0.0.1:8096`
- Sonarr: `http://127.0.0.1:8989`
- Radarr: `http://127.0.0.1:7878`
- Prowlarr: `http://127.0.0.1:9696`
- qBittorrent: `http://127.0.0.1:8080`
- Bazarr: `http://127.0.0.1:6767`

Use the dashboard credential dialogs for generated usernames, passwords, and API keys.

## Development Notes

The main frontend lives in `src/App.tsx`. The local API and orchestration code lives in `server/`. The Compose stack is defined in `docker/compose.media.yml` and always uses the Compose project name `arrstack`.

Before opening a pull request, run:

```bash
npm run build
npm run compose:config -- --quiet
```

## License

ArrStack is licensed under the Apache License 2.0. See [LICENSE](LICENSE).
