import {
  backoff,
  budget,
  pending,
  reduce,
  settled,
  view,
  type Answer,
  type Intent,
  type MembershipEvent,
  type Result,
  type RoomMembership,
  type View,
} from "./membership.ts";

type Reply = Answer | "lost" | "expired" | ((world: World) => Answer);

type Script = Partial<Record<Intent, Reply[]>>;

type World = {
  room?: RoomMembership;
  clock: number;
  server: string;
  changes: { membership: string; at: number }[];
  dirty: boolean;
  leaves: boolean;
  sync?: { stamp: number; state: "sent" | "aborted" | "generated"; listing: boolean; membership?: string };
  ids: Record<string, number>;
  actions: Record<string, { intent: Intent; since: number; at: number }>;
  awaiting: Record<string, number>;
  results: Record<string, Result>;
  lies: string[];
  script: Script;
  flight?: { intent: Intent; generation: number; reply: Exclude<Reply, Function> };
  sends: { intent: Intent; generation: number; at: number }[];
  confirmed: Intent[];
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
  script?: Script;
  threads: Step[][];
  flavors?: boolean[];
  expect?: (world: World) => boolean;
  final?: (world: World) => View;
};

const truth = (world: World): View => (world.server === "leave" ? "gone" : world.server === "invite" ? "invite" : "join");

const held = (world: World, intent: Intent, since: number) =>
  world.changes.some(({ membership }, index) => membership === intent && (world.changes[index + 1]?.at ?? Infinity) > since);

function finish(world: World, name: string, result: Result) {
  world.results[name] = result;
  const { intent, since } = world.actions[name]!;
  const newer = Object.values(world.actions).some((other) => other.intent !== intent && other.at > since);
  if (result === "done" && !held(world, intent, since))
    world.lies.push(`${name} reported done but the server never got ${intent}`);
  if (result === "replaced" && !newer) world.lies.push(`${name} reported replaced but nobody asked for anything else`);
}

function dispatch(world: World, event: MembershipEvent) {
  const { room, action, finished } = reduce(world.room, event);
  world.room = room;
  if (action === "show") Object.assign(world, { listed: true, cached: true });
  if (action === "hide") world.listed = false;
  if (action === "delete") Object.assign(world, { listed: false, cached: false });
  for (const [name, generation] of Object.entries(world.awaiting)) {
    if (generation !== finished?.generation) continue;
    if (finished.result === "renewed") world.awaiting[name] = pending(world.room)!.generation;
    else finish(world, name, finished.result);
  }
}

const act = (name: string, intent: Intent, after: string[] = []): Step => ({
  name,
  after,
  run: (world) => {
    const since = (world.ids[name] ??= ++world.clock);
    const generation = ++world.clock;
    world.actions[name] = { intent, since, at: generation };
    dispatch(world, { type: "want", intent, generation, since });
    const want = pending(world.room);
    if (want?.intent === intent) world.awaiting[name] = want.generation;
    else finish(world, name, "replaced");
  },
});

const lookup = (name: string): Step => ({ name: `${name}:lookup`, run: (world) => (world.ids[name] = ++world.clock) });

const looking = (world: World) =>
  Object.entries(world.ids)
    .filter(([name]) => !world.done.has(name))
    .map(([, id]) => id);

function change(world: World, membership: string) {
  world.server = membership;
  world.changes.push({ membership, at: ++world.clock });
  world.dirty = true;
}

const external = (name: string, membership: string | undefined, after: string[] = []): Step => ({
  name,
  after,
  run: (world) => change(world, membership ?? world.server),
});

const send = (index: number | string): Step[] => [
  {
    name: `send${index}`,
    run: (world) => {
      const want = pending(world.room);
      world.flight = undefined;
      if (!want) return;
      const scripted = world.script[want.intent]?.shift() ?? "unclear";
      const reply = typeof scripted === "function" ? scripted(world) : scripted;
      world.flight = { intent: want.intent, generation: want.generation, reply };
      world.sends.push({ intent: want.intent, generation: want.generation, at: ++world.clock });
      dispatch(world, { type: "sent", generation: want.generation });
    },
  },
  {
    name: `land${index}`,
    run: (world) => {
      const { intent, reply } = world.flight ?? {};
      if (intent && (reply === "ok" || reply === "lost")) change(world, intent);
    },
  },
  {
    name: `reply${index}`,
    run: (world) => {
      const flight = world.flight;
      world.flight = undefined;
      if (!flight || flight.reply === "expired") return;
      if (world.sync?.state === "sent") world.sync.state = "aborted";
      const answer = flight.reply === "lost" ? "unclear" : flight.reply;
      if (answer === "ok") world.confirmed.push(flight.intent);
      dispatch(world, { type: "answered", generation: flight.generation, answer, at: ++world.clock });
    },
  },
];

const sender = (count: number, first: string) =>
  Array.from({ length: count }, (_, index) => send(index)).flat().with(0, { ...send(0)[0]!, after: [first] });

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
const waiting = (world: World, name: string) => world.done.has(name) && !(name in world.results);
const staysGone = (world: World) =>
  !world.views.includes("gone") || world.views.slice(world.views.indexOf("gone")).every((current) => current === "gone");

function run(test: Case, leaves: boolean, schedule: Step[]) {
  const world: World = {
    clock: 0,
    server: test.server,
    changes: [{ membership: test.server, at: 0 }],
    dirty: true,
    leaves,
    ids: {},
    actions: {},
    awaiting: {},
    results: {},
    lies: [],
    script: Object.fromEntries(Object.entries(test.script ?? {}).map(([intent, replies]) => [intent, [...replies]])),
    sends: [],
    confirmed: [],
    listed: true,
    cached: true,
    views: [],
    done: new Set(),
  };
  const step = ({ name, run }: Step) => {
    run(world);
    world.done.add(name);
    world.views.push(current(world));
    const consistent =
      world.listed === shown(world) && (latest(world) === "hidden" || world.cached === (latest(world) !== "gone"));
    if (!consistent) return `${name}: actions disagree with view ${latest(world)}`;
    if (world.lies.length) return `${name}: ${world.lies[0]}`;
    if (test.expect && !test.expect(world)) return `${name}: unexpected view ${latest(world)}`;
  };
  if (test.known !== false) dispatch(world, { type: "synced", sync: 0, membership: test.server });
  for (const next of schedule) {
    const error = step(next);
    if (error) return error;
  }
  for (let index = 0; pending(world.room); index++) {
    if (index > budget * Object.keys(world.actions).length) return "the sender never stops";
    for (const next of send(`drain${index}`)) {
      const error = step(next);
      if (error) return error;
    }
  }
  for (const next of sync("settle")) {
    const error = step(next);
    if (error) return error;
  }
  const unanswered = Object.keys(world.actions).find((name) => !(name in world.results));
  if (unanswered) return `${unanswered} never got an answer`;
  const generations = Map.groupBy(world.sends, ({ generation }) => generation);
  if ([...generations.values()].some((sends) => sends.length > budget)) return "one action sent more than its budget";
  const final = (test.final ?? truth)(world);
  if (latest(world) !== final) return `settled as ${latest(world)}, expected ${final}`;
  return world.room && latest(world) === "gone" ? "kept the membership of a settled room" : undefined;
}

const cases: Case[] = [
  {
    name: "accept an invite, sync shows the join then a kick before the reply: the room stays gone",
    server: "invite",
    script: { join: ["ok"] },
    threads: [[act("join", "join")], sender(1, "join"), [external("kick", "leave", ["land0"])], syncs(2)],
    flavors: [true],
    expect: (world) => staysGone(world) && (!between(world, "join", "kick") || latest(world) === "join"),
  },
  {
    name: "leave a cached room, rejoin elsewhere before the first sync: the room shows",
    server: "join",
    script: { leave: ["ok"] },
    threads: [[act("leave", "leave")], sender(1, "leave"), [external("rejoin", "join", ["reply0"])], syncs(2)],
    expect: (world) =>
      (!waiting(world, "leave") || !shown(world)) && (!between(world, "reply0", "rejoin") || latest(world) === "gone"),
  },
  {
    name: "decline an invite, get a new invite before sync shows the leave: the new invite shows",
    server: "invite",
    script: { leave: ["ok"] },
    threads: [[act("decline", "leave")], sender(1, "decline"), [external("invite", "invite", ["reply0"])], syncs(2)],
    expect: (world) =>
      !between(world, "decline", "invite") || (world.results.decline ? latest(world) === "gone" : !shown(world)),
  },
  {
    name: "a display name change during a leave: the room stays hidden and the reply deletes it",
    server: "join",
    script: { leave: ["ok"] },
    threads: [[act("leave", "leave")], sender(1, "leave"), [external("rename", undefined, ["leave"])], syncs(2)],
    expect: (world) =>
      staysGone(world) && (!between(world, "leave") || !shown(world)) && (!world.results.leave || latest(world) === "gone"),
  },
  {
    name: "a failed leave shows the room again",
    server: "join",
    script: { leave: ["refused"] },
    threads: [[act("leave", "leave")], sender(1, "leave"), [external("message", undefined)], syncs(2)],
    expect: (world) => (world.results.leave ? latest(world) === "join" : !between(world, "leave") || latest(world) === "hidden"),
  },
  {
    name: "a stale sync after a confirmed leave does not bring the room back",
    server: "join",
    script: { leave: ["ok"] },
    threads: [[act("leave", "leave")], sender(1, "leave"), [external("message", undefined)], syncs(2)],
    expect: (world) => staysGone(world) && (!world.results.leave || latest(world) === "gone"),
  },
  {
    name: "accepting an invite shows the room at once",
    server: "invite",
    script: { join: ["ok"] },
    threads: [[act("join", "join")], sender(1, "join"), [external("message", undefined)], syncs(2)],
    expect: (world) => !between(world, "join") || latest(world) === "join",
  },
  {
    name: "a failed accept shows the invite again",
    server: "invite",
    script: { join: ["refused"] },
    threads: [[act("join", "join")], sender(1, "join"), syncs(2)],
    expect: (world) => (world.results.join ? latest(world) === "invite" : !between(world, "join") || latest(world) === "join"),
  },
  ...(["ok", "refused"] as const).flatMap((leave) =>
    (["ok", "refused"] as const).map(
      (join): Case => ({
        name: `a leave that gets ${leave} and an overlapping join that gets ${join}: the newest action wins`,
        server: "join",
        script: { leave: [leave], join: [join] },
        threads: [[act("leave", "leave")], [act("join", "join", ["leave"])], sender(2, "leave"), syncs(2)],
        expect: (world) => !waiting(world, "join") || latest(world) === "join",
      }),
    ),
  ),
  ...(["ok", "refused"] as const).map(
    (leave): Case => ({
      name: `a leave that gets ${leave} while an alias join looks up the room: the join is not sent`,
      server: "join",
      script: { leave: [leave], join: ["ok"] },
      threads: [
        [lookup("join"), act("join", "join", ["join:lookup"])],
        [act("leave", "leave", ["join:lookup"])],
        sender(2, "join:lookup"),
        syncs(1),
      ],
      expect: (world) =>
        (!waiting(world, "leave") || !shown(world)) &&
        (!between(world, "leave") || !world.sends.some(({ intent, at }) => intent === "join" && at > world.actions.leave!.at)),
    }),
  ),
  {
    name: "accept then decline an invite: the decline wins",
    server: "invite",
    script: { join: ["ok"], leave: ["ok"] },
    threads: [[act("join", "join")], [act("decline", "leave", ["join"])], sender(2, "join"), syncs(2)],
    expect: (world) => !between(world, "decline") || !shown(world),
  },
  {
    name: "rejoin after a confirmed leave while a stale sync is held: the room shows at once",
    server: "join",
    script: { leave: ["ok"], join: ["ok"] },
    threads: [
      [act("leave", "leave")],
      [act("join", "join", ["reply0"])],
      sender(2, "leave"),
      [external("message", undefined)],
      syncs(2),
    ],
    expect: (world) => !between(world, "join") || latest(world) === "join",
  },
  {
    name: "a fresh listing drops a room you left elsewhere",
    server: "join",
    threads: [[external("left", "leave"), ...sync("listing", true)]],
    flavors: [false],
  },
  {
    name: "a fresh listing keeps a room you join by alias meanwhile",
    server: "leave",
    known: false,
    script: { join: ["ok"] },
    threads: [[act("join", "join")], sender(1, "join"), sync("listing", true)],
    expect: (world) => !between(world, "join") || latest(world) === "join",
  },
  {
    name: "joining a room you have not seen yet ignores older syncs",
    server: "leave",
    known: false,
    script: { join: ["ok"] },
    threads: [[act("join", "join")], sender(1, "join"), syncs(2)],
    expect: (world) => !between(world, "join") || latest(world) === "join",
  },
  {
    name: "join a room you have not seen, sync shows the join then a kick: the room stays gone",
    server: "leave",
    known: false,
    script: { join: ["ok"] },
    threads: [
      [act("join", "join")],
      sender(1, "join"),
      [external("kick", "leave", ["sync0:generated"])],
      [...sync("sync0", false, ["land0"]), ...sync("sync1")],
    ],
    flavors: [true],
    expect: staysGone,
  },
  {
    name: "a fresh listing leaves a pending leave to its reply",
    server: "join",
    script: { leave: ["refused"] },
    threads: [[act("leave", "leave")], sender(1, "leave"), sync("listing", true)],
    expect: (world) => !world.results.leave || latest(world) === "join",
  },
  ...(["lost", "unclear"] as const).flatMap((first): Case[] => [
    {
      name: `a leave with no answer (${first}) is sent again: the room stays gone`,
      server: "join",
      script: { leave: [first, "ok"] },
      threads: [[act("leave", "leave")], sender(2, "leave"), syncs(2)],
      expect: (world) => staysGone(world) && (!between(world, "leave") || !shown(world)),
    },
    {
      name: `a rejoin replaces a leave with no answer (${first})`,
      server: "join",
      script: { leave: [first, "ok"], join: ["ok"] },
      threads: [[act("leave", "leave")], [act("join", "join", ["leave", "reply0"])], sender(2, "leave"), syncs(2)],
      expect: (world) => !waiting(world, "join") || latest(world) === "join",
    },
    {
      name: `a leave replaces a join with no answer (${first})`,
      server: "leave",
      known: false,
      script: { join: [first, "ok"], leave: ["ok"] },
      threads: [[act("join", "join")], [act("leave", "leave", ["join", "reply0"])], sender(2, "join"), syncs(2)],
      expect: (world) => !between(world, "leave") || !shown(world),
    },
    {
      name: `an accept replaces a decline with no answer (${first})`,
      server: "invite",
      script: { leave: [first, "ok"], join: [(world) => (world.server === "leave" ? "refused" : "ok")] },
      threads: [[act("decline", "leave")], [act("accept", "join", ["decline", "reply0"])], sender(2, "decline"), syncs(2)],
      expect: (world) => !waiting(world, "accept") || latest(world) === "join",
      final: (world) => (world.leaves || world.server !== "leave" || world.confirmed.includes("leave") ? truth(world) : "invite"),
    },
  ]),
  {
    name: "leave again after rejoining elsewhere while the first leave is in flight: the second leave is sent",
    server: "join",
    script: { leave: ["ok", "ok"] },
    threads: [
      [act("leave", "leave")],
      sender(2, "leave"),
      [external("rejoin", "join", ["land0"]), act("again", "leave")],
      syncs(1),
    ],
    flavors: [true],
  },
  {
    name: "join, leave and join again with unclear answers and a refusal: every action answers and sending stops",
    server: "leave",
    known: false,
    script: { join: ["unclear", "unclear", "refused"], leave: ["unclear"] },
    threads: [[act("join", "join"), act("leave", "leave"), act("again", "join")], sender(4, "join")],
  },
  {
    name: "a leave that keeps getting no answer while a newer join is refused sends at most its budget",
    server: "join",
    script: { leave: ["unclear", "unclear", "unclear", "unclear"], join: ["refused"] },
    threads: [[act("leave", "leave")], [act("join", "join", ["leave"])], sender(5, "leave")],
    expect: (world) =>
      !world.results.join ||
      !world.sends.some(({ intent, at }) => intent === "leave" && at > world.actions.join!.at),
  },
  {
    name: "an accept during a token refresh replaces the decline instead of replaying it",
    server: "invite",
    script: { leave: ["expired", "ok"], join: [(world) => (world.server === "leave" ? "refused" : "ok")] },
    threads: [[act("decline", "leave")], [act("accept", "join", ["decline"])], sender(2, "decline"), syncs(1)],
    expect: (world) =>
      !between(world, "accept") ||
      !world.sends.some(({ intent, at }) => intent === "leave" && at > world.actions.accept!.at),
  },
  {
    name: "a leave while an alias join waits to retry: the join reports the leave, not success",
    server: "leave",
    known: false,
    script: { join: ["unclear", "ok"], leave: ["ok"] },
    threads: [
      [lookup("join"), act("join", "join", ["join:lookup"])],
      [act("leave", "leave", ["join"])],
      sender(2, "join:lookup"),
      syncs(1),
    ],
  },
  {
    name: "an alias join that finishes its lookup after a join by id: both report the join",
    server: "leave",
    known: false,
    script: { join: ["ok", "ok"] },
    threads: [
      [lookup("alias"), act("alias", "join", ["alias:lookup"])],
      [act("id", "join", ["alias:lookup"])],
      sender(2, "alias:lookup"),
      syncs(1),
    ],
    expect: (world) => world.results.alias !== "replaced" && world.results.id !== "replaced",
  },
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

const waits = [
  [backoff(0), 1000],
  [backoff(3), 8000],
  [backoff(9), 30000],
  [backoff(0, 5000), 5000],
  [backoff(4, 500), 16000],
];
const short = waits.filter(([actual, expected]) => actual !== expected);
console.log(`${short.length ? "FAIL" : "ok  "} the wait after no answer never undercuts the server's retry_after_ms`);
if (short.length) failed++;

if (failed) throw new Error(`${failed} membership tests failed`);
