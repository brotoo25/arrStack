import {
  Activity,
  Boxes,
  Captions,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  Clipboard,
  Download,
  Eye,
  EyeOff,
  ExternalLink,
  FileKey2,
  Film,
  KeyRound,
  Library,
  LogIn,
  LoaderCircle,
  Play,
  Radar,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  ShieldCheck,
  Square,
  Wand2,
  X
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./lib/api";
import {
  SERVICE_CATALOG,
  getCategoryLabel,
  getLocalServiceUrl,
  type ServiceCategory,
  type StackService
} from "./lib/catalog";

type RuntimeStatus = "online" | "starting" | "offline" | "blocked" | "unknown";
type StackAction = "start" | "stop" | "restart" | "update";

interface ServiceRuntime {
  id: string;
  name: string;
  status: RuntimeStatus;
  composeState?: string;
  healthUrl: string;
  localUrl: string;
  message?: string;
}

interface BootstrapState {
  bootstrapped: boolean;
  generatedAt?: string;
  stackId?: string;
  envPath: string;
  secretsPath: string;
  configPath: string;
  mediaPath: string;
  downloadsPath: string;
  services: Array<{
    id: string;
    name: string;
    credentialStrategy: string;
    username?: string;
    password?: string;
    apiKey?: string;
  }>;
}

interface MediaOverview {
  readiness: Array<{
    id: string;
    label: string;
    state: "ready" | "waiting" | "blocked";
    message?: string;
  }>;
  lanes: Array<{
    label: string;
    services: string[];
  }>;
}

interface ActionResult {
  ok: boolean;
  dryRun: boolean;
  commands: string[];
  output: string;
}

interface SetupState {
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

type ProvisioningStatus = "idle" | "running" | "ready" | "failed";
type ProvisionStepStatus = "pending" | "running" | "configured" | "skipped" | "failed";

interface ProvisionStep {
  id: string;
  label: string;
  serviceIds: string[];
  status: ProvisionStepStatus;
  message?: string;
  updatedAt?: string;
}

interface ProvisioningState {
  status: ProvisioningStatus;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  steps: ProvisionStep[];
}

interface AccessState {
  generated: boolean;
  jellyseerr?: {
    serviceId: "jellyseerr";
    serviceName: "Jellyseerr";
    localUrl: string;
    loginProvider: "Jellyfin";
    username: string;
    password: string;
  };
  services: Array<{
    id: string;
    name: string;
    localUrl: string;
    credentialStrategy: string;
    loginProvider?: "Jellyfin";
    username?: string;
    password?: string;
    apiKey?: string;
  }>;
}

type ServiceAccess = AccessState["services"][number];

interface SetupForm {
  vpnServiceProvider: string;
  serverCountries: string;
  wireguardPrivateKey: string;
  wireguardAddresses: string;
  wireguardEndpointIp: string;
  wireguardEndpointPort: string;
  wireguardPublicKey: string;
  wireguardPresharedKey: string;
}

interface VpnProviderShortcut {
  id: string;
  name: string;
  configUrl: string;
  guideUrl: string;
  logoUrl: string;
  logoFallback: string;
}

const emptySetupForm: SetupForm = {
  vpnServiceProvider: "custom",
  serverCountries: "",
  wireguardPrivateKey: "",
  wireguardAddresses: "",
  wireguardEndpointIp: "",
  wireguardEndpointPort: "51820",
  wireguardPublicKey: "",
  wireguardPresharedKey: ""
};

const ipv4CidrPattern =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}(\/([0-9]|[12]\d|3[0-2]))?$/;

const vpnProviderShortcuts: VpnProviderShortcut[] = [
  {
    id: "mullvad",
    name: "Mullvad",
    configUrl: "https://mullvad.net/account/wireguard-config",
    guideUrl: "https://mullvad.net/en/help/easy-wireguard-mullvad-setup-linux",
    logoUrl: "https://mullvad.net/favicon.ico",
    logoFallback: "M"
  },
  {
    id: "protonvpn",
    name: "Proton VPN",
    configUrl: "https://account.protonvpn.com/downloads",
    guideUrl: "https://protonvpn.com/support/wireguard-configurations/",
    logoUrl: "https://protonvpn.com/favicon.ico",
    logoFallback: "P"
  },
  {
    id: "windscribe",
    name: "Windscribe",
    configUrl: "https://windscribe.com/getconfig/wireguard",
    guideUrl: "https://windscribe.com/features/config-generators/",
    logoUrl: "https://windscribe.com/favicon.ico",
    logoFallback: "W"
  },
  {
    id: "surfshark",
    name: "Surfshark",
    configUrl: "https://my.surfshark.com/vpn/manual-setup",
    guideUrl: "https://support.surfshark.com/hc/en-us/articles/19262406140306-How-to-set-up-a-manual-WireGuard-connection-on-Linux",
    logoUrl: "https://cdn.simpleicons.org/surfshark",
    logoFallback: "S"
  },
  {
    id: "ivpn",
    name: "IVPN",
    configUrl: "https://www.ivpn.net/account/wireguard-config/",
    guideUrl: "https://www.ivpn.net/setup/linux-wireguard",
    logoUrl: "https://www.ivpn.net/images-static/favicon/favicon-32x32.png",
    logoFallback: "I"
  },
  {
    id: "airvpn",
    name: "AirVPN",
    configUrl: "https://airvpn.org/generator/",
    guideUrl: "https://airvpn.org/linux/wireguard/terminal/",
    logoUrl: "https://airvpn.org/favicon.ico",
    logoFallback: "A"
  },
  {
    id: "hide-me",
    name: "hide.me",
    configUrl: "https://member.hide.me/",
    guideUrl: "https://hide.me/en/knowledgebase/how-to-connect-via-wireguard-configuration-file/",
    logoUrl: "https://hide.me/favicon.ico",
    logoFallback: "H"
  },
  {
    id: "azirevpn",
    name: "AzireVPN",
    configUrl: "https://manager.azirevpn.com/wireguard",
    guideUrl: "https://www.azirevpn.com/support/guides/openwrt",
    logoUrl: "https://www.azirevpn.com/favicon.ico",
    logoFallback: "Z"
  },
  {
    id: "strongvpn",
    name: "StrongVPN",
    configUrl: "https://wg.strongvpn.com/",
    guideUrl: "https://support.strongtech.org/hc/en-us/articles/360037444953-WireGuard-FAQ",
    logoUrl: "https://www.strongvpn.com/favicon.ico",
    logoFallback: "S"
  }
];

const categoryIcons: Record<ServiceCategory, typeof Server> = {
  automation: Wand2,
  download: Download,
  indexing: Search,
  library: Library,
  network: ShieldCheck,
  request: Film,
  subtitles: Captions
};

const statusLabels: Record<RuntimeStatus, string> = {
  blocked: "Blocked",
  offline: "Offline",
  online: "Online",
  starting: "Starting",
  unknown: "Unknown"
};

function statusIcon(status: RuntimeStatus) {
  if (status === "online") {
    return <CheckCircle2 size={15} />;
  }

  if (status === "starting") {
    return <LoaderCircle size={15} className="spin" />;
  }

  if (status === "blocked") {
    return <CircleAlert size={15} />;
  }

  return <CircleDashed size={15} />;
}

function StatusPill({ status }: { status: RuntimeStatus }) {
  return (
    <span className={`status-pill status-${status}`}>
      {statusIcon(status)}
      {statusLabels[status]}
    </span>
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function ServiceIcon({ service }: { service: StackService }) {
  const Icon = categoryIcons[service.category] ?? Server;

  return (
    <span className="service-icon" style={{ "--accent": service.accent } as React.CSSProperties}>
      <Icon size={20} />
    </span>
  );
}

function ServiceCard({
  service,
  runtime,
  onUpdateModule,
  onOpenCredentials
}: {
  service: StackService;
  runtime?: ServiceRuntime;
  onUpdateModule: (serviceId: string) => void;
  onOpenCredentials: (serviceId: string) => void;
}) {
  const status = runtime?.status ?? "unknown";
  const credentialSummary = ["sonarr", "radarr", "prowlarr"].includes(service.id)
    ? "login + api key"
    : service.credentialStrategy.replace("-", " ");

  return (
    <article className="service-card">
      <header className="service-card-header">
        <ServiceIcon service={service} />
        <div>
          <div className="service-name-row">
            <h3>{service.name}</h3>
            <StatusPill status={status} />
          </div>
          <p>{service.role}</p>
        </div>
      </header>

      <p className="service-description">{service.description}</p>

      <dl className="service-meta">
        <div>
          <dt>Port</dt>
          <dd>{service.port}</dd>
        </div>
        <div>
          <dt>Credentials</dt>
          <dd>{credentialSummary}</dd>
        </div>
        <div>
          <dt>Category</dt>
          <dd>{getCategoryLabel(service.category)}</dd>
        </div>
      </dl>

      <footer className="service-actions">
        <button
          type="button"
          title={`Update only ${service.name}`}
          onClick={() => onUpdateModule(service.id)}
        >
          <RefreshCw size={16} />
          Update module
        </button>
        <button
          type="button"
          title={`Show ${service.name} credentials`}
          onClick={() => onOpenCredentials(service.id)}
        >
          <KeyRound size={16} />
          Credentials
        </button>
        <a href={runtime?.localUrl ?? getLocalServiceUrl(service)} target="_blank" rel="noreferrer">
          <ExternalLink size={16} />
          Open
        </a>
      </footer>
    </article>
  );
}

function StackSummary({
  bootstrap,
  runtimes,
  setupReady,
  onBootstrap,
  onStackAction,
  loading
}: {
  bootstrap?: BootstrapState;
  runtimes: ServiceRuntime[];
  setupReady: boolean;
  onBootstrap: () => void;
  onStackAction: (action: Exclude<StackAction, "start">) => void;
  loading: boolean;
}) {
  const online = runtimes.filter((service) => service.status === "online").length;
  const blocked = runtimes.filter((service) => service.status === "blocked").length;
  const stackOnline = online > 0;

  return (
    <section className="summary-grid">
      <div className="summary-panel primary-panel">
        <div className="panel-heading">
          <span className="panel-icon">
            <Boxes size={20} />
          </span>
          <span>ArrStack Control</span>
        </div>
        <strong>{bootstrap?.stackId ?? "Unclaimed local stack"}</strong>
        <p>
          {setupReady
            ? "Start every service, configure app connections, and watch readiness update."
            : "Save a VPN config before starting the media profile."}
        </p>
        <button
          type="button"
          className="primary-action"
          onClick={onBootstrap}
          disabled={loading || !setupReady}
        >
          {loading ? <LoaderCircle size={17} className="spin" /> : <Play size={17} />}
          {loading ? "Configuring stack" : setupReady ? "Start & configure" : "Save VPN config first"}
        </button>
        <div className="stack-actions" aria-label="Stack actions">
          <button
            type="button"
            title="Restart the whole ArrStack Compose stack"
            onClick={() => onStackAction("restart")}
            disabled={loading || !setupReady || !stackOnline}
          >
            <RotateCcw size={16} />
            Restart stack
          </button>
          <button
            type="button"
            title="Pull newer images and recreate the ArrStack stack"
            onClick={() => onStackAction("update")}
            disabled={loading || !setupReady}
          >
            <RefreshCw size={16} />
            Update stack
          </button>
          <button
            type="button"
            title="Stop the whole ArrStack Compose stack"
            onClick={() => onStackAction("stop")}
            disabled={loading || !stackOnline}
          >
            <Square size={14} />
            Stop stack
          </button>
        </div>
      </div>

      <div className="metric-panel">
        <Activity size={20} />
        <span>Services online</span>
        <strong>
          {online}/{SERVICE_CATALOG.length}
        </strong>
      </div>

      <div className="metric-panel">
        <ShieldCheck size={20} />
        <span>Blocked</span>
        <strong>{blocked}</strong>
      </div>

      <div className="metric-panel">
        <Radar size={20} />
        <span>Stack start</span>
        <strong>{setupReady ? "Enabled" : "Waiting"}</strong>
      </div>
    </section>
  );
}

function provisioningIcon(status: ProvisionStepStatus) {
  if (status === "configured" || status === "skipped") {
    return <CheckCircle2 size={15} />;
  }

  if (status === "running") {
    return <LoaderCircle size={15} className="spin" />;
  }

  if (status === "failed") {
    return <CircleAlert size={15} />;
  }

  return <CircleDashed size={15} />;
}

function ProvisioningPanel({ provisioning }: { provisioning?: ProvisioningState }) {
  const state = provisioning ?? { status: "idle", steps: [] };
  const completed = state.steps.filter(
    (step) => step.status === "configured" || step.status === "skipped"
  ).length;
  const total = state.steps.length;

  return (
    <section className={`provisioning-panel provisioning-${state.status}`}>
      <div className="section-heading compact">
        <div>
          <span className="eyebrow">Automatic configuration</span>
          <h2>
            {state.status === "ready"
              ? "Apps are connected"
              : state.status === "running"
                ? "Configuring apps"
                : state.status === "failed"
                  ? "Configuration needs attention"
                  : "Ready to configure after start"}
          </h2>
        </div>
        <strong>
          {completed}/{total || stepsTemplateCount} complete
        </strong>
      </div>

      {state.error ? (
        <div className="provisioning-error">
          <CircleAlert size={16} />
          {state.error}
        </div>
      ) : null}

      <div className="provisioning-steps">
        {state.steps.map((step) => (
          <div key={step.id} className={`provisioning-step step-${step.status}`}>
            {provisioningIcon(step.status)}
            <div>
              <strong>{step.label}</strong>
              <span>{step.message ?? step.status.replace("-", " ")}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

type StepState = "complete" | "current" | "locked";

function stepIcon(state: StepState) {
  if (state === "complete") {
    return <CheckCircle2 size={18} />;
  }

  if (state === "current") {
    return <CircleDashed size={18} />;
  }

  return <CircleDashed size={18} />;
}

function CopyValueRow({
  label,
  value,
  secret = false,
  onCopy
}: {
  label: string;
  value: string;
  secret?: boolean;
  onCopy: () => void;
}) {
  const [visible, setVisible] = useState(!secret);
  const displayValue = !secret || visible ? value : "****************";

  return (
    <div className="copy-value-row">
      <span>{label}</span>
      <code>{displayValue}</code>
      {secret ? (
        <button
          type="button"
          className="icon-value-button"
          aria-label={visible ? `Hide ${label}` : `Show ${label}`}
          onClick={() => setVisible((current) => !current)}
        >
          {visible ? <EyeOff size={15} /> : <Eye size={15} />}
          {visible ? "Hide" : "Show"}
        </button>
      ) : null}
      <button type="button" onClick={onCopy}>
        <Clipboard size={15} />
        Copy
      </button>
    </div>
  );
}

function OnboardingFlow({
  setupReady,
  provisioning,
  jellyseerrOnline,
  access,
  loading,
  onStart,
  onCopyValue,
  onOpenJellyseerr
}: {
  setupReady: boolean;
  provisioning?: ProvisioningState;
  jellyseerrOnline: boolean;
  access?: AccessState;
  loading: boolean;
  onStart: () => void;
  onCopyValue: (value: string, message: string) => void;
  onOpenJellyseerr: () => void;
}) {
  const configured = provisioning?.status === "ready";
  const credentials = access?.jellyseerr;
  const credentialsReady = Boolean(configured && jellyseerrOnline && credentials);
  const setupStep: StepState = setupReady ? "complete" : "current";
  const configureStep: StepState = !setupReady ? "locked" : configured ? "complete" : "current";
  const loginStep: StepState = credentialsReady ? "current" : "locked";
  const loginBundle = credentials
    ? `Login with ${credentials.loginProvider}\nUsername: ${credentials.username}\nPassword: ${credentials.password}`
    : "";

  return (
    <section className="onboarding-flow" aria-label="ArrStack setup steps">
      <article className={`onboarding-step step-${setupStep}`}>
        <header>
          <span className="step-number">1</span>
          <div>
            <span className="eyebrow">VPN config</span>
            <h2>Add the VPN file</h2>
          </div>
          {stepIcon(setupStep)}
        </header>
        <p>
          Paste a WireGuard config once. ArrStack keeps private tunnel values local and reuses them
          when the stack starts.
        </p>
        <a className="step-link" href="#setup">
          {setupReady ? "Review VPN setup" : "Go to VPN setup"}
        </a>
      </article>

      <article className={`onboarding-step step-${configureStep}`}>
        <header>
          <span className="step-number">2</span>
          <div>
            <span className="eyebrow">Auto configure</span>
            <h2>Start the apps</h2>
          </div>
          {loading ? <LoaderCircle size={18} className="spin" /> : stepIcon(configureStep)}
        </header>
        <p>
          This starts the containers, generates app credentials, and connects Jellyseerr, Jellyfin,
          Sonarr, Radarr, Prowlarr, Bazarr, and qBittorrent.
        </p>
        <button
          type="button"
          className="primary-action"
          onClick={onStart}
          disabled={!setupReady || loading || configured}
        >
          {loading ? <LoaderCircle size={17} className="spin" /> : <Play size={17} />}
          {configured ? "Apps configured" : loading ? "Configuring" : "Start & configure"}
        </button>
      </article>

      <article className={`onboarding-step step-${loginStep}`}>
        <header>
          <span className="step-number">3</span>
          <div>
            <span className="eyebrow">Use the app</span>
            <h2>Sign in to Jellyseerr</h2>
          </div>
          {credentialsReady ? <LogIn size={18} /> : stepIcon(loginStep)}
        </header>
        <p>
          Jellyseerr is ready when it shows a login screen. Use the generated Jellyfin account below.
        </p>

        {credentials ? (
          <div className="generated-login">
            <div className="login-provider">
              <span>Choose</span>
              <strong>Login with {credentials.loginProvider}</strong>
            </div>
            <CopyValueRow
              label="Username"
              value={credentials.username}
              onCopy={() => onCopyValue(credentials.username, "Jellyseerr username copied.")}
            />
            <CopyValueRow
              label="Password"
              value={credentials.password}
              secret
              onCopy={() => onCopyValue(credentials.password, "Jellyseerr password copied.")}
            />
            <div className="final-actions">
              <button
                type="button"
                onClick={() => onCopyValue(loginBundle, "Jellyseerr login copied.")}
              >
                <Clipboard size={16} />
                Copy login
              </button>
              <button
                type="button"
                className="primary-action"
                onClick={onOpenJellyseerr}
                disabled={!credentialsReady}
              >
                <ExternalLink size={16} />
                Open Jellyseerr
              </button>
            </div>
          </div>
        ) : (
          <div className="generated-login locked-login">
            Generated login appears here after the stack is prepared.
          </div>
        )}
      </article>
    </section>
  );
}

const stepsTemplateCount = 8;

function setupFormFromState(setup?: SetupState): SetupForm {
  if (!setup) {
    return emptySetupForm;
  }

  return {
    vpnServiceProvider: setup.vpn.vpnServiceProvider || "custom",
    serverCountries: setup.vpn.serverCountries || "",
    wireguardPrivateKey: "",
    wireguardAddresses: setup.vpn.wireguardAddresses,
    wireguardEndpointIp: setup.vpn.wireguardEndpointIp,
    wireguardEndpointPort: setup.vpn.wireguardEndpointPort || "51820",
    wireguardPublicKey: "",
    wireguardPresharedKey: ""
  };
}

function normalizeWireGuardAddresses(value: string): string {
  const addresses = value
    .split(/[,\s]+/)
    .map((address) => address.trim())
    .filter(Boolean);

  return addresses.find((address) => ipv4CidrPattern.test(address)) ?? value.trim();
}

function parseWireGuardConfig(configText: string): Partial<SetupForm> {
  const values = new Map<string, string>();

  for (const rawLine of configText.split(/\r?\n/)) {
    const line = rawLine.split("#")[0]?.split(";")[0]?.trim();
    if (!line || line.startsWith("[") || !line.includes("=")) {
      continue;
    }

    const [rawKey = "", ...rawValue] = line.split("=");
    values.set(rawKey.trim().toLowerCase(), rawValue.join("=").trim());
  }

  const endpoint = values.get("endpoint");
  let endpointIp = "";
  let endpointPort = "";

  if (endpoint) {
    const endpointMatch = endpoint.match(/^\[?([^\]]+?)\]?:([0-9]+)$/);
    endpointIp = endpointMatch?.[1] ?? "";
    endpointPort = endpointMatch?.[2] ?? "";
  }

  return {
    wireguardPrivateKey: values.get("privatekey") ?? "",
    wireguardAddresses: normalizeWireGuardAddresses(values.get("address") ?? values.get("addresses") ?? ""),
    wireguardEndpointIp: endpointIp,
    wireguardEndpointPort: endpointPort || "51820",
    wireguardPublicKey: values.get("publickey") ?? "",
    wireguardPresharedKey: values.get("presharedkey") ?? ""
  };
}

function VpnProviderShortcuts() {
  return (
    <div className="provider-shortcuts">
      <div className="provider-shortcuts-heading">
        <div>
          <span className="eyebrow">Provider</span>
          <h3>Download a WireGuard config</h3>
          <p>
            Open your VPN provider, download a WireGuard config, then paste it below. If the
            provider asks for a public key, use the copy button in this setup flow.
          </p>
        </div>
      </div>

      <div className="provider-grid">
        {vpnProviderShortcuts.map((provider) => (
          <article className="provider-card" key={provider.id}>
            <header>
              <span className="provider-logo" aria-hidden="true">
                <span>{provider.logoFallback}</span>
                <img
                  src={provider.logoUrl}
                  alt=""
                  loading="lazy"
                  onError={(event) => {
                    event.currentTarget.style.display = "none";
                  }}
                />
              </span>
              <div>
                <h4>{provider.name}</h4>
              </div>
            </header>
            <div className="provider-actions">
              <a href={provider.configUrl} target="_blank" rel="noreferrer">
                Config page
                <ExternalLink size={14} />
              </a>
              <a href={provider.guideUrl} target="_blank" rel="noreferrer">
                Guide
              </a>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

function SetupWizard({
  setup,
  loading,
  generatingKeys,
  notice,
  onGenerateKeys,
  onCopyClientPublicKey,
  onSaveConfig
}: {
  setup?: SetupState;
  loading: boolean;
  generatingKeys: boolean;
  notice?: string;
  onGenerateKeys: () => void;
  onCopyClientPublicKey: () => void;
  onSaveConfig: (configText: string) => Promise<boolean>;
}) {
  const [configText, setConfigText] = useState("");
  const complete = Boolean(setup?.complete);
  const keyReady = Boolean(setup?.vpn.hasWireguardPrivateKey);
  const publicKeyReady = Boolean(setup?.vpn.wireguardClientPublicKey);

  async function saveConfig() {
    const saved = await onSaveConfig(configText);

    if (saved) {
      setConfigText("");
    }
  }

  return (
    <section id="setup" className={`setup-panel ${complete ? "setup-complete" : ""}`}>
      <div className="setup-intro">
        <div>
          <span className="eyebrow">Setup</span>
          <h2>{complete ? "VPN is ready" : "Connect a VPN"}</h2>
          <p>
            ArrStack only needs a WireGuard config file. Keys, service defaults, and internal
            connection values are generated or stored locally without exposing them here.
          </p>
        </div>
        <span className={`setup-state ${complete ? "setup-state-ready" : "setup-state-missing"}`}>
          {complete ? <CheckCircle2 size={16} /> : <CircleDashed size={16} />}
          {complete ? "Ready" : "Needs config"}
        </span>
      </div>

      <div className="setup-minimal-flow">
        <div className="setup-secret-status">
          <span className={`secret-ready-dot ${keyReady ? "secret-ready" : ""}`} />
          <div>
            <strong>
              {generatingKeys
                ? "Preparing secure keys"
                : keyReady
                  ? "Secure keys ready"
                  : "Secure keys will be created automatically"}
            </strong>
            <p>Private key material stays local and is never shown in the setup page.</p>
          </div>
          {publicKeyReady ? (
            <button type="button" onClick={onCopyClientPublicKey}>
              <Clipboard size={16} />
              Copy public key
            </button>
          ) : !generatingKeys ? (
            <button type="button" onClick={onGenerateKeys}>
              <KeyRound size={16} />
              Prepare key
            </button>
          ) : (
            <LoaderCircle size={17} className="spin" />
          )}
        </div>

        <VpnProviderShortcuts />

        <div className="config-import">
          <div className="config-import-heading">
            <FileKey2 size={19} />
            <div>
              <label htmlFor="wg-config">Paste WireGuard config</label>
              <p>ArrStack reads the file and saves the required values in the background.</p>
            </div>
          </div>
          <textarea
            id="wg-config"
            value={configText}
            onChange={(event) => setConfigText(event.target.value)}
            placeholder="[Interface]&#10;PrivateKey = ...&#10;Address = 10.x.x.x/32&#10;&#10;[Peer]&#10;PublicKey = ...&#10;Endpoint = vpn.example.com:51820"
          />
          <button
            type="button"
            className="primary-action"
            onClick={() => void saveConfig()}
            disabled={!configText.trim() || loading}
          >
            {loading ? <LoaderCircle size={17} className="spin" /> : <Save size={17} />}
            Save VPN config
          </button>
        </div>
      </div>

      {notice ? <div className="setup-notice">{notice}</div> : null}
    </section>
  );
}

function MediaWorkflow({ overview, runtimes }: { overview?: MediaOverview; runtimes: ServiceRuntime[] }) {
  const runtimeById = useMemo(() => new Map(runtimes.map((runtime) => [runtime.id, runtime])), [runtimes]);
  const blockedReadiness = overview?.readiness.filter((item) => item.state === "blocked" && item.message) ?? [];

  return (
    <section className="workflow-section">
      <div className="section-heading">
        <div>
          <span className="eyebrow">Unified media flow</span>
          <h2>Discover, organize, acquire, watch</h2>
        </div>
      </div>

      <div className="readiness-strip">
        {overview?.readiness.map((item) => (
          <span key={item.id} className={`readiness readiness-${item.state}`} title={item.message}>
            {item.state === "ready" ? (
              <CheckCircle2 size={15} />
            ) : item.state === "blocked" ? (
              <CircleAlert size={15} />
            ) : (
              <CircleDashed size={15} />
            )}
            {item.label}
          </span>
        ))}
      </div>

      {blockedReadiness.length > 0 ? (
        <div className="source-warning">
          <CircleAlert size={18} />
          <div>
            <strong>Search sources need attention</strong>
            <p>{blockedReadiness.map((item) => item.message).join(" ")}</p>
          </div>
          <a href="http://127.0.0.1:9696" target="_blank" rel="noreferrer">
            <ExternalLink size={15} />
            Open Prowlarr
          </a>
        </div>
      ) : null}

      <div className="lane-grid">
        {overview?.lanes.map((lane) => (
          <article key={lane.label} className="lane">
            <h3>{lane.label}</h3>
            <div className="lane-services">
              {lane.services.map((serviceId) => {
                const service = SERVICE_CATALOG.find((item) => item.id === serviceId);
                const runtime = runtimeById.get(serviceId);

                if (!service) {
                  return null;
                }

                return (
                  <span key={serviceId} className="lane-service">
                    <span style={{ background: service.accent }} />
                    {service.name}
                    <StatusPill status={runtime?.status ?? "unknown"} />
                  </span>
                );
              })}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function credentialStrategyLabel(strategy: string): string {
  if (strategy === "api-key") {
    return "API key";
  }

  if (strategy === "generated-password") {
    return "Generated password";
  }

  if (strategy === "first-run") {
    return "App login";
  }

  return "No credentials";
}

function ServiceCredentialCard({
  service,
  onCopyValue
}: {
  service: ServiceAccess;
  onCopyValue: (value: string, message: string) => void;
}) {
  const entries = [
    service.loginProvider ? { label: "Login method", value: `Login with ${service.loginProvider}` } : undefined,
    service.username ? { label: "Username", value: service.username } : undefined,
    service.password ? { label: "Password", value: service.password, secret: true } : undefined,
    service.apiKey ? { label: "API key", value: service.apiKey, secret: true } : undefined
  ].filter(Boolean) as Array<{ label: string; value: string; secret?: boolean }>;
  const bundle = entries.map((entry) => `${entry.label}: ${entry.value}`).join("\n");
  const strategyLabel =
    service.apiKey && (service.username || service.password)
      ? "Generated login + API key"
      : credentialStrategyLabel(service.credentialStrategy);

  return (
    <article className="service-credential-card">
      <header>
        <div>
          <span className="eyebrow">{strategyLabel}</span>
          <h3>{service.name}</h3>
        </div>
        <a href={service.localUrl} target="_blank" rel="noreferrer">
          <ExternalLink size={15} />
          Open
        </a>
      </header>

      {entries.length > 0 ? (
        <div className="service-credential-values">
          {entries.map((entry) => (
            <CopyValueRow
              key={entry.label}
              label={entry.label}
              value={entry.value}
              secret={entry.secret}
              onCopy={() => onCopyValue(entry.value, `${service.name} ${entry.label.toLowerCase()} copied.`)}
            />
          ))}
          <button
            type="button"
            className="copy-all-credentials"
            onClick={() => onCopyValue(bundle, `${service.name} credentials copied.`)}
          >
            <Clipboard size={16} />
            Copy service credentials
          </button>
        </div>
      ) : (
        <p className="no-service-credentials">No username, password, or API key is required.</p>
      )}
    </article>
  );
}

function CredentialDialog({
  service,
  fallbackName,
  onClose,
  onCopyValue
}: {
  service?: ServiceAccess;
  fallbackName?: string;
  onClose: () => void;
  onCopyValue: (value: string, message: string) => void;
}) {
  if (!service && !fallbackName) {
    return null;
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="credential-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="credential-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <span className="eyebrow">Service access</span>
            <h2 id="credential-dialog-title">{service?.name ?? fallbackName} credentials</h2>
          </div>
          <button type="button" title="Close" className="icon-button" onClick={onClose}>
            <X size={17} />
          </button>
        </header>

        {service ? (
          <ServiceCredentialCard service={service} onCopyValue={onCopyValue} />
        ) : (
          <p className="no-service-credentials">
            Credentials are generated after ArrStack is bootstrapped.
          </p>
        )}
      </section>
    </div>
  );
}

function CredentialPanel({
  bootstrap,
  access,
  onCopyValue,
  onOpenJellyseerr
}: {
  bootstrap?: BootstrapState;
  access?: AccessState;
  onCopyValue: (value: string, message: string) => void;
  onOpenJellyseerr: () => void;
}) {
  const credentials = access?.jellyseerr;

  return (
    <section className="credential-panel">
      <div className="section-heading compact">
        <div>
          <span className="eyebrow">Generated access</span>
          <h2>Jellyseerr sign-in</h2>
        </div>
      </div>

      {credentials ? (
        <div className="credential-login-card">
          <div>
            <span className="eyebrow">Use in Jellyseerr</span>
            <h3>Login with {credentials.loginProvider}</h3>
          </div>
          <CopyValueRow
            label="Username"
            value={credentials.username}
            onCopy={() => onCopyValue(credentials.username, "Jellyseerr username copied.")}
          />
          <CopyValueRow
            label="Password"
            value={credentials.password}
            secret
            onCopy={() => onCopyValue(credentials.password, "Jellyseerr password copied.")}
          />
          <div className="final-actions">
            <button
              type="button"
              onClick={() =>
                onCopyValue(
                  `Login with ${credentials.loginProvider}\nUsername: ${credentials.username}\nPassword: ${credentials.password}`,
                  "Jellyseerr login copied."
                )
              }
            >
              <Clipboard size={16} />
              Copy login
            </button>
            <button type="button" className="primary-action" onClick={onOpenJellyseerr}>
              <ExternalLink size={16} />
              Open Jellyseerr
            </button>
          </div>
        </div>
      ) : null}

      <div className="path-grid">
        <div>
          <span>Environment</span>
          <code>{bootstrap?.envPath ?? ".arrstack/arrstack.env"}</code>
        </div>
        <div>
          <span>Secrets</span>
          <code>{bootstrap?.secretsPath ?? ".arrstack/secrets.json"}</code>
        </div>
        <div>
          <span>Media root</span>
          <code>{bootstrap?.mediaPath ?? "data/media"}</code>
        </div>
      </div>
    </section>
  );
}

function CommandDrawer({
  result,
  onClose
}: {
  result?: ActionResult;
  onClose: () => void;
}) {
  if (!result) {
    return null;
  }

  return (
    <aside className="command-drawer" aria-label="Command result">
      <header>
        <div>
          <span className="eyebrow">{result.dryRun ? "Dry-run command" : "Command output"}</span>
          <h2>{result.dryRun ? "Ready to run manually" : "Action complete"}</h2>
        </div>
        <button type="button" title="Close" className="icon-button" onClick={onClose}>
          <Square size={14} />
        </button>
      </header>
      <div className="command-list">
        {result.commands.map((command) => (
          <code key={command}>{command}</code>
        ))}
      </div>
      <pre>{result.output}</pre>
    </aside>
  );
}

export default function App() {
  const [bootstrap, setBootstrap] = useState<BootstrapState>();
  const [setup, setSetup] = useState<SetupState>();
  const [provisioning, setProvisioning] = useState<ProvisioningState>();
  const [access, setAccess] = useState<AccessState>();
  const [setupForm, setSetupForm] = useState<SetupForm>(emptySetupForm);
  const [setupDirty, setSetupDirty] = useState(false);
  const [runtimes, setRuntimes] = useState<ServiceRuntime[]>([]);
  const [overview, setOverview] = useState<MediaOverview>();
  const [loading, setLoading] = useState(false);
  const [setupLoading, setSetupLoading] = useState(false);
  const [keygenLoading, setKeygenLoading] = useState(false);
  const [autoKeyAttempted, setAutoKeyAttempted] = useState(false);
  const [setupNotice, setSetupNotice] = useState<string>();
  const [actionResult, setActionResult] = useState<ActionResult>();
  const [credentialServiceId, setCredentialServiceId] = useState<string>();
  const [error, setError] = useState<string>();

  const runtimeById = useMemo(
    () => new Map(runtimes.map((runtime) => [runtime.id, runtime])),
    [runtimes]
  );
  const runtimeMessage = runtimes.find((runtime) => runtime.message)?.message;
  const jellyseerrOnline = runtimeById.get("jellyseerr")?.status === "online";
  const selectedCredentialService = access?.services.find(
    (service) => service.id === credentialServiceId
  );
  const selectedCredentialFallback = SERVICE_CATALOG.find(
    (service) => service.id === credentialServiceId
  )?.name;

  const refresh = useCallback(async () => {
    setError(undefined);

    try {
      const [
        bootstrapResponse,
        setupResponse,
        statusResponse,
        overviewResponse,
        provisioningResponse,
        accessResponse
      ] = await Promise.all([
        api<BootstrapState>("/api/bootstrap"),
        api<SetupState>("/api/setup"),
        api<{ services: ServiceRuntime[] }>("/api/status"),
        api<MediaOverview>("/api/media/overview"),
        api<ProvisioningState>("/api/provisioning"),
        api<AccessState>("/api/access")
      ]);

      setBootstrap(bootstrapResponse);
      setSetup(setupResponse);
      setRuntimes(statusResponse.services);
      setOverview(overviewResponse);
      setProvisioning(provisioningResponse);
      setAccess(accessResponse);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Failed to load stack state.");
    }
  }, []);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => void refresh(), 15000);
    return () => window.clearInterval(interval);
  }, [refresh]);

  useEffect(() => {
    if (!setupDirty) {
      setSetupForm(setupFormFromState(setup));
    }
  }, [setup, setupDirty]);

  useEffect(() => {
    if (!setup || setup.vpn.hasWireguardPrivateKey || keygenLoading || autoKeyAttempted) {
      return;
    }

    setAutoKeyAttempted(true);
    void generateKeys({ silent: true });
  }, [setup, keygenLoading, autoKeyAttempted]);

  async function bootstrapStack() {
    setLoading(true);
    setError(undefined);
    setActionResult(undefined);

    try {
      setBootstrap(await api<BootstrapState>("/api/bootstrap", { method: "POST" }));
      const latestSetup = await api<SetupState>("/api/setup");
      setSetup(latestSetup);

      if (!latestSetup.complete) {
        throw new Error("Save a complete VPN config before starting containers.");
      }

      let stackActionResult: ActionResult | undefined;
      let stackActionError: unknown;
      let stackActionSettled = false;
      const stackAction = api<ActionResult>("/api/stack/actions", {
        method: "POST",
        body: JSON.stringify({ action: "start" })
      })
        .then(
          (result) => {
            stackActionResult = result;
          },
          (requestError) => {
            stackActionError = requestError;
          }
        )
        .finally(() => {
          stackActionSettled = true;
        });

      await refresh();
      while (!stackActionSettled) {
        await delay(2500);
        await refresh();
      }

      await stackAction;
      if (stackActionError) {
        throw stackActionError;
      }

      if (stackActionResult) {
        setActionResult(stackActionResult);
      }

      for (let attempt = 0; attempt < 12; attempt += 1) {
        await delay(2500);
        await refresh();
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Bootstrap failed.");
    } finally {
      setLoading(false);
    }
  }

  async function runStackAction(action: Exclude<StackAction, "start">) {
    setLoading(true);
    setError(undefined);
    setActionResult(undefined);

    try {
      let stackActionResult: ActionResult | undefined;
      let stackActionError: unknown;
      let stackActionSettled = false;
      const stackAction = api<ActionResult>("/api/stack/actions", {
        method: "POST",
        body: JSON.stringify({ action })
      })
        .then(
          (result) => {
            stackActionResult = result;
          },
          (requestError) => {
            stackActionError = requestError;
          }
        )
        .finally(() => {
          stackActionSettled = true;
        });

      await refresh();
      while (!stackActionSettled) {
        await delay(2500);
        await refresh();
      }

      await stackAction;
      if (stackActionError) {
        throw stackActionError;
      }

      if (stackActionResult) {
        setActionResult(stackActionResult);
      }

      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Stack action failed.");
    } finally {
      setLoading(false);
    }
  }

  async function updateModule(serviceId: string) {
    setError(undefined);

    try {
      setActionResult(
        await api<ActionResult>(`/api/services/${serviceId}/actions`, {
          method: "POST",
          body: JSON.stringify({ action: "update" })
        })
      );
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Module update failed.");
    }
  }

  async function saveImportedWireGuardConfig(configText: string): Promise<boolean> {
    const parsed = parseWireGuardConfig(configText);
    const imported = Object.fromEntries(
      Object.entries(parsed).filter(([, value]) => value)
    ) as Partial<SetupForm>;
    const nextForm = {
      ...setupForm,
      ...imported
    };
    const missing = [
      !nextForm.wireguardAddresses ? "tunnel address" : undefined,
      !nextForm.wireguardEndpointIp ? "endpoint" : undefined,
      !nextForm.wireguardPublicKey && !setup?.vpn.hasWireguardPublicKey ? "peer public key" : undefined
    ].filter(Boolean);

    if (!nextForm.wireguardPrivateKey && !setup?.vpn.hasWireguardPrivateKey) {
      setError("Secure VPN keys are still being prepared. Try saving again in a moment.");
      return false;
    }

    if (missing.length > 0) {
      setError(`That config is missing ${missing.join(", ")}.`);
      return false;
    }

    setSetupDirty(true);
    setSetupForm(nextForm);
    return saveSetup(nextForm, "VPN config saved. Sensitive values are stored locally.");
  }

  async function saveSetup(payload: SetupForm = setupForm, savedNotice = "Setup saved."): Promise<boolean> {
    setSetupLoading(true);
    setError(undefined);
    setSetupNotice(undefined);

    try {
      const savedSetup = await api<SetupState>("/api/setup", {
        method: "POST",
        body: JSON.stringify(payload)
      });

      setSetup(savedSetup);
      setSetupDirty(false);
      setSetupNotice(savedNotice);
      await refresh();
      return true;
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Setup save failed.");
      return false;
    } finally {
      setSetupLoading(false);
    }
  }

  async function generateKeys(options?: { silent?: boolean }) {
    setKeygenLoading(true);
    setError(undefined);
    if (!options?.silent) {
      setSetupNotice(undefined);
    }

    try {
      const generatedSetup = await api<SetupState>("/api/setup/generate-keys", {
        method: "POST"
      });

      setSetup(generatedSetup);
      setSetupDirty(false);
      if (!options?.silent) {
        setSetupNotice("Secure VPN key prepared.");
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Key generation failed.");
    } finally {
      setKeygenLoading(false);
    }
  }

  async function copyClientPublicKey() {
    if (!setup?.vpn.wireguardClientPublicKey) {
      return;
    }

    await navigator.clipboard.writeText(setup.vpn.wireguardClientPublicKey);
    setSetupNotice("Client public key copied.");
  }

  async function copyValue(value: string, message: string) {
    await navigator.clipboard.writeText(value);
    setSetupNotice(message);
  }

  function openJellyseerr() {
    window.open(access?.jellyseerr?.localUrl ?? "http://127.0.0.1:5055/", "_blank", "noopener,noreferrer");
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/">
          <img src="/arrstack.svg" alt="" />
          <span>ArrStack</span>
        </a>
        <nav>
          <a href="#overview" className="active">
            <Activity size={17} />
            Overview
          </a>
          <a href="#setup">
            <ShieldCheck size={17} />
            Setup
          </a>
          <a href="#services">
            <Server size={17} />
            Services
          </a>
          <a href="#workflow">
            <Film size={17} />
            Workflow
          </a>
          <a href="#credentials">
            <KeyRound size={17} />
            Credentials
          </a>
        </nav>
      </aside>

      <main>
        <header className="topbar">
          <div>
            <span className="eyebrow">Local media control plane</span>
            <h1>Set up ArrStack in three steps</h1>
          </div>
          <button type="button" title="Refresh status" onClick={() => void refresh()}>
            <RefreshCw size={17} />
            Refresh
          </button>
        </header>

        {error ? (
          <div className="error-banner">
            <CircleAlert size={18} />
            {error}
          </div>
        ) : null}

        {!error && runtimeMessage ? (
          <div className="warning-banner">
            <CircleAlert size={18} />
            {runtimeMessage}
          </div>
        ) : null}

        <OnboardingFlow
          setupReady={Boolean(setup?.complete)}
          provisioning={provisioning}
          jellyseerrOnline={jellyseerrOnline}
          access={access}
          loading={loading}
          onStart={() => void bootstrapStack()}
          onCopyValue={(value, message) => void copyValue(value, message)}
          onOpenJellyseerr={openJellyseerr}
        />

        <SetupWizard
          setup={setup}
          loading={setupLoading}
          generatingKeys={keygenLoading}
          notice={setupNotice}
          onGenerateKeys={() => void generateKeys()}
          onCopyClientPublicKey={() => void copyClientPublicKey()}
          onSaveConfig={saveImportedWireGuardConfig}
        />

        <div id="overview">
          <StackSummary
            bootstrap={bootstrap}
            runtimes={runtimes}
            setupReady={Boolean(setup?.complete)}
            onBootstrap={() => void bootstrapStack()}
            onStackAction={(action) => void runStackAction(action)}
            loading={loading}
          />
          <ProvisioningPanel provisioning={provisioning} />
        </div>

        <div id="workflow">
          <MediaWorkflow overview={overview} runtimes={runtimes} />
        </div>

        <section id="services" className="services-section">
          <div className="section-heading">
            <div>
              <span className="eyebrow">Service catalog</span>
              <h2>Open-source apps, managed as modules</h2>
            </div>
          </div>
          <div className="services-grid">
            {SERVICE_CATALOG.map((service) => (
              <ServiceCard
                key={service.id}
                service={service}
                runtime={runtimeById.get(service.id)}
                onUpdateModule={(serviceId) => void updateModule(serviceId)}
                onOpenCredentials={setCredentialServiceId}
              />
            ))}
          </div>
        </section>

        <div id="credentials">
          <CredentialPanel
            bootstrap={bootstrap}
            access={access}
            onCopyValue={(value, message) => void copyValue(value, message)}
            onOpenJellyseerr={openJellyseerr}
          />
        </div>
      </main>

      <CommandDrawer result={actionResult} onClose={() => setActionResult(undefined)} />
      <CredentialDialog
        service={selectedCredentialService}
        fallbackName={selectedCredentialFallback}
        onClose={() => setCredentialServiceId(undefined)}
        onCopyValue={(value, message) => void copyValue(value, message)}
      />
    </div>
  );
}
