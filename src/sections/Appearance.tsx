import { Group } from "../controls";
import { ThemePicker } from "../ThemePicker";
import { Entries } from "./registry";

export function Appearance() {
  return (
    <>
      <Group title="Theme" anchor="theme">
        <ThemePicker />
      </Group>
      <Entries section="appearance" />
    </>
  );
}
