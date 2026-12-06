import { createSignal } from "solid-js";
import { createStore } from "solid-js/store";
import type { IRtcTransport } from "matrix-widget-api";
import { serverOf } from "./address";
import { MatrixError } from "./matrix/api";
import { callApi, fetchJson } from "./matrix/client";
import { session } from "./matrix/session";

const idle = { roomId: undefined as string | undefined, joined: false, audio: true, video: false, deafened: false, sharing: false };
const [call, setCall] = createStore({ ...idle });
const [livekit, setLivekit] = createSignal(true);
let host: HTMLElement | undefined;

export { call, idle, livekit, setCall };

export const setCallHost = (element: HTMLElement) => (host = element);

export const callHost = () => host;

const features = new Map<string, Promise<Record<string, boolean>>>();
const transports = new Map<string, Promise<IRtcTransport[]>>();

function once<T>(cache: Map<string, Promise<T>>, load: (userId: string) => Promise<T>) {
  const userId = session()!.userId;
  const known = cache.get(userId) ?? load(userId);
  cache.set(userId, known);
  known.catch(() => cache.get(userId) === known && cache.delete(userId));
  return known;
}

const answered = (error: unknown) => {
  if (error instanceof MatrixError) return undefined;
  throw error;
};

export const serverFeatures = () =>
  once(features, () =>
    callApi<{ unstable_features?: Record<string, boolean> }>("GET", "/_matrix/client/versions").then(
      (body) => body.unstable_features ?? {},
    ),
  );

async function listed() {
  const supported = await serverFeatures();
  if (supported["org.matrix.msc4143.stable"])
    return (await callApi<{ transports?: IRtcTransport[] }>("GET", "/_matrix/client/v1/rtc/transports")).transports;
  if (supported["org.matrix.msc4143"])
    return (
      await callApi<{ rtc_transports?: IRtcTransport[] }>(
        "GET",
        "/_matrix/client/unstable/org.matrix.msc4143/rtc/transports",
      )
    ).rtc_transports;
}

async function discover(userId: string) {
  const fromServer = await listed().catch(answered);
  if (fromServer) return fromServer;
  const wellKnown = await fetchJson<{ "org.matrix.msc4143.rtc_foci"?: IRtcTransport[] }>(
    `https://${serverOf(userId)}/.well-known/matrix/client`,
  ).catch(answered);
  return wellKnown?.["org.matrix.msc4143.rtc_foci"] ?? [];
}

export const rtcTransports = () => once(transports, discover);

export async function checkLivekit() {
  const found = await rtcTransports().then(
    (known) => known.some((transport) => transport.type === "livekit" || transport.type === "m.livekit"),
    () => undefined,
  );
  if (found !== undefined) setLivekit(found);
  return !!found;
}
