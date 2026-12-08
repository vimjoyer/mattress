export type Session = {
  homeserver: string;
  userId: string;
  deviceId: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  oauth?: OAuth;
};

export type OAuth = { clientId: string; tokenEndpoint: string; revocationEndpoint?: string };

export type AuthMetadata = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  revocation_endpoint?: string;
  prompt_values_supported?: string[];
  scopes_supported?: string[];
};

export type Expired = Pick<Session, "homeserver" | "userId" | "deviceId">;

export type Server = {
  homeserver: string;
  password: boolean;
  oauth?: AuthMetadata;
  oauthPreferred: boolean;
  slidingSync: boolean;
};

export class MatrixError extends Error {
  constructor(
    readonly status: number,
    readonly errcode: string,
    message: string,
    readonly retryAfterMs?: number,
    readonly softLogout = false,
  ) {
    super(message);
  }
}

export type RegistrationFlow = { stages: string[] };

export type Registration = {
  session?: string;
  flows: RegistrationFlow[];
  params: Record<string, unknown>;
  completed: string[];
  errcode?: string;
  error?: string;
};

export type Tokens = {
  access_token: string;
  refresh_token?: string;
  expires_in_ms?: number;
};

type LoginResult = Tokens & {
  user_id: string;
  device_id: string;
};

const matrixError = (response: Response, body: Record<string, unknown>) =>
  new MatrixError(
    response.status,
    typeof body.errcode === "string" ? body.errcode : "M_UNKNOWN",
    [body.error_description, body.error].find((text): text is string => typeof text === "string") ?? response.statusText,
    typeof body.retry_after_ms === "number" ? body.retry_after_ms : undefined,
    body.soft_logout === true,
  );

export async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...init.headers },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw matrixError(response, body);
  return body as T;
}

const trimSlashes = (url: string) => url.replace(/\/+$/, "");

const withScheme = (server: string) =>
  /^https?:\/\//.test(server) ? server : `https://${server}`;

async function discoverHomeserver(server: string): Promise<string> {
  const base = trimSlashes(withScheme(server.trim()));
  const wellKnown = await fetch(`${base}/.well-known/matrix/client`)
    .then((response) => (response.ok ? response.json() : undefined))
    .catch(() => undefined);
  const discovered: unknown = wellKnown?.["m.homeserver"]?.base_url;
  return typeof discovered === "string" ? trimSlashes(discovered) : base;
}

const authMetadata = (homeserver: string) =>
  request<AuthMetadata>(`${homeserver}/_matrix/client/v1/auth_metadata`)
    .catch(() => request<AuthMetadata>(`${homeserver}/_matrix/client/unstable/org.matrix.msc2965/auth_metadata`))
    .then(
      (metadata) => (metadata.registration_endpoint ? metadata : undefined),
      () => undefined,
    );

type LoginFlow = {
  type: string;
  oauth_aware_preferred?: boolean;
  "org.matrix.msc3824.delegated_oidc_compatibility"?: boolean;
};

const preferred = (flow: LoginFlow) =>
  flow.type === "m.login.sso" &&
  !!(flow.oauth_aware_preferred ?? flow["org.matrix.msc3824.delegated_oidc_compatibility"]);

export async function resolveServer(server: string): Promise<Server> {
  const homeserver = await discoverHomeserver(server);
  const [login, versions, oauth] = await Promise.all([
    request<{ flows: LoginFlow[] }>(`${homeserver}/_matrix/client/v3/login`).catch((failure: unknown) => ({
      failure,
    })),
    request<{ unstable_features?: Record<string, boolean> }>(`${homeserver}/_matrix/client/versions`).catch(() => undefined),
    authMetadata(homeserver),
  ]);
  if ("failure" in login && !oauth) throw login.failure;
  return {
    homeserver,
    password: "flows" in login && login.flows.some((flow) => flow.type === "m.login.password"),
    oauth,
    oauthPreferred: "flows" in login && login.flows.some(preferred),
    slidingSync: !versions || versions.unstable_features?.["org.matrix.simplified_msc3575"] === true,
  };
}

export async function login(
  homeserver: string,
  user: string,
  password: string,
  deviceId?: string,
): Promise<Session> {
  const result = await request<LoginResult>(`${homeserver}/_matrix/client/v3/login`, {
    method: "POST",
    body: JSON.stringify({
      type: "m.login.password",
      identifier: { type: "m.id.user", user },
      password,
      device_id: deviceId,
      initial_device_display_name: deviceId ? undefined : "Mattress",
      refresh_token: true,
    }),
  });
  return toSession(homeserver, result);
}

const withTokens = <T extends Omit<Session, "accessToken">>(session: T, tokens: Tokens) => ({
  ...session,
  accessToken: tokens.access_token,
  refreshToken: tokens.refresh_token ?? session.refreshToken,
  expiresAt: tokens.expires_in_ms ? Date.now() + tokens.expires_in_ms : undefined,
});

const toSession = (homeserver: string, result: LoginResult): Session =>
  withTokens({ homeserver, userId: result.user_id, deviceId: result.device_id }, result);

export async function register(homeserver: string, body: Record<string, unknown>): Promise<Session | Registration> {
  const response = await fetch(`${homeserver}/_matrix/client/v3/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (response.status === 401 && Array.isArray(result.flows)) return { params: {}, completed: [], ...result };
  if (!response.ok) throw matrixError(response, result);
  return toSession(homeserver, result);
}

export const usernameAvailable = (homeserver: string, username: string) =>
  request<{ available: boolean }>(
    `${homeserver}/_matrix/client/v3/register/available?username=${encodeURIComponent(username)}`,
  ).then((result) => result.available);

export const registrationTokenValid = (homeserver: string, token: string) =>
  request<{ valid: boolean }>(
    `${homeserver}/_matrix/client/v1/register/m.login.registration_token/validity?token=${encodeURIComponent(token)}`,
  ).then((result) => result.valid);

export const requestEmailToken = (homeserver: string, email: string, clientSecret: string, sendAttempt: number) =>
  request<{ sid: string }>(`${homeserver}/_matrix/client/v3/register/email/requestToken`, {
    method: "POST",
    body: JSON.stringify({ email, client_secret: clientSecret, send_attempt: sendAttempt }),
  }).then((result) => result.sid);

export const authFallback = (homeserver: string, stage: string, session: string) =>
  `${homeserver}/_matrix/client/v3/auth/${encodeURIComponent(stage)}/fallback/web?session=${encodeURIComponent(session)}`;

const form = <T>(url: string, params: Record<string, string>) =>
  request<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });

const grant = (url: string, params: Record<string, string>) =>
  form<{ access_token: string; refresh_token?: string; expires_in?: number }>(url, params).then(
    ({ expires_in, ...tokens }): Tokens => ({ ...tokens, expires_in_ms: expires_in && expires_in * 1000 }),
  );

export const oauthTokens = (oauth: OAuth, params: Record<string, string>) =>
  grant(oauth.tokenEndpoint, { ...params, client_id: oauth.clientId });

export async function oauthSession(
  homeserver: string,
  oauth: OAuth,
  tokens: Tokens,
  deviceId: string,
): Promise<Session> {
  const whoami = await request<{ user_id: string; device_id?: string }>(
    `${homeserver}/_matrix/client/v3/account/whoami`,
    { headers: { Authorization: `Bearer ${tokens.access_token}` } },
  );
  return withTokens({ homeserver, userId: whoami.user_id, deviceId: whoami.device_id ?? deviceId, oauth }, tokens);
}

export async function refreshSession(session: Session): Promise<Session> {
  const { oauth, refreshToken = "" } = session;
  const tokens = oauth
    ? await grant(oauth.tokenEndpoint, { grant_type: "refresh_token", refresh_token: refreshToken, client_id: oauth.clientId })
    : await request<Tokens>(`${session.homeserver}/_matrix/client/v3/refresh`, {
        method: "POST",
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
  return withTokens(session, tokens);
}

export async function logout(session: Session): Promise<void> {
  const { oauth } = session;
  const revocation = oauth?.revocationEndpoint;
  if (oauth && revocation) {
    const revoke = (token: string, hint: string) =>
      form(revocation, { token, token_type_hint: hint, client_id: oauth.clientId });
    await Promise.all([
      revoke(session.accessToken, "access_token"),
      session.refreshToken && revoke(session.refreshToken, "refresh_token"),
    ]);
    return;
  }
  await request(`${session.homeserver}/_matrix/client/v3/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${session.accessToken}` },
    body: "{}",
  });
}

export const passwordAuth = (userId: string, password: string) => ({
  type: "m.login.password",
  identifier: { type: "m.id.user", user: userId },
  password,
});

export const authed =
  (session: Session) =>
  <T>(path: string, init: RequestInit = {}) =>
    request<T>(`${session.homeserver}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${session.accessToken}`, ...init.headers },
    });
