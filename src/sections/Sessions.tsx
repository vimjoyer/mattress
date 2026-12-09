import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import { LogOut, Monitor, ShieldAlert, ShieldCheck } from "lucide-solid";
import { askPassword, cached, errorText, Field, Group } from "../controls";
import { call, state, verify, verifyDevice } from "../matrix/client";
import { session } from "../matrix/session";
import type { Device } from "../matrix/types";

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

function lastSeen(ts?: number) {
  if (!ts) return undefined;
  const minutes = Math.round((ts - Date.now()) / 60000);
  if (minutes > -2) return "Active now";
  if (minutes > -60) return relative.format(minutes, "minute");
  if (minutes > -1440) return relative.format(Math.round(minutes / 60), "hour");
  return relative.format(Math.round(minutes / 1440), "day");
}

function DeviceRow(props: {
  device: Device;
  current?: boolean;
  onVerify?: () => void;
  onSignOut?: () => void;
  onRenamed: () => void;
}) {
  const details = () =>
    [props.device.id, props.current ? undefined : lastSeen(props.device.lastSeen), props.device.ip]
      .filter(Boolean)
      .join(", ");
  return (
    <div class="device" classList={{ current: props.current }}>
      <span class="device-icon">
        <Monitor size={20} />
      </span>
      <div class="device-main">
        <Field
          label={
            <span class="trust" classList={{ verified: props.device.verified }}>
              <Show when={props.device.verified} fallback={<ShieldAlert size={14} />}>
                <ShieldCheck size={14} />
              </Show>
              {props.device.verified ? "Verified" : "Not verified"}
            </span>
          }
          value={props.device.name ?? ""}
          placeholder={props.device.id}
          onSave={(name) => call("renameDevice", props.device.id, name).then(props.onRenamed)}
        />
        <span class="device-details selectable">{details()}</span>
      </div>
      <Show when={!props.device.verified && state.crypto.identity && props.onVerify}>
        <button class="button" onClick={() => props.onVerify?.()}>
          <ShieldCheck size={16} />
          Verify
        </button>
      </Show>
      <Show when={props.onSignOut}>
        <button class="icon-button" onClick={() => props.onSignOut?.()} aria-label="Sign out" title="Sign out">
          <LogOut size={16} />
        </button>
      </Show>
    </div>
  );
}

function SessionsSkeleton() {
  return (
    <Group>
      <For each={[0, 1, 2]}>
        {() => (
          <div class="device">
            <span class="skeleton-avatar" />
            <div class="device-main">
              <span class="skeleton-line" style={{ width: "40%" }} />
              <span class="skeleton-line" style={{ width: "65%" }} />
            </div>
          </div>
        )}
      </For>
    </Group>
  );
}

export function Sessions() {
  const [devices, { refetch, mutate }] = cached("devices", () => call("devices"));
  const [error, setError] = createSignal<string>();
  const current = createMemo(() => devices()?.find((device) => device.id === session()?.deviceId));
  const others = createMemo(() =>
    (devices() ?? [])
      .filter((device) => device.id !== session()?.deviceId)
      .sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0)),
  );

  createEffect(
    on(
      () => state.verification?.phase === "done",
      (done) => done && void refetch(),
    ),
  );
  createEffect(on(() => state.crypto.verified, () => void refetch(), { defer: true }));

  const signOut = async (ids: string[]) => {
    const title = ids.length === 1 ? "Sign out this session" : `Sign out ${ids.length} sessions`;
    const password = await askPassword(title, "Sign out", LogOut);
    if (password === undefined) return;
    setError(undefined);
    const previous = devices();
    mutate((list) => list?.filter((device) => !ids.includes(device.id)));
    await call("signOutDevices", ids, password).catch((failure) => {
      mutate(previous);
      setError(errorText(failure));
    });
    void refetch();
  };

  return (
    <Show when={devices()} fallback={<SessionsSkeleton />}>
      <Show when={current()}>
        {(device) => (
          <Group title="This session" anchor="session">
            <DeviceRow device={device()} current onVerify={() => verify("start")} onRenamed={refetch} />
          </Group>
        )}
      </Show>
      <Group title="Other sessions" anchor="sessions">
        <For each={others()} fallback={<p class="hint">No other sessions.</p>}>
          {(device) => (
            <DeviceRow
              device={device}
              onVerify={() => verifyDevice(device.id)}
              onSignOut={() => signOut([device.id])}
              onRenamed={refetch}
            />
          )}
        </For>
        <Show when={others().length > 1}>
          <div class="form-actions">
            <button class="button danger" onClick={() => signOut(others().map((device) => device.id))}>
              <LogOut size={16} />
              Sign out all other sessions
            </button>
          </div>
        </Show>
        <Show when={error()}>
          <span class="field-error">{error()}</span>
        </Show>
      </Group>
    </Show>
  );
}
