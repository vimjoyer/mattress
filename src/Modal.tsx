import { onCleanup, onMount, Show, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { ArrowLeft, X } from "lucide-solid";
import { closeOnBack } from "./nav";
import "./Modal.css";

export function Modal(props: {
  title: JSX.Element;
  onClose: () => void;
  onBack?: () => void;
  class?: string;
  actions?: JSX.Element;
  children: JSX.Element;
}) {
  let panel!: HTMLDivElement;
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;

  onMount(() => panel.focus({ preventScroll: true }));
  onCleanup(() => previous?.focus({ preventScroll: true }));
  onCleanup(closeOnBack(() => props.onClose()));

  return (
    <Portal>
      <div
        class="modal-backdrop"
        onPointerDown={(event) => event.target === event.currentTarget && props.onClose()}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== "Escape" || event.defaultPrevented) return;
          event.preventDefault();
          (props.onBack ?? props.onClose)();
        }}
      >
        <div ref={panel} class={`modal ${props.class ?? ""}`} role="dialog" aria-modal="true" tabIndex={-1}>
          <header class="modal-header" classList={{ "has-back": !!props.onBack }}>
            <Show when={props.onBack}>
              {(back) => (
                <button class="icon-button" onClick={() => back()()} aria-label="Back" title="Back">
                  <ArrowLeft size={20} />
                </button>
              )}
            </Show>
            <h2>{props.title}</h2>
            {props.actions}
            <button class="icon-button" onClick={props.onClose} aria-label="Close" title="Close">
              <X size={20} />
            </button>
          </header>
          {props.children}
        </div>
      </div>
    </Portal>
  );
}
