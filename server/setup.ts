import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { x25519 } from "@noble/curves/ed25519.js";
import { z } from "zod";
import { readEnvValues, updateEnvValues } from "./env-file.js";
import { hostEnvFile } from "./paths.js";
import { ensureBootstrapState } from "./secrets.js";

const PLACEHOLDER = "replace_me";
const ipv4Pattern =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const ipv4CidrPattern =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}(\/([0-9]|[12]\d|3[0-2]))?$/;
const endpointHostPattern = /^[a-zA-Z0-9.-]+$/;

const optionalWireGuardKey = z
  .string()
  .trim()
  .max(160)
  .optional()
  .refine((value) => !isSet(value) || isWireGuardKey(value), "WireGuard keys must be 32-byte base64 values.");

const setupSchema = z.object({
  vpnServiceProvider: z.string().trim().min(1).max(64).default("custom"),
  serverCountries: z.string().trim().max(120).default(""),
  wireguardPrivateKey: optionalWireGuardKey,
  wireguardAddresses: z.string().trim().min(1).max(320),
  wireguardEndpointIp: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .refine(
      (value) => ipv4Pattern.test(value) || endpointHostPattern.test(value),
      "WireGuard endpoint must be an IPv4 address or hostname."
    ),
  wireguardEndpointPort: z.coerce.number().int().min(1).max(65535),
  wireguardPublicKey: optionalWireGuardKey,
  wireguardPresharedKey: optionalWireGuardKey
});

export type SetupPayload = z.infer<typeof setupSchema>;

export interface SetupState {
  complete: boolean;
  envPath: string;
  missing: string[];
  vpn: {
    vpnServiceProvider: string;
    serverCountries: string;
    wireguardAddresses: string;
    wireguardEndpointIp: string;
    wireguardEndpointPort: string;
    hasWireguardPrivateKey: boolean;
    hasWireguardClientPublicKey: boolean;
    hasWireguardPublicKey: boolean;
    hasWireguardPresharedKey: boolean;
    wireguardClientPublicKey?: string;
    wireguardPrivateKeyPreview?: string;
    wireguardPublicKeyPreview?: string;
    wireguardPresharedKeyPreview?: string;
  };
}

const requiredFields: Array<{
  key:
    | "VPN_SERVICE_PROVIDER"
    | "WIREGUARD_PRIVATE_KEY"
    | "WIREGUARD_ADDRESSES"
    | "WIREGUARD_ENDPOINT_IP"
    | "WIREGUARD_ENDPOINT_PORT"
    | "WIREGUARD_PUBLIC_KEY";
  label: string;
}> = [
  { key: "VPN_SERVICE_PROVIDER", label: "VPN provider profile" },
  { key: "WIREGUARD_PRIVATE_KEY", label: "WireGuard private key" },
  { key: "WIREGUARD_ADDRESSES", label: "WireGuard tunnel address" },
  { key: "WIREGUARD_ENDPOINT_IP", label: "WireGuard endpoint IP" },
  { key: "WIREGUARD_ENDPOINT_PORT", label: "WireGuard endpoint port" },
  { key: "WIREGUARD_PUBLIC_KEY", label: "WireGuard peer public key" }
];

function isSet(value: string | undefined): value is string {
  return Boolean(value && value.trim() && value.trim() !== PLACEHOLDER);
}

function isWireGuardKey(value: string): boolean {
  try {
    return Buffer.from(value, "base64").length === 32;
  } catch {
    return false;
  }
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function fromBase64(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, "base64"));
}

function generatePrivateKey(): Uint8Array {
  const privateKey = randomBytes(32);
  privateKey[0] = (privateKey[0] ?? 0) & 248;
  privateKey[31] = ((privateKey[31] ?? 0) & 127) | 64;
  return privateKey;
}

function deriveClientPublicKey(privateKey: string): string {
  return toBase64(x25519.getPublicKey(fromBase64(privateKey)));
}

function preview(value: string | undefined): string | undefined {
  if (!isSet(value)) {
    return undefined;
  }

  if (value.length <= 12) {
    return "saved";
  }

  return `${value.slice(0, 5)}...${value.slice(-5)}`;
}

async function normalizeEndpointIp(value: string): Promise<string> {
  if (ipv4Pattern.test(value)) {
    return value;
  }

  try {
    const result = await lookup(value, { family: 4 });
    return result.address;
  } catch {
    throw new Error(`Could not resolve WireGuard endpoint hostname "${value}".`);
  }
}

function normalizeWireGuardAddresses(value: string): string {
  const addresses = value
    .split(/[,\s]+/)
    .map((address) => address.trim())
    .filter(Boolean);
  const ipv4Address = addresses.find((address) => ipv4CidrPattern.test(address));

  if (!ipv4Address) {
    throw new Error("WireGuard config must include an IPv4 tunnel address.");
  }

  return ipv4Address;
}

export async function getSetupState(): Promise<SetupState> {
  const env = await readEnvValues();
  const missing = requiredFields
    .filter(({ key }) => !isSet(env[key]))
    .map(({ label }) => label);

  return {
    complete: missing.length === 0,
    envPath: hostEnvFile,
    missing,
    vpn: {
      vpnServiceProvider: env.VPN_SERVICE_PROVIDER || "custom",
      serverCountries: env.SERVER_COUNTRIES || "",
      wireguardAddresses: isSet(env.WIREGUARD_ADDRESSES) ? env.WIREGUARD_ADDRESSES : "",
      wireguardEndpointIp: isSet(env.WIREGUARD_ENDPOINT_IP) ? env.WIREGUARD_ENDPOINT_IP : "",
      wireguardEndpointPort: isSet(env.WIREGUARD_ENDPOINT_PORT) ? env.WIREGUARD_ENDPOINT_PORT : "",
      hasWireguardPrivateKey: isSet(env.WIREGUARD_PRIVATE_KEY),
      hasWireguardClientPublicKey: isSet(env.WIREGUARD_CLIENT_PUBLIC_KEY),
      hasWireguardPublicKey: isSet(env.WIREGUARD_PUBLIC_KEY),
      hasWireguardPresharedKey: isSet(env.WIREGUARD_PRESHARED_KEY),
      wireguardClientPublicKey: isSet(env.WIREGUARD_CLIENT_PUBLIC_KEY)
        ? env.WIREGUARD_CLIENT_PUBLIC_KEY
        : undefined,
      wireguardPrivateKeyPreview: preview(env.WIREGUARD_PRIVATE_KEY),
      wireguardPublicKeyPreview: preview(env.WIREGUARD_PUBLIC_KEY),
      wireguardPresharedKeyPreview: preview(env.WIREGUARD_PRESHARED_KEY)
    }
  };
}

export async function saveSetupState(rawPayload: unknown): Promise<SetupState> {
  await ensureBootstrapState();

  const current = await readEnvValues();
  const payload = setupSchema.parse(rawPayload);
  const privateKey = payload.wireguardPrivateKey || current.WIREGUARD_PRIVATE_KEY || "";
  const publicKey = payload.wireguardPublicKey || current.WIREGUARD_PUBLIC_KEY || "";
  const clientPublicKey = isSet(privateKey)
    ? deriveClientPublicKey(privateKey)
    : current.WIREGUARD_CLIENT_PUBLIC_KEY || "";
  const wireguardAddresses = normalizeWireGuardAddresses(payload.wireguardAddresses);
  const endpointIp = await normalizeEndpointIp(payload.wireguardEndpointIp);
  const vpnServiceProvider = payload.vpnServiceProvider || "custom";
  const serverCountries = vpnServiceProvider === "custom" ? "" : payload.serverCountries;

  if (!isSet(privateKey)) {
    throw new Error("Generate a WireGuard client key pair before saving setup.");
  }

  if (!isSet(publicKey)) {
    throw new Error("WireGuard peer public key is required.");
  }

  await updateEnvValues({
    VPN_SERVICE_PROVIDER: vpnServiceProvider,
    VPN_TYPE: "wireguard",
    SERVER_COUNTRIES: serverCountries,
    WIREGUARD_PRIVATE_KEY: privateKey,
    WIREGUARD_CLIENT_PUBLIC_KEY: clientPublicKey,
    WIREGUARD_ADDRESSES: wireguardAddresses,
    WIREGUARD_ENDPOINT_IP: endpointIp,
    WIREGUARD_ENDPOINT_PORT: String(payload.wireguardEndpointPort),
    WIREGUARD_PUBLIC_KEY: publicKey,
    WIREGUARD_PRESHARED_KEY:
      payload.wireguardPresharedKey || current.WIREGUARD_PRESHARED_KEY || ""
  });

  return getSetupState();
}

export async function generateWireGuardKeys(): Promise<SetupState> {
  await ensureBootstrapState();

  const current = await readEnvValues();
  const privateKey = toBase64(generatePrivateKey());
  const clientPublicKey = deriveClientPublicKey(privateKey);

  await updateEnvValues({
    WIREGUARD_PRIVATE_KEY: privateKey,
    WIREGUARD_CLIENT_PUBLIC_KEY: clientPublicKey,
    WIREGUARD_PRESHARED_KEY: current.WIREGUARD_PRESHARED_KEY || ""
  });

  return getSetupState();
}
