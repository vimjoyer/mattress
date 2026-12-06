import { callMembers, callMemberType } from "./rtc.ts";
import type { RawEvent } from "./types.ts";

const hour = 60 * 60 * 1000;
const now = 10 * hour;

const session = (sender: string, content: Record<string, unknown>, ts = now - hour): RawEvent => ({
  type: callMemberType,
  sender,
  state_key: `_${sender}_DEVICE_m.call`,
  origin_server_ts: ts,
  content: { application: "m.call", call_id: "", scope: "m.room", device_id: "DEVICE", ...content },
});

const legacy = (sender: string, memberships: Record<string, unknown>[]): RawEvent => ({
  type: callMemberType,
  sender,
  state_key: sender,
  origin_server_ts: now - hour,
  content: { memberships },
});

const cases: { name: string; events: RawEvent[]; users: string[]; expires?: number; left?: string[] }[] = [
  { name: "session member within the default expiry", events: [session("@a:x", {})], users: ["@a:x"], expires: now + 3 * hour },
  { name: "session member past its expiry", events: [session("@a:x", { expires: hour / 2 })], users: [] },
  {
    name: "created_ts wins over the event time",
    events: [session("@a:x", { created_ts: now - 5 * hour })],
    users: [],
  },
  { name: "left member", events: [{ ...session("@a:x", {}), content: {} }], users: [] },
  { name: "other call ids are other calls", events: [session("@a:x", { call_id: "breakout" })], users: [] },
  {
    name: "legacy memberships with expires_ts",
    events: [legacy("@b:x", [{ application: "m.call", call_id: "", device_id: "D", expires_ts: now + hour }])],
    users: ["@b:x"],
    expires: now + hour,
  },
  {
    name: "legacy memberships with a relative expiry",
    events: [legacy("@b:x", [{ application: "m.call", call_id: "", device_id: "D", expires: hour / 2 }])],
    users: [],
  },
  {
    name: "rewritten legacy memberships expire from created_ts",
    events: [
      legacy("@b:x", [{ application: "m.call", call_id: "", device_id: "D", created_ts: now - 2 * hour, expires: 3 * hour }]),
    ],
    users: ["@b:x"],
    expires: now + hour,
  },
  { name: "members who left the room", events: [session("@a:x", {}), session("@b:x", {})], users: ["@b:x"], left: ["@a:x"] },
  {
    name: "one entry per user, oldest first",
    events: [
      session("@a:x", {}, now - 30 * 60 * 1000),
      session("@b:x", {}, now - 2 * hour),
      { ...session("@a:x", {}, now - 10 * 60 * 1000), state_key: "_@a:x_OTHER_m.call" },
    ],
    users: ["@b:x", "@a:x"],
    expires: now + 2 * hour,
  },
];

let failed = 0;
for (const test of cases) {
  const result = callMembers(test.events, now, (userId) => !!test.left?.includes(userId));
  const ok =
    JSON.stringify(result.users) === JSON.stringify(test.users) &&
    (test.expires === undefined || result.expires === test.expires);
  console.log(`${ok ? "ok  " : "FAIL"} ${test.name}${ok ? "" : `\n    got ${JSON.stringify(result)}`}`);
  if (!ok) failed++;
}
if (failed) throw new Error(`${failed} call member tests failed`);
