import type { StackService } from "../src/lib/catalog.js";

const serviceHost = process.env.ARRSTACK_SERVICE_HOST ?? "127.0.0.1";
const browserHost = process.env.ARRSTACK_BROWSER_HOST ?? "127.0.0.1";
const apiPort = Number(process.env.ARRSTACK_API_PORT ?? 4174);

function cleanPath(pathName = ""): string {
  if (!pathName) {
    return "";
  }

  return pathName.startsWith("/") ? pathName : `/${pathName}`;
}

export function serviceOrigin(port: number): string {
  return `http://${serviceHost}:${port}`;
}

export function serviceUrl(port: number, pathName = ""): string {
  return `${serviceOrigin(port)}${cleanPath(pathName)}`;
}

export function browserServiceUrl(service: StackService, pathName = service.urlPath): string {
  return `http://${browserHost}:${service.port}${cleanPath(pathName)}`;
}

export function arrstackBrowserUrl(): string {
  return process.env.ARRSTACK_BROWSER_URL ?? `http://${browserHost}:${apiPort}`;
}
