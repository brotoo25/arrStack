# ArrStack

ArrStack is a local web control plane for a single Docker Compose media stack. It aims to feel like one app while keeping Sonarr, Radarr, Prowlarr, qBittorrent, Jellyfin, Jellyseerr, Bazarr, FlareSolverr, and Gluetun as independently upgradeable containers.

## Development

```bash
npm install
npm run bootstrap
npm run dev
```

Open `http://localhost:5173`.

Use the Setup panel to paste a WireGuard `.conf` from your VPN provider. ArrStack generates local keys when needed, writes the required Gluetun values into `.arrstack/arrstack.env`, and keeps saved private keys out of the browser.

## Docker Profile

Generate local state first:

```bash
npm run bootstrap
```

Complete the Setup panel or edit VPN settings in `.arrstack/arrstack.env`, then inspect the compose output:

```bash
npm run compose:config
```

Start the stack from the dashboard with **Start & configure**, or from the terminal:

```bash
npm run compose:up
```

The dashboard stack actions run Docker Compose against the single `arrstack` project. Service cards are modules inside that stack: they expose credentials, open links, and individual image updates, while start/stop/restart is handled at the stack level. Individual service start/stop/restart API calls remain dry-run unless the API process is started with `ARRSTACK_EXECUTE=1`.

## Legal Use

This project does not provide media content, indexers, trackers, or sources. Use it only with content and sources you are legally allowed to access.
