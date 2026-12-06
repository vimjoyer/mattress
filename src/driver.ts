import {
  ClientWidgetApi,
  EventDirection,
  MatrixCapabilities,
  OpenIDRequestState,
  UpdateDelayedEventAction,
  Widget,
  WidgetDriver,
  WidgetEventCapability,
  type IOpenIDUpdate,
  type IRoomEvent,
  type IRtcLivekitDelegateDelayedLeaveFromWidgetRequestData,
  type IRtcLivekitGetTokenFromWidgetRequestData,
  type IRtcLivekitGetTokenFromWidgetResponseData,
  type SimpleObservable,
} from "matrix-widget-api";
import { MatrixError } from "./matrix/api";
import { call as rpc, callApi } from "./matrix/client";
import { mediaUrl } from "./matrix/media";
import { callMemberType } from "./matrix/rtc";
import { session } from "./matrix/session";
import { rtcTransports, serverFeatures } from "./callState";

const receivedState = [
  "m.room.create",
  "m.room.name",
  "m.room.member",
  "m.room.encryption",
  "org.matrix.msc3401.call",
  "org.matrix.msc4143.rtc.slot",
  "io.element.functional_members",
  callMemberType,
];
const sentEvents = ["org.matrix.msc4075.call.notify", "org.matrix.msc4075.rtc.notification"];
const sharedEvents = [
  "io.element.call.encryption_keys",
  "io.element.call.reaction",
  "org.matrix.rageshake_request",
  "org.matrix.msc4310.rtc.decline",
  "org.matrix.msc4143.rtc.member",
  "m.rtc.decline",
  "m.rtc.member",
  "m.reaction",
  "m.room.redaction",
];
const toDevice = ["io.element.call.encryption_keys", "m.rtc.encryption_key"];

function allowed(roomId: string, userId: string, deviceId: string, delayed: boolean) {
  const { Send, Receive } = EventDirection;
  const keys = [userId, `_${userId}_${deviceId}`, `_${userId}_${deviceId}_m.call`, `${userId}_${deviceId}`, `${userId}_${deviceId}_m.call`];
  return new Set<string>([
    MatrixCapabilities.AlwaysOnScreen,
    MatrixCapabilities.MSC4039DownloadFile,
    MatrixCapabilities.MSC4515RtcTransports,
    MatrixCapabilities.MSC4533RtcLivekitGetToken,
    MatrixCapabilities.MSC4533RtcLivekitDelegateDelayedLeave,
    ...(delayed ? [MatrixCapabilities.MSC4157SendDelayedEvent, MatrixCapabilities.MSC4157UpdateDelayedEvent] : []),
    `org.matrix.msc2762.timeline:${roomId}`,
    ...receivedState.map((type) => WidgetEventCapability.forStateEvent(Receive, type).raw),
    ...keys.map((key) => WidgetEventCapability.forStateEvent(Send, callMemberType, key).raw),
    ...[...sentEvents, ...sharedEvents].map((type) => WidgetEventCapability.forRoomEvent(Send, type).raw),
    ...sharedEvents.map((type) => WidgetEventCapability.forRoomEvent(Receive, type).raw),
    ...toDevice.flatMap((type) => [Send, Receive].map((way) => WidgetEventCapability.forToDeviceEvent(way, type).raw)),
  ]);
}

const livekitPath = async (endpoint: string) =>
  `${(await serverFeatures())["org.matrix.msc4195.stable"] ? "/_matrix/client/v1" : "/_matrix/client/unstable/io.element.msc4195"}/rtc/livekit/${endpoint}`;

class Driver extends WidgetDriver {
  private state?: Promise<IRoomEvent[]>;

  constructor(private readonly roomId: string) {
    super();
  }

  async validateCapabilities(requested: Set<string>) {
    const { userId, deviceId } = session()!;
    const features = await serverFeatures().catch((): Record<string, boolean> => ({}));
    const granted = allowed(this.roomId, userId, deviceId, !!features["org.matrix.msc4140"]);
    return new Set([...requested].filter((capability) => granted.has(capability)));
  }

  async sendEvent(type: string, content: unknown, stateKey?: string | null, roomId?: string | null) {
    const target = roomId ?? this.roomId;
    const { event_id } = await rpc("widgetSend", target, type, content as Record<string, unknown>, stateKey ?? undefined);
    return { roomId: target, eventId: event_id! };
  }

  async sendDelayedEvent(delay: number, type: string, content: unknown, stateKey?: string | null, roomId?: string | null) {
    const target = roomId ?? this.roomId;
    const { delay_id } = await rpc(
      "widgetSend",
      target,
      type,
      content as Record<string, unknown>,
      stateKey ?? undefined,
      delay,
    );
    return { roomId: target, delayId: delay_id! };
  }

  private async updateDelayed(delayId: string, action: UpdateDelayedEventAction) {
    await callApi("POST", `/_matrix/client/unstable/org.matrix.msc4140/delayed_events/${encodeURIComponent(delayId)}`, {
      action,
    });
  }

  cancelScheduledDelayedEvent = (delayId: string) => this.updateDelayed(delayId, UpdateDelayedEventAction.Cancel);
  restartScheduledDelayedEvent = (delayId: string) => this.updateDelayed(delayId, UpdateDelayedEventAction.Restart);
  sendScheduledDelayedEvent = (delayId: string) => this.updateDelayed(delayId, UpdateDelayedEventAction.Send);

  async sendToDevice(type: string, encrypted: boolean, messages: Record<string, Record<string, object>>) {
    await rpc("sendToDevice", this.roomId, type, encrypted, messages);
  }

  async readRoomState(roomId: string, type: string, stateKey: string | undefined) {
    if (roomId !== this.roomId) return [];
    this.state ??= callApi<IRoomEvent[]>("GET", `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state`).then(
      (events) => events.map((event) => ({ ...event, room_id: roomId })),
    );
    return (await this.state).filter(
      (event) => event.type === type && (stateKey === undefined || event.state_key === stateKey),
    );
  }

  async readRoomTimeline() {
    return [];
  }

  askOpenID(observer: SimpleObservable<IOpenIDUpdate>) {
    callApi<IOpenIDUpdate["token"]>(
      "POST",
      `/_matrix/client/v3/user/${encodeURIComponent(session()!.userId)}/openid/request_token`,
      {},
    ).then(
      (token) => observer.update({ state: OpenIDRequestState.Allowed, token }),
      () => observer.update({ state: OpenIDRequestState.Blocked }),
    );
  }

  async getRtcTransports() {
    return { rtc_transports: await rtcTransports() };
  }

  async getRtcLivekitToken(data: IRtcLivekitGetTokenFromWidgetRequestData) {
    return callApi<IRtcLivekitGetTokenFromWidgetResponseData>("POST", await livekitPath("get_token"), data);
  }

  async delegateRtcLivekitDelayedLeave(data: IRtcLivekitDelegateDelayedLeaveFromWidgetRequestData) {
    await callApi("POST", await livekitPath("delegate_delayed_leave"), data);
    return {};
  }

  async downloadFile(contentUri: string) {
    const url = await mediaUrl(contentUri);
    if (!url) throw new Error("Couldn't download the file");
    return { file: await (await fetch(url)).blob() };
  }

  getKnownRooms() {
    return [this.roomId];
  }

  processError(error: unknown) {
    if (!(error instanceof MatrixError)) return undefined;
    const response = { errcode: error.errcode, error: error.message };
    return { matrix_api_error: { http_status: error.status, http_headers: {}, url: "", response } };
  }
}

export function connect(frame: HTMLIFrameElement, id: string, roomId: string) {
  const widget = new Widget({ id, creatorUserId: session()!.userId, type: "m.call", url: frame.src, waitForIframeLoad: false });
  return new ClientWidgetApi(widget, frame, new Driver(roomId));
}
