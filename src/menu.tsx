import { createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { BottomSheet } from "./BottomSheet";
import { closeOnBack } from "./nav";
import "./menu.css";

export type MenuItem = {
  label: string;
  icon?: (props: { size: number }) => JSX.Element;
  action: () => void;
  danger?: boolean;
};

type MenuState = { x: number; y: number; items: MenuItem[] };

type SheetState = { label: string; head: () => JSX.Element; items: MenuItem[] };

const [menu, setMenu] = createSignal<MenuState | SheetState>();

export const openMenu = (next: MenuState) => setMenu(next);

export const openSheet = (next: SheetState) => setMenu(next);

export const closeMenu = () => setMenu(undefined);

function Menu(props: MenuState) {
  let element!: HTMLDivElement;
  const buttons = () => [...element.querySelectorAll("button")];

  const onKey = (event: KeyboardEvent) => {
    const list = buttons();
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") closeMenu();
    else if (event.key === "ArrowDown") list[(index + 1) % list.length]?.focus();
    else if (event.key === "ArrowUp") list[(index - 1 + list.length) % list.length]?.focus();
    else return;
    event.preventDefault();
  };

  const onPointer = (event: PointerEvent) => {
    if (!element.contains(event.target as Node)) closeMenu();
  };

  onMount(() => {
    const { offsetWidth: width, offsetHeight: height } = element;
    element.style.left = `${Math.max(8, Math.min(props.x, innerWidth - width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(props.y, innerHeight - height - 8))}px`;
    buttons()[0]?.focus({ preventScroll: true });
    addEventListener("keydown", onKey, true);
    addEventListener("pointerdown", onPointer, true);
    addEventListener("blur", closeMenu);
    addEventListener("resize", closeMenu);
  });

  onCleanup(closeOnBack(closeMenu));

  onCleanup(() => {
    removeEventListener("keydown", onKey, true);
    removeEventListener("pointerdown", onPointer, true);
    removeEventListener("blur", closeMenu);
    removeEventListener("resize", closeMenu);
  });

  return (
    <div class="menu" ref={element} role="menu" onContextMenu={(event) => event.preventDefault()}>
      <Items items={props.items} size={16} />
    </div>
  );
}

function Items(props: { items: MenuItem[]; size: number }) {
  return (
    <For each={props.items}>
      {(item) => (
        <button
          role="menuitem"
          classList={{ danger: item.danger }}
          onClick={() => {
            closeMenu();
            item.action();
          }}
        >
          <Show when={item.icon}>{(Icon) => Icon()({ size: props.size })}</Show>
          {item.label}
        </button>
      )}
    </For>
  );
}

export function MenuHost() {
  return (
    <Show when={menu()} keyed>
      {(current) =>
        "head" in current ? (
          <BottomSheet label={current.label} onClose={closeMenu}>
            {current.head()}
            <div class="menu-sheet" role="menu">
              <Items items={current.items} size={20} />
            </div>
          </BottomSheet>
        ) : (
          <Portal>
            <Menu {...current} />
          </Portal>
        )
      }
    </Show>
  );
}

export function dismissable(inside: HTMLElement[], close: () => void) {
  const onPointer = (event: PointerEvent) => {
    if (!inside.some((element) => element.contains(event.target as Node))) close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  addEventListener("pointerdown", onPointer, true);
  addEventListener("keydown", onKey, true);
  onCleanup(closeOnBack(close));
  onCleanup(() => {
    removeEventListener("pointerdown", onPointer, true);
    removeEventListener("keydown", onKey, true);
  });
}
