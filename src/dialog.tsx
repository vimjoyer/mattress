import { onCleanup, onMount, type JSX } from "solid-js";
import { render } from "solid-js/web";
import { Trash2, X } from "lucide-solid";
import { closeOnBack } from "./nav";
import "./Dialog.css";

export function showDialog(content: (close: () => void) => JSX.Element, label: string, onClose?: () => void) {
  const host = document.createElement("div");
  const restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  document.body.append(host);
  let dispose = () => {};
  const close = () => {
    dispose();
    host.remove();
    restoreFocus?.focus();
    onClose?.();
  };
  dispose = render(() => {
    let panel!: HTMLDivElement;
    onCleanup(closeOnBack(close));
    onMount(() => (panel.querySelector<HTMLElement>("[data-autofocus]") ?? panel).focus());
    return (
      <div class="dialog-backdrop" onPointerDown={(event) => event.target === event.currentTarget && close()}>
        <div
          ref={panel}
          class="dialog"
          role="dialog"
          aria-modal="true"
          aria-label={label}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            close();
          }}
        >
          {content(close)}
        </div>
      </div>
    );
  }, host);
  return close;
}

export function DialogHeader(props: { title: string; close: () => void }) {
  return (
    <header class="dialog-header">
      <h2>{props.title}</h2>
      <button type="button" class="icon-button" aria-label="Close" onClick={props.close}>
        <X size={18} />
      </button>
    </header>
  );
}

export const confirmDelete = (options: { title: string; preview: string; confirm: string }) =>
  new Promise<boolean>((resolve) => {
    showDialog(
      (close) => {
        const finish = (value: boolean) => {
          resolve(value);
          close();
        };
        return (
          <>
            <DialogHeader title={options.title} close={() => finish(false)} />
            <div class="dialog-body">
              <p class="dialog-preview">{options.preview}</p>
            </div>
            <footer class="dialog-actions">
              <button type="button" class="button" onClick={() => finish(false)}>
                Cancel
              </button>
              <button type="button" class="button danger" data-autofocus onClick={() => finish(true)}>
                <Trash2 size={17} />
                {options.confirm}
              </button>
            </footer>
          </>
        );
      },
      options.title,
      () => resolve(false),
    );
  });
