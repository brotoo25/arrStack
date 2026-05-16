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
  Upload,
  Wand2,
  X
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
type SecondaryPanel = "operations";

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
          title={visible ? `Hide ${label}` : `Show ${label}`}
          onClick={() => setVisible((current) => !current)}
        >
          {visible ? <EyeOff size={15} /> : <Eye size={15} />}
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
  loading
}: {
  setupReady: boolean;
  provisioning?: ProvisioningState;
  jellyseerrOnline: boolean;
  access?: AccessState;
  loading: boolean;
}) {
  const configured = provisioning?.status === "ready";
  const credentialsReady = Boolean(configured && jellyseerrOnline && access?.jellyseerr);
  const preparing = loading || provisioning?.status === "running";
  const setupStep: StepState = setupReady ? "complete" : "current";
  const configureStep: StepState = !setupReady ? "locked" : configured ? "complete" : "current";
  const loginStep: StepState = credentialsReady || configured ? "current" : "locked";
  const currentStep = !setupReady ? 1 : configured ? 3 : 2;
  const stageStatus = !setupReady
    ? "VPN setup required"
    : preparing
      ? "Preparing the stack"
      : !configured
        ? "Ready to start"
        : credentialsReady
          ? "Ready to request"
          : "Waiting for Jellyseerr";
  const stageCopy = !setupReady
    ? "Add one WireGuard config first. After that, ArrStack can start the stack and wire the apps together."
    : !configured
      ? "Start the stack once. ArrStack will create credentials, connect the services, and prepare Jellyseerr."
      : credentialsReady
        ? "Jellyseerr is the front door. Open it, sign in with the generated Jellyfin login, and request movies."
        : "The apps are configured. Jellyseerr will unlock as soon as the service is reachable.";

  return (
    <section className={`etcher-stage ${credentialsReady ? "stage-ready" : ""}`} aria-label="ArrStack request flow">
      <div className="stage-kicker">
        <span className="eyebrow">ArrStack</span>
        <span className="stage-progress-pill">
          <CircleDashed size={15} />
          {currentStep}/3
        </span>
      </div>

      <div className="stage-copy">
        <span>{stageStatus}</span>
        <h1>Request movies through Jellyseerr.</h1>
        <p>{stageCopy}</p>
      </div>

      <div className="etcher-flow">
        <article className={`onboarding-step step-${setupStep}`}>
          <span className="step-number">1</span>
          <div>
            <ShieldCheck size={24} />
            <span className="eyebrow">VPN</span>
            <h2>{setupReady ? "Ready" : "Add config"}</h2>
            <p>{setupReady ? "Tunnel values are saved locally." : "Paste one WireGuard config."}</p>
          </div>
          {stepIcon(setupStep)}
        </article>

        <article className={`onboarding-step step-${configureStep}`}>
          <span className="step-number">2</span>
          <div>
            <Boxes size={24} />
            <span className="eyebrow">Stack</span>
            <h2>{configured ? "Configured" : "Prepare"}</h2>
            <p>{configured ? "Apps are connected." : "Start containers and provision apps."}</p>
          </div>
          {preparing ? <LoaderCircle size={18} className="spin" /> : stepIcon(configureStep)}
        </article>

        <article className={`onboarding-step step-${loginStep}`}>
          <span className="step-number">3</span>
          <div>
            <Film size={24} />
            <span className="eyebrow">Request</span>
            <h2>Jellyseerr</h2>
            <p>{credentialsReady ? "Ready for movie requests." : "Unlocks after setup."}</p>
          </div>
          {credentialsReady ? <LogIn size={18} /> : stepIcon(loginStep)}
        </article>
      </div>
    </section>
  );
}

function HealthDock({ overview, runtimes }: { overview?: MediaOverview; runtimes: ServiceRuntime[] }) {
  const online = runtimes.filter((service) => service.status === "online").length;
  const blocked = runtimes.filter((service) => service.status === "blocked").length;
  const ready = overview?.readiness.filter((item) => item.state === "ready").length ?? 0;
  const total = overview?.readiness.length ?? 0;
  const jellyseerr = runtimes.find((service) => service.id === "jellyseerr");

  return (
    <section className="health-dock" aria-label="Stack health checks">
      <div>
        <span>Jellyseerr</span>
        <StatusPill status={jellyseerr?.status ?? "unknown"} />
      </div>
      <div>
        <span>Services</span>
        <strong>
          {online}/{SERVICE_CATALOG.length}
        </strong>
      </div>
      <div>
        <span>Readiness</span>
        <strong>
          {ready}/{total || "-"}
        </strong>
      </div>
      <div>
        <span>Blocked</span>
        <strong>{blocked}</strong>
      </div>
      <a href="#overview">Health details</a>
    </section>
  );
}

function installStatusIcon(state: StepState) {
  if (state === "complete") {
    return <CheckCircle2 size={17} />;
  }

  if (state === "current") {
    return <LoaderCircle size={17} className="spin" />;
  }

  return <CircleDashed size={17} />;
}

function InstallProgressStep({
  state,
  label,
  title,
  detail
}: {
  state: StepState;
  label: string;
  title: string;
  detail: string;
}) {
  return (
    <article className={`install-progress-step install-step-${state}`}>
      {installStatusIcon(state)}
      <div>
        <span>{label}</span>
        <strong>{title}</strong>
        <p>{detail}</p>
      </div>
    </article>
  );
}

function InstallProgressDock({
  provisioning,
  runtimes,
  access,
  loading,
  onBootstrap
}: {
  provisioning?: ProvisioningState;
  runtimes: ServiceRuntime[];
  access?: AccessState;
  loading: boolean;
  onBootstrap: () => void;
}) {
  const state: ProvisioningState = provisioning ?? { status: "idle", steps: [] };
  const online = runtimes.filter((service) => service.status === "online").length;
  const totalServices = SERVICE_CATALOG.length;
  const jellyseerr = runtimes.find((service) => service.id === "jellyseerr");
  const provisioned = state.steps.filter(
    (step) => step.status === "configured" || step.status === "skipped"
  ).length;
  const totalProvisioning = state.steps.length || stepsTemplateCount;
  const containersComplete = online === totalServices && totalServices > 0;
  const containersActive = loading || online > 0 || state.status === "running";
  const provisioningComplete = state.status === "ready";
  const provisioningActive = state.status === "running" || provisioned > 0 || containersComplete;
  const requestReady = Boolean(access?.jellyseerr && jellyseerr?.status === "online");
  const requestActive = provisioningComplete || jellyseerr?.status === "starting";
  const containerState: StepState = containersComplete ? "complete" : containersActive ? "current" : "locked";
  const provisioningState: StepState = provisioningComplete
    ? "complete"
    : provisioningActive
      ? "current"
      : "locked";
  const requestState: StepState = requestReady ? "complete" : requestActive ? "current" : "locked";
  const heading =
    state.status === "failed"
      ? "Install needs attention"
      : loading || state.status === "running"
        ? "Installing stack"
        : "Ready to install";

  return (
    <section className={`install-dock install-${state.status}`} aria-label="Stack installation progress">
      <div className="install-dock-header">
        <div>
          <span className="eyebrow">Stage 2</span>
          <h2>{heading}</h2>
          <p>Create containers, wait for local APIs, provision app settings, then unlock Jellyseerr.</p>
        </div>
        <button type="button" className="primary-action" onClick={onBootstrap} disabled={loading}>
          {loading ? <LoaderCircle size={17} className="spin" /> : <Play size={17} />}
          {loading ? "Installing" : "Start & configure"}
        </button>
      </div>

      {state.error ? (
        <div className="install-error">
          <CircleAlert size={16} />
          {state.error}
        </div>
      ) : null}

      <div className="install-progress-grid">
        <InstallProgressStep
          state={containerState}
          label="Containers"
          title={containersComplete ? "Created" : containersActive ? "Starting" : "Ready"}
          detail={`${online}/${totalServices} services online`}
        />
        <InstallProgressStep
          state={provisioningState}
          label="Provisioning"
          title={provisioningComplete ? "Settings applied" : provisioningActive ? "Applying settings" : "Waiting"}
          detail={`${provisioned}/${totalProvisioning} steps complete`}
        />
        <InstallProgressStep
          state={requestState}
          label="Requests"
          title={requestReady ? "Jellyseerr ready" : requestActive ? "Waiting for Jellyseerr" : "Locked"}
          detail={
            requestReady
              ? "Jellyseerr web app is online"
              : access?.jellyseerr
                ? "Generated login ready; waiting for service"
                : "Generated login appears after provisioning"
          }
        />
      </div>

      {state.steps.length > 0 ? (
        <div className="install-provisioning-list">
          {state.steps.map((step) => (
            <span key={step.id} className={`install-provisioning-step step-${step.status}`}>
              {provisioningIcon(step.status)}
              {step.label}
            </span>
          ))}
        </div>
      ) : null}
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
            Open your VPN provider, download a WireGuard config, then import it below. If the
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
  const [configFileName, setConfigFileName] = useState<string>();
  const [fileImportError, setFileImportError] = useState<string>();
  const [draggingConfig, setDraggingConfig] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const complete = Boolean(setup?.complete);
  const keyReady = Boolean(setup?.vpn.hasWireguardPrivateKey);
  const publicKeyReady = Boolean(setup?.vpn.wireguardClientPublicKey);

  async function importConfigFile(file?: File | null) {
    if (!file) {
      return;
    }

    setFileImportError(undefined);

    if (file.name.toLowerCase().endsWith(".zip")) {
      setFileImportError("Extract the WireGuard .conf file from the download, then import that file.");
      return;
    }

    if (file.size > 256 * 1024) {
      setFileImportError("That file is too large for a WireGuard config.");
      return;
    }

    try {
      const text = await file.text();

      if (!text.trim()) {
        setFileImportError("That config file is empty.");
        return;
      }

      if (text.includes("\u0000")) {
        setFileImportError("That looks like a binary file. Import the provider's plain-text .conf file.");
        return;
      }

      setConfigText(text.trim());
      setConfigFileName(file.name);
    } catch {
      setFileImportError("ArrStack could not read that config file.");
    }
  }

  async function saveConfig() {
    const saved = await onSaveConfig(configText);

    if (saved) {
      setConfigText("");
      setConfigFileName(undefined);
      setFileImportError(undefined);
    }
  }

  return (
    <section className={`setup-panel ${complete ? "setup-complete" : ""}`}>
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
              <label htmlFor="wg-config">Import WireGuard config</label>
              <p>Drop a provider config file, choose one from disk, or paste the contents below.</p>
            </div>
          </div>
          <div
            className={`config-file-drop ${draggingConfig ? "config-file-dragging" : ""}`}
            onDragEnter={(event) => {
              event.preventDefault();
              setDraggingConfig(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
              setDraggingConfig(true);
            }}
            onDragLeave={() => setDraggingConfig(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDraggingConfig(false);
              void importConfigFile(event.dataTransfer.files.item(0));
            }}
          >
            <input
              ref={fileInputRef}
              className="config-file-input"
              type="file"
              accept=".conf,.txt,.wg,text/plain,application/octet-stream"
              onChange={(event) => {
                const file = event.currentTarget.files?.item(0);
                event.currentTarget.value = "";
                void importConfigFile(file);
              }}
            />
            <div>
              <strong>{configFileName ?? "Drop provider config file"}</strong>
              <span>
                {configFileName
                  ? "Loaded into the editor below."
                  : "Supports plain-text WireGuard .conf files."}
              </span>
            </div>
            <button type="button" onClick={() => fileInputRef.current?.click()}>
              <Upload size={16} />
              Choose file
            </button>
          </div>
          {fileImportError ? (
            <div className="config-import-error">
              <CircleAlert size={15} />
              {fileImportError}
            </div>
          ) : null}
          <textarea
            id="wg-config"
            value={configText}
            onChange={(event) => {
              setConfigText(event.target.value);
              setConfigFileName(undefined);
              setFileImportError(undefined);
            }}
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

function OperationsMetric({
  icon,
  label,
  value,
  detail
}: {
  icon: ReactNode;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="operations-metric">
      <span>{icon}</span>
      <div>
        <strong>{value}</strong>
        <small>{label}</small>
      </div>
      <em>{detail}</em>
    </div>
  );
}

function OperationsCenterDialog({
  panel,
  bootstrap,
  runtimes,
  setupReady,
  loading,
  provisioning,
  overview,
  runtimeById,
  access,
  onClose,
  onBootstrap,
  onStackAction,
  onUpdateModule,
  onOpenCredentials,
  onCopyValue,
  onOpenJellyseerr
}: {
  panel?: SecondaryPanel;
  bootstrap?: BootstrapState;
  runtimes: ServiceRuntime[];
  setupReady: boolean;
  loading: boolean;
  provisioning?: ProvisioningState;
  overview?: MediaOverview;
  runtimeById: Map<string, ServiceRuntime>;
  access?: AccessState;
  onClose: () => void;
  onBootstrap: () => void;
  onStackAction: (action: Exclude<StackAction, "start">) => void;
  onUpdateModule: (serviceId: string) => void;
  onOpenCredentials: (serviceId: string) => void;
  onCopyValue: (value: string, message: string) => void;
  onOpenJellyseerr: () => void;
}) {
  if (!panel) {
    return null;
  }

  const online = runtimes.filter((service) => service.status === "online").length;
  const blocked = runtimes.filter((service) => service.status === "blocked").length;
  const readinessReady = overview?.readiness.filter((item) => item.state === "ready").length ?? 0;
  const readinessTotal = overview?.readiness.length ?? 0;
  const stackOnline = online > 0;
  const provisionState: ProvisioningState = provisioning ?? { status: "idle", steps: [] };
  const credentials = access?.jellyseerr;
  const credentialServices = access?.services.filter(
    (service) => service.username || service.password || service.apiKey
  ).length ?? 0;
  const requestReady = Boolean(credentials && runtimeById.get("jellyseerr")?.status === "online");

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="operations-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="operations-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="operations-header">
          <div>
            <span className="eyebrow">ArrStack</span>
            <h2 id="operations-dialog-title">Operations center</h2>
            <p>One place to start the stack, scan service health, open modules, and get generated access.</p>
          </div>
          <button type="button" title="Close" className="icon-button" onClick={onClose}>
            <X size={17} />
          </button>
        </header>

        <div className="operations-shell">
          <section className="operations-hero" aria-label="Stack summary">
            <div>
              <span className="eyebrow">Local control plane</span>
              <h3>{bootstrap?.stackId ?? "Unclaimed local stack"}</h3>
              <p>
                {setupReady
                  ? "The stack can be started, updated, inspected, and opened from this workspace."
                  : "Save a WireGuard config before stack lifecycle actions unlock."}
              </p>
            </div>
            <OperationsMetric
              icon={<Activity size={18} />}
              label="Services online"
              value={`${online}/${SERVICE_CATALOG.length}`}
              detail={blocked > 0 ? `${blocked} blocked` : "Live status"}
            />
            <OperationsMetric
              icon={<Radar size={18} />}
              label="Readiness"
              value={`${readinessReady}/${readinessTotal || "-"}`}
              detail={provisionState.status === "running" ? "Configuring" : "Checks"}
            />
            <OperationsMetric
              icon={<KeyRound size={18} />}
              label="Generated access"
              value={credentials ? "Ready" : "Pending"}
              detail={`${credentialServices} services`}
            />
          </section>

          <section className="operations-grid">
            <article className="operations-card operations-control">
              <div className="operations-card-heading">
                <span className="operations-card-icon">
                  <Boxes size={18} />
                </span>
                <div>
                  <span className="eyebrow">Stack lifecycle</span>
                  <h3>{loading ? "Working on the stack" : stackOnline ? "Stack is active" : "Stack is idle"}</h3>
                </div>
              </div>
              <p>
                {setupReady
                  ? "Start provisioning, recreate images, or stop every container as one compose stack."
                  : "VPN setup is the only prerequisite for stack actions."}
              </p>
              <div className="operations-action-grid">
                <button
                  type="button"
                  className="primary-action"
                  onClick={onBootstrap}
                  disabled={loading || !setupReady}
                >
                  {loading ? <LoaderCircle size={17} className="spin" /> : <Play size={17} />}
                  {loading ? "Configuring" : setupReady ? "Start & configure" : "Needs VPN"}
                </button>
                <button
                  type="button"
                  onClick={() => onStackAction("restart")}
                  disabled={loading || !setupReady || !stackOnline}
                >
                  <RotateCcw size={16} />
                  Restart
                </button>
                <button type="button" onClick={() => onStackAction("update")} disabled={loading || !setupReady}>
                  <RefreshCw size={16} />
                  Update
                </button>
                <button type="button" onClick={() => onStackAction("stop")} disabled={loading || !stackOnline}>
                  <Square size={14} />
                  Stop
                </button>
              </div>
            </article>

            <article className="operations-card operations-access">
              <div className="operations-card-heading">
                <span className="operations-card-icon warm">
                  <LogIn size={18} />
                </span>
                <div>
                  <span className="eyebrow">Request access</span>
                  <h3>{requestReady ? "Jellyseerr is ready" : "Jellyseerr access"}</h3>
                </div>
              </div>
              {credentials ? (
                <>
                  <div className="operations-login">
                    <span>Login with {credentials.loginProvider}</span>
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
                  </div>
                  <div className="operations-action-grid compact">
                    <button type="button" className="primary-action" onClick={onOpenJellyseerr}>
                      <ExternalLink size={16} />
                      Open Jellyseerr
                    </button>
                  </div>
                </>
              ) : (
                <p>Generated sign-in appears here after ArrStack provisions Jellyseerr.</p>
              )}
            </article>
          </section>

          <section className="operations-card operations-modules" aria-label="Service modules">
            <div className="operations-card-heading">
              <span className="operations-card-icon">
                <Server size={18} />
              </span>
              <div>
                <span className="eyebrow">Modules</span>
                <h3>Independently upgradeable apps</h3>
              </div>
            </div>
            <div className="operations-module-grid">
              {SERVICE_CATALOG.map((service) => {
                const runtime = runtimeById.get(service.id);

                return (
                  <article key={service.id} className="operations-module">
                    <span className="operations-module-accent" style={{ background: service.accent }} />
                    <div>
                      <strong>{service.name}</strong>
                      <small>{getCategoryLabel(service.category)}</small>
                    </div>
                    <StatusPill status={runtime?.status ?? "unknown"} />
                    <div className="operations-module-actions">
                      <button
                        type="button"
                        title={`Update only ${service.name}`}
                        onClick={() => onUpdateModule(service.id)}
                      >
                        <RefreshCw size={15} />
                      </button>
                      <button
                        type="button"
                        title={`Show ${service.name} credentials`}
                        onClick={() => onOpenCredentials(service.id)}
                      >
                        <KeyRound size={15} />
                      </button>
                      <a href={runtime?.localUrl ?? getLocalServiceUrl(service)} target="_blank" rel="noreferrer">
                        <ExternalLink size={15} />
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="operations-paths" aria-label="Generated files">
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
          </section>
        </div>
      </section>
    </div>
  );
}

function CredentialPanel({
  access,
  onCopyValue,
  onOpenJellyseerr
}: {
  access?: AccessState;
  onCopyValue: (value: string, message: string) => void;
  onOpenJellyseerr: () => void;
}) {
  const credentials = access?.jellyseerr;

  return (
    <section className="credential-panel stage-access-panel" aria-label="Jellyseerr request access">
      <div className="section-heading compact">
        <div>
          <span className="eyebrow">Stage 3</span>
          <h2>Open Jellyseerr</h2>
        </div>
        {credentials ? (
          <button type="button" className="primary-action" onClick={onOpenJellyseerr}>
            <ExternalLink size={16} />
            Open Jellyseerr
          </button>
        ) : null}
      </div>

      {credentials ? (
        <div className="credential-login-card">
          <div>
            <span className="eyebrow">Jellyfin credentials</span>
            <h3>Login with {credentials.loginProvider}</h3>
            <p>Use this generated Jellyfin login in Jellyseerr to request movies.</p>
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
        </div>
      ) : (
        <div className="credential-empty">
          <CircleDashed size={18} />
          Generated Jellyfin login details appear here after provisioning completes.
        </div>
      )}
    </section>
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
  const [credentialServiceId, setCredentialServiceId] = useState<string>();
  const [secondaryPanel, setSecondaryPanel] = useState<SecondaryPanel>();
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
  const onlineCount = runtimes.filter((service) => service.status === "online").length;
  const blockedCount = runtimes.filter((service) => service.status === "blocked").length;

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

    try {
      setBootstrap(await api<BootstrapState>("/api/bootstrap", { method: "POST" }));
      const latestSetup = await api<SetupState>("/api/setup");
      setSetup(latestSetup);

      if (!latestSetup.complete) {
        throw new Error("Save a complete VPN config before starting containers.");
      }

      let stackActionError: unknown;
      let stackActionSettled = false;
      const stackAction = api<unknown>("/api/stack/actions", {
        method: "POST",
        body: JSON.stringify({ action: "start" })
      })
        .then(
          () => undefined,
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

    try {
      let stackActionError: unknown;
      let stackActionSettled = false;
      const stackAction = api<unknown>("/api/stack/actions", {
        method: "POST",
        body: JSON.stringify({ action })
      })
        .then(
          () => undefined,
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
      await api<unknown>(`/api/services/${serviceId}/actions`, {
        method: "POST",
        body: JSON.stringify({ action: "update" })
      });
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
      <header className="topbar">
        <a className="brand" href="/">
          <img src="/arrstack.svg" alt="" />
          <span>ArrStack</span>
        </a>
        <nav aria-label="Secondary navigation">
          <a href="#setup">Setup</a>
          <button
            type="button"
            className="control-center-trigger"
            aria-haspopup="dialog"
            onClick={() => setSecondaryPanel("operations")}
          >
            <Boxes size={16} />
            <span>
              <strong>Operations</strong>
              <small>
                {onlineCount}/{SERVICE_CATALOG.length} online
              </small>
            </span>
            <em>{blockedCount > 0 ? `${blockedCount} blocked` : access?.jellyseerr ? "Access ready" : "Access pending"}</em>
          </button>
        </nav>
        <div className="topbar-actions">
          <button type="button" title="Refresh status" onClick={() => void refresh()}>
            <RefreshCw size={17} />
            Refresh
          </button>
        </div>
      </header>

      <main>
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
        />

        {setup?.complete ? (
          provisioning?.status === "ready" ? (
            <CredentialPanel
              access={access}
              onCopyValue={(value, message) => void copyValue(value, message)}
              onOpenJellyseerr={openJellyseerr}
            />
          ) : (
            <InstallProgressDock
              provisioning={provisioning}
              runtimes={runtimes}
              access={access}
              loading={loading}
              onBootstrap={() => void bootstrapStack()}
            />
          )
        ) : null}

        {!setup?.complete ? (
          <div id="setup">
            <SetupWizard
              setup={setup}
              loading={setupLoading}
              generatingKeys={keygenLoading}
              notice={setupNotice}
              onGenerateKeys={() => void generateKeys()}
              onCopyClientPublicKey={() => void copyClientPublicKey()}
              onSaveConfig={saveImportedWireGuardConfig}
            />
          </div>
        ) : null}

      </main>

      <OperationsCenterDialog
        panel={secondaryPanel}
        bootstrap={bootstrap}
        runtimes={runtimes}
        setupReady={Boolean(setup?.complete)}
        loading={loading}
        provisioning={provisioning}
        overview={overview}
        runtimeById={runtimeById}
        access={access}
        onClose={() => setSecondaryPanel(undefined)}
        onBootstrap={() => void bootstrapStack()}
        onStackAction={(action) => void runStackAction(action)}
        onUpdateModule={(serviceId) => void updateModule(serviceId)}
        onOpenCredentials={setCredentialServiceId}
        onCopyValue={(value, message) => void copyValue(value, message)}
        onOpenJellyseerr={openJellyseerr}
      />
      <CredentialDialog
        service={selectedCredentialService}
        fallbackName={selectedCredentialFallback}
        onClose={() => setCredentialServiceId(undefined)}
        onCopyValue={(value, message) => void copyValue(value, message)}
      />
    </div>
  );
}
