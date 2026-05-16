import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { promisify } from "node:util";
import { SERVICE_CATALOG, SERVICE_BY_ID } from "../src/lib/catalog.js";
import { composeFile, envFile, rootDir } from "./paths.js";
import { browserServiceUrl, serviceUrl } from "./service-urls.js";

const execFileAsync = promisify(execFile);
const composeProjectName = "arrstack";

export type ServiceStatus = "online" | "starting" | "offline" | "blocked" | "unknown";
export type ComposeAction = "start" | "stop" | "restart" | "update";

export interface ComposeActionResult {
  ok: boolean;
  dryRun: boolean;
  commands: string[];
  output: string;
}

export interface ServiceRuntime {
  id: string;
  name: string;
  status: ServiceStatus;
  composeState?: string;
  healthUrl: string;
  localUrl: string;
  message?: string;
}

interface ComposeService {
  Service?: string;
  Name?: string;
  State?: string;
  Health?: string;
  Publishers?: unknown;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function composeArgs(extra: string[]): string[] {
  return ["compose", "-p", composeProjectName, "-f", composeFile, "--env-file", envFile, ...extra];
}

function commandFor(extra: string[]): string {
  return `docker ${composeArgs(extra).join(" ")}`;
}

function parseComposePs(stdout: string): ComposeService[] {
  const text = stdout.trim();
  if (!text) {
    return [];
  }

  if (text.startsWith("[")) {
    return JSON.parse(text) as ComposeService[];
  }

  return text
    .split("\n")
    .map((line) => JSON.parse(line) as ComposeService)
    .filter(Boolean);
}

function toStatus(composeState?: string, health?: string): ServiceStatus {
  const normalizedState = composeState?.toLowerCase();
  const normalizedHealth = health?.toLowerCase();

  if (normalizedHealth === "unhealthy" || normalizedState === "exited") {
    return "offline";
  }

  if (normalizedHealth === "starting" || normalizedState === "restarting") {
    return "starting";
  }

  if (normalizedHealth === "healthy" || normalizedState === "running") {
    return "online";
  }

  if (!normalizedState) {
    return "offline";
  }

  return "unknown";
}

async function fetchHealth(url: string): Promise<ServiceStatus | undefined> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 900);

  try {
    const response = await fetch(url, {
      method: "GET",
      signal: controller.signal
    });

    if (response.status < 500) {
      return "online";
    }

    return "offline";
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

function dockerErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "Docker compose status failed.";

  if (
    message.includes("docker API") ||
    message.includes("Cannot connect to the Docker daemon") ||
    message.includes("connect: no such file or directory")
  ) {
    return "Docker is not reachable. Start Docker or OrbStack to read container status.";
  }

  return "Docker compose status is unavailable.";
}

export async function getServiceRuntimes(): Promise<ServiceRuntime[]> {
  if (!(await fileExists(envFile))) {
    return SERVICE_CATALOG.map((service) => ({
      id: service.id,
      name: service.name,
      status: "blocked",
      healthUrl: browserServiceUrl(service, service.healthPath),
      localUrl: browserServiceUrl(service),
      message: "Bootstrap has not generated the local environment yet."
    }));
  }

  let composeByService = new Map<string, ComposeService>();
  let composeError: string | undefined;

  try {
    const { stdout } = await execFileAsync("docker", composeArgs(["ps", "--format", "json"]), {
      cwd: rootDir,
      timeout: 4000
    });

    composeByService = new Map(
      parseComposePs(stdout).map((service) => [service.Service ?? service.Name ?? "", service])
    );
  } catch (error) {
    composeError = dockerErrorMessage(error);
  }

  return Promise.all(
    SERVICE_CATALOG.map(async (service) => {
      const composeService = composeByService.get(service.id);
      const healthUrl = browserServiceUrl(service, service.healthPath);
      const localUrl = browserServiceUrl(service);

      if (composeError) {
        return {
          id: service.id,
          name: service.name,
          status: "blocked",
          healthUrl,
          localUrl,
          message: composeError
        };
      }

      const composeStatus = toStatus(composeService?.State, composeService?.Health);
      const healthStatus = composeStatus === "online" ? await fetchHealth(serviceUrl(service.port, service.healthPath)) : undefined;

      return {
        id: service.id,
        name: service.name,
        status: healthStatus ?? composeStatus,
        composeState: composeService?.State,
        healthUrl,
        localUrl,
        message: composeError
      };
    })
  );
}

function actionCommands(serviceId: string, action: ComposeAction): string[][] {
  if (action === "start") {
    return [["up", "-d", serviceId]];
  }

  if (action === "stop") {
    return [["stop", serviceId]];
  }

  if (action === "restart") {
    return [["restart", serviceId]];
  }

  return [
    ["pull", serviceId],
    ["up", "-d", serviceId]
  ];
}

function stackActionCommands(action: ComposeAction): string[][] {
  if (action === "start") {
    return [["up", "-d"]];
  }

  if (action === "stop") {
    return [["stop"]];
  }

  if (action === "restart") {
    return [["restart"]];
  }

  return [
    ["pull"],
    ["up", "-d"]
  ];
}

async function runComposeCommands(
  commands: string[][],
  options?: { requireExecuteFlag?: boolean; timeoutMs?: number }
): Promise<ComposeActionResult> {
  const printable = commands.map(commandFor);

  if (options?.requireExecuteFlag && process.env.ARRSTACK_EXECUTE !== "1") {
    return {
      ok: true,
      dryRun: true,
      commands: printable,
      output: "Set ARRSTACK_EXECUTE=1 on the API process to allow dashboard-triggered compose actions."
    };
  }

  let output = "";

  for (const command of commands) {
    const result = await execFileAsync("docker", composeArgs(command), {
      cwd: rootDir,
      timeout: options?.timeoutMs ?? 120000
    });
    output += result.stdout;
    output += result.stderr;
  }

  return {
    ok: true,
    dryRun: false,
    commands: printable,
    output
  };
}

export async function runServiceAction(
  serviceId: string,
  action: ComposeAction
): Promise<ComposeActionResult> {
  if (!SERVICE_BY_ID.has(serviceId)) {
    throw new Error(`Unknown service: ${serviceId}`);
  }

  return runComposeCommands(actionCommands(serviceId, action), { requireExecuteFlag: action !== "update" });
}

export async function runStackAction(action: ComposeAction): Promise<ComposeActionResult> {
  return runComposeCommands(stackActionCommands(action), { timeoutMs: 600000 });
}
