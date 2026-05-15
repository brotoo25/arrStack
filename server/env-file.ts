import os from "node:os";
import { readFile, writeFile } from "node:fs/promises";
import { envFile } from "./paths.js";

export type EnvValues = Record<string, string>;

export async function readEnvValues(): Promise<EnvValues> {
  try {
    return parseEnv(await readFile(envFile, "utf8"));
  } catch {
    return {};
  }
}

export function parseEnv(content: string): EnvValues {
  const values: EnvValues = {};

  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match) {
      continue;
    }

    const key = match[1];
    const rawValue = match[2] ?? "";
    if (!key) {
      continue;
    }

    values[key] = unquoteEnvValue(rawValue);
  }

  return values;
}

export async function updateEnvValues(updates: EnvValues): Promise<void> {
  let content = "";

  try {
    content = await readFile(envFile, "utf8");
  } catch {
    content = "";
  }

  const seen = new Set<string>();
  const lines = content.split(/\r?\n/).map((line) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    const key = match?.[1];

    if (!key || !(key in updates)) {
      return line;
    }

    seen.add(key);
    return `${key}=${formatEnvValue(updates[key] ?? "")}`;
  });

  const missingUpdates = Object.entries(updates).filter(([key]) => !seen.has(key));

  if (missingUpdates.length > 0) {
    if (lines.at(-1)?.trim()) {
      lines.push("");
    }

    for (const [key, value] of missingUpdates) {
      lines.push(`${key}=${formatEnvValue(value)}`);
    }
  }

  await writeFile(envFile, `${lines.join(os.EOL).replace(/\s+$/, "")}${os.EOL}`, {
    mode: 0o600
  });
}

export function envValue(value: string | number): string {
  return String(value).replaceAll("\n", "").replaceAll("\r", "").trim();
}

function unquoteEnvValue(value: string): string {
  const trimmed = value.trim();

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}

function formatEnvValue(value: string): string {
  return envValue(value);
}
