import type { JSX } from "solid-js";

export type MenuItem = {
  label: string;
  icon?: (props: { size: number }) => JSX.Element;
  action: () => void;
  danger?: boolean;
};

export function openMenu(_options: { x: number; y: number; items: MenuItem[] }) {}
