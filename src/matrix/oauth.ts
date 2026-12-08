import { type AuthMetadata, type OAuth, oauthSession, request, type Session } from "./api";

const clientsKey = "mattress.oauthClients";
const pendingKey = "mattress.oauth";

type Pending = {
  state: string;
  verifier: string;
  server: string;
  homeserver: string;
  deviceId: string;
  redirectUri: string;
  create: boolean;
  oauth: OAuth;
};

type Callback = { params: URLSearchParams; pending?: Pending };

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

const randomBytes = (size: number) => crypto.getRandomValues(new Uint8Array(size));

const newDeviceId = () => Array.from(randomBytes(10), (byte) => String.fromCharCode(65 + (byte % 26))).join("");

const challenge = async (verifier: string) =>
  base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));

async function clientId(metadata: AuthMetadata, redirectUri: string) {
  const key = `${metadata.issuer} ${redirectUri}`;
  const clients: Record<string, string> = JSON.parse(localStorage.getItem(clientsKey) ?? "{}");
  if (clients[key]) return clients[key];
  const { client_id } = await request<{ client_id: string }>(metadata.registration_endpoint!, {
    method: "POST",
    body: JSON.stringify({
      client_name: "Mattress",
      client_uri: `${location.origin}/`,
      logo_uri: `${location.origin}/icon-192.png`,
      redirect_uris: [redirectUri],
      response_types: ["code"],
      grant_types: ["authorization_code", "refresh_token"],
      token_endpoint_auth_method: "none",
      application_type: "web",
    }),
  });
  localStorage.setItem(clientsKey, JSON.stringify({ ...clients, [key]: client_id }));
  return client_id;
}

export async function startOAuth(options: {
  server: string;
  homeserver: string;
  metadata: AuthMetadata;
  create: boolean;
  deviceId?: string;
}) {
  const { metadata, create, deviceId = newDeviceId() } = options;
  const redirectUri = `${location.origin}/`;
  const pending: Pending = {
    state: base64url(randomBytes(16)),
    verifier: base64url(randomBytes(32)),
    server: options.server,
    homeserver: options.homeserver,
    deviceId,
    redirectUri,
    create,
    oauth: {
      clientId: await clientId(metadata, redirectUri),
      tokenEndpoint: metadata.token_endpoint,
      revocationEndpoint: metadata.revocation_endpoint,
    },
  };
  const url = new URL(metadata.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    response_mode: "query",
    client_id: pending.oauth.clientId,
    redirect_uri: redirectUri,
    scope: `urn:matrix:org.matrix.msc2967.client:api:* urn:matrix:org.matrix.msc2967.client:device:${deviceId}`,
    state: pending.state,
    code_challenge: await challenge(pending.verifier),
    code_challenge_method: "S256",
    ...(create && { prompt: "create" }),
  }).toString();
  sessionStorage.setItem(pendingKey, JSON.stringify(pending));
  location.assign(url);
}

function captureCallback(): Callback | undefined {
  const params = new URLSearchParams(location.search);
  if (!params.has("state") || !(params.has("code") || params.has("error"))) return undefined;
  const stored = sessionStorage.getItem(pendingKey);
  sessionStorage.removeItem(pendingKey);
  history.replaceState(history.state, "", location.pathname + location.hash);
  return { params, pending: stored ? (JSON.parse(stored) as Pending) : undefined };
}

export async function finishOAuth({ params, pending }: Callback): Promise<Session> {
  if (!pending || params.get("state") !== pending.state) throw new Error("This sign-in expired. Try again");
  const error = params.get("error");
  if (error === "access_denied") throw new Error(pending.create ? "Sign-up was cancelled" : "Sign-in was cancelled");
  if (error) throw new Error(params.get("error_description") ?? error);
  return oauthSession(
    pending.homeserver,
    pending.oauth,
    {
      grant_type: "authorization_code",
      code: params.get("code") ?? "",
      redirect_uri: pending.redirectUri,
      code_verifier: pending.verifier,
    },
    pending.deviceId,
  );
}

let callback = captureCallback();

export function takeCallback() {
  const taken = callback;
  callback = undefined;
  return taken;
}
