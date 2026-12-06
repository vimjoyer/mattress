import {
  ClientWidgetApi,
  MatrixCapabilities,
  OpenIDRequestState,
  UpdateDelayedEventAction,
  Widget,
  WidgetDriver,
  type IOpenIDUpdate,
  type IRoomEvent,
  type SimpleObservable,
} from "matrix-widget-api";
import { MatrixError } from "./matrix/api";
import { call as rpc, callApi } from "./matrix/client";
import { session } from "./matrix/session";
import { rtcTransports } from "./widget";

const timeline = "org.matrix.msc2762.timeline:";
const eventCapability = /^org\.matrix\.(msc2762\.(send|receive)\.|msc3819\.(send|receive)\.to_device:)/;

class Driver extends WidgetDriver {
  private state?: Promise<IRoomEvent[]>;

  constructor(private readonly roomId: string) {
    super();
  }

  async validateCapabilities(requested: Set<string>) {
    const versions = await callApi<{ unstable_features?: Record<string, boolean> }>(
      "GET",
      "/_matrix/client/versions",
    ).catch(() => ({}) as { unstable_features?: Record<string, boolean> });
    const extra: string[] = [
      MatrixCapabilities.AlwaysOnScreen,
      MatrixCapabilities.MSC4515RtcTransports,
      ...(versions.unstable_features?.["org.matrix.msc4140"]
        ? [MatrixCapabilities.MSC4157SendDelayedEvent, MatrixCapabilities.MSC4157UpdateDelayedEvent]
        : []),
    ];
    return new Set(
      [...requested].filter(
        (capability) =>
          capability === timeline + this.roomId || eventCapability.test(capability) || extra.includes(capability),
      ),
    );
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
    await rpc("sendToDevice", type, encrypted, messages);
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
