export type Session = {
  homeserver: string;
  userId: string;
  deviceId: string;
  accessToken: string;
  refreshToken?: string;
};

export type Expired = Pick<Session, "homeserver" | "userId" | "deviceId">;

export type Server = {
  homeserver: string;
  password: boolean;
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

type LoginResult = {
  user_id: string;
  device_id: string;
  access_token: string;
  refresh_token?: string;
};

const matrixError = (response: Response, body: Record<string, unknown>) =>
  new MatrixError(
    response.status,
    typeof body.errcode === "string" ? body.errcode : "M_UNKNOWN",
    typeof body.error === "string" ? body.error : response.statusText,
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

export async function resolveServer(server: string): Promise<Server> {
  const homeserver = await discoverHomeserver(server);
  const [{ flows }, versions] = await Promise.all([
    request<{ flows: { type: string }[] }>(`${homeserver}/_matrix/client/v3/login`),
    request<{ unstable_features?: Record<string, boolean> }>(`${homeserver}/_matrix/client/versions`).catch(() => undefined),
  ]);
  return {
    homeserver,
    password: flows.some((flow) => flow.type === "m.login.password"),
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

const toSession = (homeserver: string, result: LoginResult): Session => ({
  homeserver,
  userId: result.user_id,
  deviceId: result.device_id,
  accessToken: result.access_token,
  refreshToken: result.refresh_token,
});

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

export async function refreshSession(session: Session): Promise<Session> {
  const result = await request<{ access_token: string; refresh_token?: string }>(
    `${session.homeserver}/_matrix/client/v3/refresh`,
    { method: "POST", body: JSON.stringify({ refresh_token: session.refreshToken }) },
  );
  return { ...session, accessToken: result.access_token, refreshToken: result.refresh_token ?? session.refreshToken };
}

export async function logout(session: Session): Promise<void> {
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
