import type { PushKind, PushRule, Ruleset } from "./actions";
import type { Room } from "./types";

export type PushContext = { roomId: string; userId: string; name?: string; members: number; power?: Room["power"] };

export type PushEvent = { type: string; sender?: string; content?: Record<string, any>; state_key?: string };

type Condition = { kind: string; key?: string; pattern?: string; value?: unknown; is?: string };

const kinds: PushKind[] = ["override", "content", "room", "sender", "underride"];

const legacy = [".m.rule.contains_display_name", ".m.rule.contains_user_name", ".m.rule.roomnotif"];

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const glob = (pattern: string) => escape(pattern).replace(/\\\*/g, ".*").replace(/\\\?/g, ".");

const inWords = (pattern: string, text: string) =>
  new RegExp(`(?<![A-Za-z0-9_])(?:${pattern})(?![A-Za-z0-9_])`, "is").test(text);

const property = (event: Record<string, unknown>, key: string) =>
  key
    .split(/(?<!\\)\./)
    .reduce<unknown>(
      (value, part) => (value && typeof value === "object" ? (value as Record<string, unknown>)[part.replace(/\\(.)/g, "$1")] : undefined),
      event,
    );

const compare: Record<string, (a: number, b: number) => boolean> = {
  "==": (a, b) => a === b,
  "<": (a, b) => a < b,
  ">": (a, b) => a > b,
  "<=": (a, b) => a <= b,
  ">=": (a, b) => a >= b,
};

function matches(condition: Condition, event: Record<string, unknown>, context: PushContext) {
  const value = condition.key ? property(event, condition.key) : undefined;
  const body = property(event, "content.body");
  switch (condition.kind) {
    case "event_match":
      if (typeof value !== "string" || condition.pattern === undefined) return false;
      return condition.key === "content.body"
        ? inWords(glob(condition.pattern), value)
        : new RegExp(`^(?:${glob(condition.pattern)})$`, "is").test(value);
    case "event_property_is":
      return value === condition.value;
    case "event_property_contains":
      return Array.isArray(value) && value.includes(condition.value);
    case "contains_display_name":
      return !!context.name && typeof body === "string" && inWords(escape(context.name), body);
    case "room_member_count": {
      const [, operator = "==", count] = /^(==|<=|>=|<|>)?(\d+)$/.exec(condition.is ?? "") ?? [];
      return count !== undefined && compare[operator]!(context.members, Number(count));
    }
    case "sender_notification_permission": {
      const power = context.power;
      if (!power || !condition.key || typeof event.sender !== "string") return false;
      return (power.users[event.sender] ?? power.usersDefault) >= (power.notifications?.[condition.key] ?? 50);
    }
    default:
      return false;
  }
}

const conditionsOf = (kind: PushKind, rule: PushRule): Condition[] => {
  if (kind === "content") return [{ kind: "event_match", key: "content.body", pattern: rule.pattern }];
  if (kind === "room") return [{ kind: "event_property_is", key: "room_id", value: rule.rule_id }];
  if (kind === "sender") return [{ kind: "event_property_is", key: "sender", value: rule.rule_id }];
  return (rule.conditions ?? []) as Condition[];
};

const tweak = (actions: unknown[], name: string) =>
  actions.find((action) => (action as { set_tweak?: string })?.set_tweak === name) as { value?: unknown } | undefined;

export const highlights = (actions: unknown[]) => {
  const highlight = tweak(actions, "highlight");
  return !!highlight && highlight.value !== false;
};

export function pushActions(rules: Partial<Ruleset> | undefined, event: PushEvent, context: PushContext) {
  const target = { ...event, room_id: context.roomId };
  const intentional = !!event.content && "m.mentions" in event.content;
  const rule = kinds
    .flatMap((kind) => (rules?.[kind] ?? []).map((rule) => ({ kind, rule })))
    .find(
      ({ kind, rule }) =>
        rule.enabled &&
        !(intentional && legacy.includes(rule.rule_id)) &&
        conditionsOf(kind, rule).every((condition) => matches(condition, target, context)),
    )?.rule;
  const notify = event.sender !== context.userId && !!rule?.actions.includes("notify");
  return {
    notify,
    highlight: notify && highlights(rule!.actions),
    sound: notify && !!tweak(rule!.actions, "sound"),
  };
}
