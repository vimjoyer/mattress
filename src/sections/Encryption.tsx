import { createSignal, Match, Show, Switch } from "solid-js";
import { ArchiveRestore, Check, Download, KeyRound, LoaderCircle, LockOpen, MonitorSmartphone, RotateCcw, ShieldAlert, ShieldCheck, Upload } from "lucide-solid";
import { ask, askPassword, errorText, Group, Row, Selectable } from "../controls";
import { call, state, verify } from "../matrix/client";

const download = (name: string, text: string) => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

export const askRecoveryKey = () =>
  ask({
    title: "Enter your recovery key",
    message: "A security passphrase works too.",
    input: "text",
    placeholder: "EsTc 1234 ...",
    confirm: "Unlock",
    icon: LockOpen,
  });

export function Encryption() {
  const [busy, setBusy] = createSignal<string>();
  const [error, setError] = createSignal<string>();
  const [note, setNote] = createSignal<string>();
  const [recoveryKey, setRecoveryKey] = createSignal<string>();
  let importer!: HTMLInputElement;

  const attempt = async (label: string, task: () => Promise<void>) => {
    setBusy(label);
    setError(undefined);
    setNote(undefined);
    try {
      await task();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(undefined);
    }
  };

  const recover = async () => {
    const secret = await askRecoveryKey();
    if (secret) await attempt("Restoring your keys", () => call("recover", secret));
  };

  const setupRecovery = async (reset: boolean) => {
    if (reset) {
      const confirmed = await ask({
        title: "Reset your identity?",
        message: "Your other sessions and contacts will need to verify you again. Do this only if you lost all of them.",
        confirm: "Reset",
        icon: RotateCcw,
        danger: true,
      });
      if (confirmed === undefined) return;
    }
    const password = await askPassword(reset ? "Confirm identity reset" : "Set up recovery");
    if (password === undefined) return;
    await attempt("Creating your recovery key", async () => {
      setRecoveryKey(await call("setupRecovery", password, reset));
    });
  };

  const exportKeys = async () => {
    const passphrase = await ask({
      title: "Export room keys",
      message: "Choose a passphrase to protect the file.",
      input: "password",
      placeholder: "Passphrase",
      confirm: "Export",
      icon: Download,
    });
    if (!passphrase) return;
    await attempt("Exporting keys", async () => download("mattress-keys.txt", await call("exportKeys", passphrase)));
  };

  const importKeys = async () => {
    const file = importer.files?.[0];
    importer.value = "";
    if (!file) return;
    const passphrase = await ask({
      title: "Import room keys",
      message: `Enter the passphrase for ${file.name}.`,
      input: "password",
      placeholder: "Passphrase",
      confirm: "Import",
      icon: Upload,
    });
    if (!passphrase) return;
    await attempt("Importing keys", async () => {
      const count = await call("importKeys", await file.text(), passphrase);
      setNote(`Imported ${count} ${count === 1 ? "key" : "keys"}`);
    });
  };

  const crypto = () => state.crypto;

  return (
    <>
      <div class="status-card" data-setting="verify" classList={{ good: crypto().verified, warn: crypto().ready && !crypto().verified }}>
        <Switch>
          <Match when={!crypto().ready}>
            <LoaderCircle size={28} class="spin" />
            <div class="status-text">
              <strong>Starting encryption</strong>
            </div>
          </Match>
          <Match when={crypto().verified}>
            <ShieldCheck size={28} />
            <div class="status-text">
              <strong>This session is verified</strong>
              <span>Your other sessions and contacts trust it.</span>
            </div>
          </Match>
          <Match when={crypto().identity}>
            <ShieldAlert size={28} />
            <div class="status-text">
              <strong>Verify this session</strong>
              <span>Confirm it is you to read your encrypted history.</span>
            </div>
            <div class="status-actions">
              <button class="button primary" onClick={() => verify("start")}>
                <MonitorSmartphone size={16} />
                Use another session
              </button>
              <Show when={crypto().recovery}>
                <button class="button" onClick={recover}>
                  <KeyRound size={16} />
                  Use recovery key
                </button>
              </Show>
            </div>
          </Match>
          <Match when={true}>
            <ShieldAlert size={28} />
            <div class="status-text">
              <strong>Set up recovery</strong>
              <span>Keep your encrypted messages if you lose this device.</span>
            </div>
            <div class="status-actions">
              <button class="button primary" onClick={() => setupRecovery(false)}>
                <KeyRound size={16} />
                Set up recovery
              </button>
            </div>
          </Match>
        </Switch>
      </div>

      <Show when={busy()}>
        <p class="progress">
          <LoaderCircle size={16} class="spin" />
          {busy()}
        </p>
      </Show>
      <Show when={error()}>
        <p class="field-error">{error()}</p>
      </Show>
      <Show when={note()}>
        <p class="saved-text">{note()}</p>
      </Show>

      <Show when={recoveryKey()}>
        {(key) => (
          <div class="recovery-key">
            <strong>Save your recovery key</strong>
            <span class="row-hint">Store it somewhere safe, like a password manager. You need it to unlock your messages on new devices.</span>
            <div class="recovery-key-value">
              <Selectable text={key()} mono label="Copy recovery key" />
              <button class="icon-button" onClick={() => download("mattress-recovery-key.txt", key())} aria-label="Download" title="Download">
                <Download size={16} />
              </button>
            </div>
            <button class="button primary" onClick={() => setRecoveryKey(undefined)}>
              <Check size={16} />
              I saved it
            </button>
          </div>
        )}
      </Show>

      <Group title="Key backup" anchor="backup">
        <Row
          label={crypto().backup ? "Backup is on" : "Backup is off"}
          hint={
            crypto().backup
              ? `${crypto().keys.backedUp} of ${crypto().keys.total} keys backed up`
              : "Keys on this device are not backed up"
          }
        >
          <Show when={!crypto().backup && crypto().recovery}>
            <button class="button" onClick={recover} disabled={!!busy()}>
              <ArchiveRestore size={16} />
              Restore
            </button>
          </Show>
        </Row>
        <Show when={!crypto().ready || crypto().verified || crypto().identity}>
          <Row label="Recovery key" hint={crypto().recovery ? "Set up" : "Not set up"}>
            <button class="button" onClick={() => setupRecovery(false)} disabled={!!busy() || !crypto().ready}>
              {crypto().recovery ? "Change" : "Set up"}
            </button>
          </Row>
        </Show>
      </Group>

      <Group title="Room keys" anchor="roomkeys" hint="Move keys between apps with an encrypted file.">
        <div class="form-actions">
          <button class="button" onClick={exportKeys} disabled={!!busy() || !crypto().ready}>
            <Download size={16} />
            Export
          </button>
          <button class="button" onClick={() => importer.click()} disabled={!!busy() || !crypto().ready}>
            <Upload size={16} />
            Import
          </button>
          <input ref={importer} type="file" accept=".txt,text/plain" hidden onChange={importKeys} />
        </div>
      </Group>

      <Group title="Identity" anchor="identity">
        <Show when={crypto().sessionKey}>
          {(key) => (
            <div class="field">
              <span class="field-label">Session key</span>
              <Selectable text={key().match(/.{1,4}/g)!.join(" ")} mono label="Copy session key" />
            </div>
          )}
        </Show>
        <div class="form-actions">
          <button class="button danger" onClick={() => setupRecovery(true)} disabled={!!busy() || !crypto().ready}>
            <RotateCcw size={16} />
            Reset identity
          </button>
        </div>
      </Group>
    </>
  );
}
