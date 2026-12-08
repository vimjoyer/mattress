import { createSignal, For, Show } from "solid-js";
import { Camera, KeyRound, Mail, Phone, Plus, Trash2, UserX } from "lucide-solid";
import { Avatar } from "../Avatar";
import { ask, askPassword, cached, errorText, Field, Group, Selectable, useSaving } from "../controls";
import {
  capabilities,
  changePassword,
  confirmThreePid,
  deactivateAccount,
  removeThreePid,
  requestEmail,
  requestPhone,
  threePids,
  type PendingThreePid,
  type ThreePid,
} from "../matrix/actions";
import { call, state } from "../matrix/client";
import { session } from "../matrix/session";

function Profile() {
  const userId = () => session()?.userId ?? "";
  const saving = useSaving();
  let picker!: HTMLInputElement;
  const pick = () => {
    const file = picker.files?.[0];
    picker.value = "";
    if (file) void saving.run(() => call("setAvatar", file));
  };
  return (
    <div class="account-card" data-setting="profile">
      <button class="avatar-picker" onClick={() => picker.click()} aria-label="Change avatar" title="Change avatar">
        <Avatar id={userId()} name={state.profile.name ?? userId()} mxc={state.profile.avatar} size={88} />
        <span class="avatar-picker-overlay" classList={{ busy: saving.status() === "saving" }}>
          <Camera size={22} />
        </span>
      </button>
      <input ref={picker} type="file" accept="image/*" hidden onChange={pick} />
      <div class="profile-fields">
        <Field
          label="Display name"
          value={state.profile.name ?? ""}
          placeholder={userId()}
          onSave={(name) => call("setDisplayName", name)}
        />
        <div class="field">
          <span class="field-label">User ID</span>
          <Selectable text={userId()} label="Copy user ID" />
        </div>
        <Show when={saving.error()}>
          <span class="field-error">{saving.error()}</span>
        </Show>
      </div>
    </div>
  );
}

function ThreePidAdder(props: { medium: ThreePid["medium"]; onAdded: () => void }) {
  const [pending, setPending] = createSignal<PendingThreePid>();
  const [error, setError] = createSignal<string>();
  const [busy, setBusy] = createSignal(false);
  let address!: HTMLInputElement;
  let code: HTMLInputElement | undefined;
  const email = props.medium === "email";

  const attempt = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await task();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  const start = () =>
    attempt(async () => {
      const value = address.value.trim();
      if (value) setPending(await (email ? requestEmail(value) : requestPhone(value)));
    });

  const finish = () =>
    attempt(async () => {
      const current = pending();
      const password = await askPassword(email ? "Confirm email" : "Confirm phone number");
      if (!current || password === undefined) return;
      await confirmThreePid(current, password, code?.value.trim());
      setPending(undefined);
      address.value = "";
      props.onAdded();
    });

  return (
    <form
      class="inline-form"
      onSubmit={(event) => {
        event.preventDefault();
        void (pending() ? finish() : start());
      }}
    >
      <input
        ref={address}
        class="input"
        type={email ? "email" : "tel"}
        placeholder={email ? "Email address" : "Phone number with country code"}
        disabled={!!pending()}
      />
      <Show when={pending() && !email}>
        <input ref={code} class="input short" placeholder="Code" inputmode="numeric" />
      </Show>
      <button class="button" disabled={busy()}>
        <Show when={!pending()}>
          <Plus size={16} />
        </Show>
        {pending() ? (email ? "I clicked the link" : "Verify") : email ? "Add email" : "Add phone"}
      </button>
      <Show when={pending() && email}>
        <span class="row-hint">We sent a link to the address. Open it, then confirm here.</span>
      </Show>
      <Show when={error()}>
        <span class="field-error">{error()}</span>
      </Show>
    </form>
  );
}

function ThreePids() {
  const [pids, { refetch }] = cached("threepids", () => threePids().catch(() => [] as ThreePid[]));
  const [features] = cached("capabilities", () => capabilities().catch((): Record<string, any> => ({})));
  const editable = () => features() !== undefined && features()!["m.3pid_changes"]?.enabled !== false;
  const remove = async (pid: ThreePid) => {
    const confirmed = await ask({ title: `Remove ${pid.address}?`, confirm: "Remove", icon: Trash2, danger: true });
    if (confirmed === undefined) return;
    await removeThreePid(pid).catch(() => {});
    void refetch();
  };
  return (
    <Show when={editable() || pids()?.length}>
      <Group title="Email and phone" anchor="threepids" hint="Used to sign in and to let people find you.">
        <For each={pids()}>
          {(pid) => (
            <div class="list-row">
              {pid.medium === "email" ? <Mail size={18} /> : <Phone size={18} />}
              <span class="list-main selectable">{pid.medium === "msisdn" ? `+${pid.address}` : pid.address}</span>
              <Show when={editable()}>
                <button class="icon-button" onClick={() => remove(pid)} aria-label="Remove" title="Remove">
                  <Trash2 size={16} />
                </button>
              </Show>
            </div>
          )}
        </For>
        <Show when={editable()}>
          <ThreePidAdder medium="email" onAdded={refetch} />
          <ThreePidAdder medium="msisdn" onAdded={refetch} />
        </Show>
      </Group>
    </Show>
  );
}

function Password() {
  const saving = useSaving();
  let form!: HTMLFormElement;
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const data = new FormData(form);
    const [current, next, repeat] = ["current", "next", "repeat"].map((key) => String(data.get(key) ?? ""));
    if (!current || !next) return;
    if (next !== repeat) return void saving.run(() => Promise.reject(new Error("The new passwords do not match")));
    void saving.run(() => changePassword(current!, next!)).then((done) => done && form.reset());
  };
  return (
    <Group title="Password" anchor="password">
      <form ref={form} class="password-form" onSubmit={submit}>
        <input class="input" name="current" type="password" placeholder="Current password" autocomplete="current-password" />
        <input class="input" name="next" type="password" placeholder="New password" autocomplete="new-password" />
        <input class="input" name="repeat" type="password" placeholder="Repeat new password" autocomplete="new-password" />
        <div class="form-actions">
          <button class="button primary" disabled={saving.status() === "saving"}>
            <KeyRound size={16} />
            Change password
          </button>
          <Show when={saving.status() === "saved"}>
            <span class="saved-text">Password changed</span>
          </Show>
          <Show when={saving.error()}>
            <span class="field-error">{saving.error()}</span>
          </Show>
        </div>
      </form>
    </Group>
  );
}

function Deactivate(props: { onSignOut: () => void }) {
  const [error, setError] = createSignal<string>();
  const deactivate = async () => {
    const confirmed = await ask({
      title: "Deactivate your account?",
      message: "You will lose access for good. Nobody can reuse your user ID.",
      confirm: "Deactivate",
      icon: UserX,
      danger: true,
    });
    if (confirmed === undefined) return;
    const password = await askPassword("Confirm deactivation", "Deactivate", UserX);
    if (password === undefined) return;
    try {
      await deactivateAccount(password);
      props.onSignOut();
    } catch (failure) {
      setError(errorText(failure));
    }
  };
  return (
    <Group title="Deactivate account" anchor="deactivate">
      <div class="form-actions">
        <button class="button danger" onClick={deactivate}>
          <UserX size={16} />
          Deactivate account
        </button>
        <Show when={error()}>
          <span class="field-error">{error()}</span>
        </Show>
      </div>
    </Group>
  );
}

export function Account(props: { onSignOut: () => void }) {
  return (
    <>
      <Profile />
      <ThreePids />
      <Password />
      <Deactivate onSignOut={props.onSignOut} />
    </>
  );
}
