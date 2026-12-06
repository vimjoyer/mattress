import { newest, reduce, settled, superseded, view, type Intent, type MembershipEvent, type RoomMembership, type View } from "./membership.ts";

type World = {
  room?: RoomMembership;
  clock: number;
  server: string;
  dirty: boolean;
  leaves: boolean;
  sync?: { stamp: number; state: "sent" | "aborted" | "generated"; listing: boolean; membership?: string };
  ids: Record<string, number>;
  dropped: Set<string>;
  listed: boolean;
  cached: boolean;
  views: View[];
  done: Set<string>;
};

type Step = { name: string; after?: string[]; run: (world: World) => void };

type Case = {
  name: string;
  server: string;
  known?: boolean;
  threads: Step[][];
  flavors?: boolean[];
  expect?: (world: World) => boolean;
  final: View;
};

function dispatch(world: World, event: MembershipEvent) {
  const { room, action } = reduce(world.room, event);
  world.room = room;
  if (action === "show") Object.assign(world, { listed: true, cached: true });
  if (action === "hide") world.listed = false;
  if (action === "delete") Object.assign(world, { listed: false, cached: false });
}

function request(name: string, intent: Intent, ok: boolean, after: string[] = [], queued?: string): Step[] {
  const applied = queued ? [queued] : [];
  return [
    {
      name,
      after,
      run: (world) => {
        const id = (world.ids[name] ??= ++world.clock);
        if (superseded(world.room, id)) world.dropped.add(name);
        dispatch(world, { type: "request", id, intent });
      },
    },
    ...(ok
      ? [{ name: `${name}:applied`, after: applied, run: (world: World) => world.dropped.has(name) || change(world, intent) }]
      : []),
    {
      name: `${name}:reply`,
      run: (world) => {
        if (world.dropped.has(name)) return;
        if (world.sync?.state === "sent") world.sync.state = "aborted";
        const id = world.ids[name]!;
        dispatch(world, ok ? { type: "succeeded", id, at: ++world.clock } : { type: "failed", id });
      },
    },
  ];
}

function retried(name: string, intent: Intent, lands: boolean, retry: string[] = []): Step[] {
  return [
    { name, run: (world) => dispatch(world, { type: "request", id: (world.ids[name] = ++world.clock), intent }) },
    { name: `${name}:lost`, run: (world) => lands && change(world, intent) },
    {
      name: `${name}:retry`,
      after: retry,
      run: (world) => {
        const id = world.ids[name]!;
        if (!newest(world.room, id)) return;
        change(world, intent);
        if (world.sync?.state === "sent") world.sync.state = "aborted";
        dispatch(world, { type: "succeeded", id, at: ++world.clock });
      },
    },
  ];
}

const lookup = (name: string): Step => ({ name: `${name}:lookup`, run: (world) => (world.ids[name] = ++world.clock) });

const looking = (world: World) =>
  Object.entries(world.ids)
    .filter(([name]) => !world.done.has(name))
    .map(([, id]) => id);

function change(world: World, membership: string) {
  world.server = membership;
  world.dirty = true;
}

const external = (name: string, membership: string | undefined, after: string[] = []): Step => ({
  name,
  after,
  run: (world) => change(world, membership ?? world.server),
});

function sync(name: string, listing = false, after: string[] = []): Step[] {
  return [
    { name, run: (world) => (world.sync = { stamp: ++world.clock, state: "sent", listing }) },
    {
      name: `${name}:generated`,
      after,
      run: (world) => {
        if (world.sync?.state !== "sent") return;
        const reported = (listing || world.dirty) && (world.leaves || world.server !== "leave");
        world.sync = { ...world.sync, state: "generated", membership: reported ? world.server : undefined };
        world.dirty = false;
      },
    },
    {
      name: `${name}:delivered`,
      run: (world) => {
        const { stamp, state, membership } = world.sync!;
        world.sync = undefined;
        if (state !== "generated") return;
        if (membership) dispatch(world, { type: "synced", sync: stamp, membership });
        else if (listing) dispatch(world, { type: "gone", sync: stamp });
        if (world.room && settled(world.room, Math.min(stamp, ...looking(world)))) world.room = undefined;
      },
    },
  ];
}

const syncs = (count: number) => Array.from({ length: count }, (_, index) => sync(`sync${index}`)).flat();

function* schedules(threads: Step[][], done: string[] = []): Generator<Step[]> {
  if (threads.every((thread) => !thread.length)) return yield [];
  for (const [index, [step, ...rest]] of threads.entries()) {
    if (!step || !(step.after ?? []).every((name) => done.includes(name))) continue;
    for (const tail of schedules(threads.with(index, rest), [...done, step.name])) yield [step, ...tail];
  }
}

const current = (world: World): View => (world.room ? view(world.room) : world.cached ? view() : "gone");
const shown = (world: World) => ["join", "invite"].includes(current(world));
const latest = (world: World) => world.views.at(-1)!;
const between = (world: World, from: string, to?: string) =>
  world.done.has(from) && (to === undefined || !world.done.has(to));
const staysGone = (world: World) =>
  !world.views.includes("gone") || world.views.slice(world.views.indexOf("gone")).every((current) => current === "gone");

function run(test: Case, leaves: boolean, schedule: Step[]) {
  const world: World = {
    clock: 0,
    server: test.server,
    dirty: true,
    leaves,
    ids: {},
    dropped: new Set(),
    listed: true,
    cached: true,
    views: [],
    done: new Set(),
  };
  if (test.known !== false) dispatch(world, { type: "synced", sync: 0, membership: test.server });
  for (const step of [...schedule, ...sync("settle")]) {
    step.run(world);
    world.done.add(step.name);
    world.views.push(current(world));
    const consistent = world.listed === shown(world) && world.cached === (latest(world) !== "gone");
    if (!consistent) return `${step.name}: actions disagree with view ${latest(world)}`;
    if (test.expect && !test.expect(world)) return `${step.name}: unexpected view ${latest(world)}`;
  }
  if (latest(world) !== test.final) return `settled as ${latest(world)}, expected ${test.final}`;
  return world.room && latest(world) === "gone" ? "kept the membership of a settled room" : undefined;
}

const cases: Case[] = [
  {
    name: "accept an invite, sync shows the join then a kick before the reply: the room stays gone",
    server: "invite",
    threads: [request("join", "join", true), [external("kick", "leave", ["join:applied"])], syncs(2)],
    flavors: [true],
    expect: (world) => staysGone(world) && (!between(world, "join", "kick") || latest(world) === "join"),
    final: "gone",
  },
  {
    name: "leave a cached room, rejoin elsewhere before the first sync: the room shows",
    server: "join",
    threads: [request("leave", "leave", true), [external("rejoin", "join", ["leave:reply"])], syncs(2)],
    expect: (world) =>
      (!between(world, "leave", "leave:reply") || !shown(world)) &&
      (!between(world, "leave:reply", "rejoin") || latest(world) === "gone"),
    final: "join",
  },
  {
    name: "decline an invite, get a new invite before sync shows the leave: the new invite shows",
    server: "invite",
    threads: [request("decline", "leave", true), [external("invite", "invite", ["decline:reply"])], syncs(2)],
    expect: (world) =>
      !between(world, "decline", "invite") || (between(world, "decline:reply") ? latest(world) === "gone" : !shown(world)),
    final: "invite",
  },
  {
    name: "a display name change during a leave: the room stays hidden and the reply deletes it",
    server: "join",
    threads: [request("leave", "leave", true), [external("rename", undefined, ["leave"])], syncs(2)],
    expect: (world) =>
      staysGone(world) &&
      (!between(world, "leave") || !shown(world)) &&
      (!between(world, "leave:reply") || latest(world) === "gone"),
    final: "gone",
  },
  {
    name: "a failed leave shows the room again",
    server: "join",
    threads: [request("leave", "leave", false), [external("message", undefined)], syncs(2)],
    expect: (world) =>
      between(world, "leave:reply") ? latest(world) === "join" : !between(world, "leave") || latest(world) === "hidden",
    final: "join",
  },
  {
    name: "a stale sync after a confirmed leave does not bring the room back",
    server: "join",
    threads: [request("leave", "leave", true), [external("message", undefined)], syncs(2)],
    expect: (world) => staysGone(world) && (!between(world, "leave:reply") || latest(world) === "gone"),
    final: "gone",
  },
  {
    name: "accepting an invite shows the room at once",
    server: "invite",
    threads: [request("join", "join", true), [external("message", undefined)], syncs(2)],
    expect: (world) => !between(world, "join") || latest(world) === "join",
    final: "join",
  },
  {
    name: "a failed accept shows the invite again",
    server: "invite",
    threads: [request("join", "join", false), syncs(2)],
    expect: (world) => (between(world, "join:reply") ? latest(world) === "invite" : !between(world, "join") || latest(world) === "join"),
    final: "invite",
  },
  ...[true, false].flatMap((leaveOk) =>
    [true, false].map(
      (joinOk): Case => ({
        name: `leave ${leaveOk ? "succeeds" : "fails"} and an overlapping join ${joinOk ? "succeeds" : "fails"}: the newest intent wins`,
        server: "join",
        threads: [
          request("leave", "leave", leaveOk),
          request("join", "join", joinOk, ["leave"], "leave:reply"),
          syncs(2),
        ],
        expect: (world) => !between(world, "join", "join:reply") || latest(world) === "join",
        final: joinOk || !leaveOk ? "join" : "gone",
      }),
    ),
  ),
  ...[true, false].map(
    (leaveOk): Case => ({
      name: `leave ${leaveOk ? "succeeds" : "fails"} while an alias join looks up the room: the join is not sent`,
      server: "join",
      threads: [
        [lookup("join"), ...request("join", "join", true, ["leave"], "leave:reply")],
        request("leave", "leave", leaveOk, ["join:lookup"]),
        syncs(2),
      ],
      expect: (world) => !between(world, "leave", "leave:reply") || !shown(world),
      final: leaveOk ? "gone" : "join",
    }),
  ),
  {
    name: "accept then decline an invite: the decline wins",
    server: "invite",
    threads: [request("join", "join", true), request("decline", "leave", true, ["join"], "join:reply"), syncs(2)],
    expect: (world) => !between(world, "decline") || !shown(world),
    final: "gone",
  },
  {
    name: "rejoin after a confirmed leave while a stale sync is held: the room shows at once",
    server: "join",
    threads: [[...request("leave", "leave", true), ...request("join", "join", true)], [external("message", undefined)], syncs(2)],
    expect: (world) => !between(world, "join") || latest(world) === "join",
    final: "join",
  },
  {
    name: "a fresh listing drops a room you left elsewhere",
    server: "join",
    threads: [[external("left", "leave"), ...sync("listing", true)]],
    flavors: [false],
    final: "gone",
  },
  {
    name: "a fresh listing keeps a room you join by alias meanwhile",
    server: "leave",
    known: false,
    threads: [request("join", "join", true), sync("listing", true)],
    expect: (world) => !between(world, "join") || latest(world) === "join",
    final: "join",
  },
  {
    name: "joining a room you have not seen yet ignores older syncs",
    server: "leave",
    known: false,
    threads: [request("join", "join", true), syncs(2)],
    expect: (world) => !between(world, "join") || latest(world) === "join",
    final: "join",
  },
  {
    name: "join a room you have not seen, sync shows the join then a kick: the room stays gone",
    server: "leave",
    known: false,
    threads: [
      request("join", "join", true),
      [external("kick", "leave", ["sync0:generated"])],
      [...sync("sync0", false, ["join:applied"]), ...sync("sync1")],
    ],
    flavors: [true],
    expect: staysGone,
    final: "gone",
  },
  {
    name: "a fresh listing leaves a pending leave to its reply",
    server: "join",
    threads: [request("leave", "leave", false), sync("listing", true)],
    expect: (world) => !between(world, "leave:reply") || latest(world) === "join",
    final: "join",
  },
  ...[true, false].flatMap((lands): Case[] => [
    {
      name: `a leave with no answer ${lands ? "after it landed" : "before it landed"} is retried: the room stays gone`,
      server: "join",
      threads: [retried("leave", "leave", lands), syncs(2)],
      expect: (world) => staysGone(world) && (!between(world, "leave") || !shown(world)),
      final: "gone",
    },
    {
      name: `a rejoin replaces the retry of a leave with no answer ${lands ? "after it landed" : "before it landed"}`,
      server: "join",
      threads: [retried("leave", "leave", lands, ["join:reply"]), request("join", "join", true, ["leave"], "leave:lost"), syncs(2)],
      expect: (world) => !between(world, "join", "join:reply") || latest(world) === "join",
      final: "join",
    },
    {
      name: `a leave replaces the retry of a join with no answer ${lands ? "after it landed" : "before it landed"}`,
      server: "leave",
      known: false,
      threads: [retried("join", "join", lands, ["leave:reply"]), request("leave", "leave", true, ["join"], "join:lost"), syncs(2)],
      expect: (world) => !between(world, "leave") || !shown(world),
      final: "gone",
    },
    {
      name: `an accept replaces the retry of a decline with no answer ${lands ? "after it landed" : "before it landed"}`,
      server: "invite",
      threads: [
        retried("decline", "leave", lands, ["accept:reply"]),
        request("accept", "join", !lands, ["decline"], "decline:lost"),
        syncs(2),
      ],
      expect: (world) => !between(world, "accept", "accept:reply") || latest(world) === "join",
      final: lands ? "gone" : "join",
    },
  ]),
];

let failed = 0;
for (const test of cases)
  for (const leaves of test.flavors ?? [false, true]) {
    let count = 0;
    let failure: string | undefined;
    for (const schedule of schedules(test.threads)) {
      count++;
      const error = run(test, leaves, schedule);
      if (error && !failure) failure = `${error}\n    after ${schedule.map((step) => step.name).join(", ")}`;
    }
    const label = `${test.name} (${leaves ? "sync shows leaves" : "sync hides leaves"}, ${count} orderings)`;
    console.log(`${failure ? "FAIL" : "ok  "} ${label}${failure ? `\n    ${failure}` : ""}`);
    if (failure) failed++;
  }
if (failed) throw new Error(`${failed} membership tests failed`);
