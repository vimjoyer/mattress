import { For } from "solid-js";
import { Check } from "lucide-solid";
import { setTheme, theme, themes } from "./themes";
import "./ThemePicker.css";

export function ThemePicker() {
  return (
    <div class="theme-picker" role="radiogroup" aria-label="Theme">
      <For each={themes}>
        {(option) => (
          <button
            class="theme-option"
            classList={{ active: theme().id === option.id }}
            role="radio"
            aria-checked={theme().id === option.id}
            onClick={() => setTheme(option.id)}
          >
            <span
              class="theme-preview"
              style={{
                "--p-rail": option.palette["bg-deep"],
                "--p-panel": option.palette.panel,
                "--p-bg": option.palette.bg,
                "--p-surface": option.palette.surface,
                "--p-text": option.palette["text-soft"],
                "--p-accent": option.palette.accent,
                "--p-a": option.palette.orange,
                "--p-b": option.palette.aqua,
                "--p-c": option.palette.purple,
              }}
              aria-hidden="true"
            >
              <span class="theme-rail">
                <i />
                <i />
              </span>
              <span class="theme-panel">
                <i />
                <i />
                <i />
              </span>
              <span class="theme-chat">
                <span>
                  <i />
                  <b />
                </span>
                <span>
                  <i />
                  <b />
                </span>
                <span class="theme-input" />
              </span>
            </span>
            <span class="theme-name">
              {option.name}
              <Check size={16} class="theme-check" />
            </span>
          </button>
        )}
      </For>
    </div>
  );
}
