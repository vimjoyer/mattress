import { reduce, type Arrival, type RoomUnread, type UnreadFact } from "./unread.ts";

type Kind = Omit<Arrival, "id" | "ts">;

type Fact =
  | { type: "order"; ids: string[] }
  | { type: "receipt" | "read"; id: string }
  | { type: "live" | "decrypted"; events: [string, Kind][] }
  | { type: "reload" };

type Step = { name: string; after?: string[]; facts: Fact[] };

type Case = {
  name: string;
  events: string[];
  skew?: Record<string, number>;
  now?: number;
  threads: Step[][];
  alerts: string[];
  mentions?: string[];
};

type World = { room?: RoomUnread; alerts: string[]; receipt: number };

const plain: Kind = { notify: true, mention: false, encrypted: false };
const quiet: Kind = { notify: false, mention: false, encrypted: false };
const locked = (notify: boolean): Kind => ({ notify, mention: false, encrypted: true });
const unlocked = (notify: boolean): Kind => ({ notify, mention: true, encrypted: false });

const order = (...ids: string[]): Fact => ({ type: "order", ids });
const receipt = (id: string): Fact => ({ type: "receipt", id });
const live = (...events: [string, Kind][]): Fact => ({ type: "live", events });
const decrypted = (...events: [string, Kind][]): Fact => ({ type: "decrypted", events });
const step = (name: string, facts: Fact[], after?: string[]): Step => ({ name, facts, after });
const reload: Step[] = [step("reload", [{ type: "reload" }])];

function* schedules(threads: Step[][], done: string[] = []): Generator<Step[]> {
  if (threads.every((thread) => !thread.length)) return yield [];
  for (const [index, [first, ...rest]] of threads.entries()) {
    if (!first || !(first.after ?? []).every((name) => done.includes(name))) continue;
    for (const tail of schedules(threads.with(index, rest), [...done, first.name])) yield [first, ...tail];
  }
}

function run(test: Case, schedule: Step[]) {
  const ts = (id: string) => test.events.indexOf(id) * 1000 + (test.skew?.[id] ?? 0);
  const now = test.now ?? test.events.length * 1000;
  const resolve = (fact: Exclude<Fact, { type: "reload" }>): UnreadFact => {
    if (fact.type === "order") return { type: "order", events: fact.ids.map((id) => ({ id, ts: ts(id) })) };
    if ("id" in fact) return fact;
    const events = fact.events.map(([id, kind]) => ({ id, ts: ts(id), ...kind }));
    return fact.type === "live" ? { type: "live", events } : { type: "decrypted", events, now };
  };
  const world: World = { alerts: [], receipt: -1 };
  for (const { name, facts } of schedule)
    for (const fact of facts) {
      if (fact.type === "reload") {
        world.room = world.room && JSON.parse(JSON.stringify(world.room));
        continue;
      }
      if (fact.type === "receipt" || fact.type === "read")
        world.receipt = Math.max(world.receipt, test.events.indexOf(fact.id));
      const { room, alerts } = reduce(world.room, resolve(fact));
      world.room = room;
      const repeated = alerts.find((id) => world.alerts.includes(id));
      if (repeated) return `${name}: alerted ${repeated} twice`;
      const stale = alerts.find((id) => test.events.indexOf(id) <= world.receipt);
      if (stale) return `${name}: alerted ${stale} after it was read`;
      world.alerts.push(...alerts);
    }
  const mentions = (world.room?.mentions ?? []).map(({ id }) => id);
  const same = (a: string[], b: string[]) => a.toSorted().join() === b.toSorted().join();
  if (!same(world.alerts, test.alerts)) return `alerted [${world.alerts}], expected [${test.alerts}]`;
  if (!same(mentions, test.mentions ?? [])) return `mentions [${mentions}], expected [${test.mentions ?? []}]`;
}

const cases: Case[] = [
  {
    name: "a gap page orders a mention after the read point despite a skewed clock",
    events: ["join", "hello", "mention", "quiet"],
    skew: { mention: -600_000 },
    threads: [
      [
        step("initial", [order("join", "hello"), receipt("join")]),
        step("limited", [order("quiet")]),
      ],
      [step("page", [order("hello", "mention", "quiet"), live(["mention", plain], ["quiet", quiet])], ["limited"])],
    ],
    alerts: ["mention"],
  },
  {
    name: "a receipt that lands while the gap page loads silences the page",
    events: ["hello", "mention", "quiet"],
    threads: [
      [
        step("initial", [order("hello")]),
        step("limited", [order("quiet")]),
        step("receipt", [receipt("quiet")]),
      ],
      [step("page", [order("hello", "mention", "quiet"), live(["mention", plain], ["quiet", quiet])], ["receipt"])],
    ],
    alerts: [],
  },
  {
    name: "an encrypted message rings once, its key does not ring again",
    events: ["hello", "secret"],
    threads: [
      [step("sync", [order("hello", "secret"), live(["secret", locked(true)])])],
      [step("key", [decrypted(["secret", unlocked(false)])], ["sync"])],
    ],
    alerts: ["secret"],
    mentions: ["secret"],
  },
  {
    name: "a key for a message read elsewhere, with a reset in the same sync, stays quiet",
    events: ["hello", "secret", "after one", "after two"],
    threads: [
      [
        step("sync", [order("hello", "secret"), live(["secret", locked(false)])]),
        step("reset", [order("after two"), receipt("after two"), live(["after two", quiet])]),
      ],
      [step("key", [decrypted(["secret", unlocked(true)])], ["reset"])],
    ],
    alerts: [],
  },
  {
    name: "a key for a message that never arrived live stays quiet",
    events: ["hello", "secret"],
    threads: [[step("sync", [order("hello", "secret")])], [step("key", [decrypted(["secret", unlocked(true)])])]],
    alerts: [],
    mentions: ["secret"],
  },
  {
    name: "a key after a reset stays quiet for a message read before the reset",
    events: ["hello", "secret", "plain", "later one", "later two"],
    threads: [
      [
        step("sync", [order("hello", "secret"), live(["secret", locked(false)])]),
        step("plain", [order("secret", "plain"), live(["plain", quiet])]),
        step("receipt", [receipt("plain")]),
        step("reset", [order("later two"), live(["later two", plain])]),
      ],
      [step("key", [decrypted(["secret", unlocked(true)])], ["receipt"])],
    ],
    alerts: ["later two"],
  },
  {
    name: "a withheld key stays quiet, the real key rings the mention once",
    events: ["hello", "secret"],
    threads: [
      [step("sync", [order("hello", "secret"), live(["secret", locked(false)])])],
      [
        step("withheld", [decrypted(["secret", locked(true)])], ["sync"]),
        step("key", [decrypted(["secret", unlocked(true)])]),
      ],
    ],
    alerts: ["secret"],
    mentions: ["secret"],
  },
  {
    name: "a receipt read before a reset still silences the late gap page",
    events: ["hello", "mention", "quiet", "later", "filler one", "filler two"],
    threads: [
      [
        step("initial", [order("hello")]),
        step("limited", [order("quiet")]),
        step("later", [order("quiet", "later"), live(["later", quiet])]),
        step("receipt", [receipt("later")]),
        step("reset", [order("filler two"), live(["filler two", quiet])]),
      ],
      [step("page", [order("hello", "mention", "quiet"), live(["mention", plain], ["quiet", quiet])], ["receipt"])],
    ],
    alerts: [],
  },
  {
    name: "a gap page that puts the receipt before the mention rings it",
    events: ["hello", "before", "mention", "quiet"],
    threads: [
      [
        step("initial", [order("hello")]),
        step("limited", [order("quiet")]),
        step("receipt", [receipt("before")]),
      ],
      [
        step(
          "page",
          [order("hello", "before", "mention", "quiet"), live(["before", plain], ["mention", plain], ["quiet", quiet])],
          ["receipt"],
        ),
      ],
    ],
    alerts: ["mention"],
  },
  {
    name: "a receipt on a dropped event keeps a decrypted mention unread",
    events: ["hello", "plain", "secret"],
    threads: [
      [
        step("initial", [order("hello")]),
        step("limited", [order("secret"), live(["secret", locked(true)])]),
        step("receipt", [receipt("plain")]),
      ],
      [step("key", [decrypted(["secret", unlocked(true)])], ["receipt"])],
    ],
    alerts: ["secret"],
    mentions: ["secret"],
  },
  {
    name: "a mention that decrypts after a reset keeps its badge through a reload",
    events: ["hello", "plain", "secret"],
    threads: [
      [
        step("initial", [order("hello"), receipt("hello")]),
        step("limited", [order("secret"), live(["secret", locked(false)])]),
        step("resume", [order("plain", "secret"), receipt("hello")]),
      ],
      [step("key", [decrypted(["secret", unlocked(true)])], ["limited"])],
    ],
    alerts: ["secret"],
    mentions: ["secret"],
  },
  {
    name: "a read mention stays quiet when its page lands after the receipt moved to an omitted event",
    events: ["hello", "mention", "quiet", "later", "filler one", "filler two"],
    threads: [
      [
        step("initial", [order("hello")]),
        step("limited", [order("quiet")]),
        step("later", [order("quiet", "later"), live(["later", quiet])]),
        step("receipt", [receipt("later")]),
        step("reset", [order("filler two"), receipt("filler one"), live(["filler two", quiet])]),
      ],
      [step("page", [order("hello", "mention", "quiet"), live(["mention", plain], ["quiet", quiet])], ["reset"])],
    ],
    alerts: [],
  },
  {
    name: "page order beats a mention clock ten minutes behind the read point",
    events: ["hello", "mention", "quiet"],
    skew: { mention: -600_000 },
    threads: [
      [step("initial", [order("hello"), receipt("hello")]), step("limited", [order("quiet")])],
      [step("page", [order("hello", "mention", "quiet"), live(["mention", plain], ["quiet", quiet])], ["limited"])],
    ],
    alerts: ["mention"],
  },
  {
    name: "a mention read on another device, then key and reset in one sync, stays quiet",
    events: ["hello", "secret", "after"],
    threads: [
      [
        step("sync", [order("hello", "secret"), live(["secret", locked(false)])]),
        step("reset", [order("after"), receipt("after"), decrypted(["secret", unlocked(true)])]),
      ],
    ],
    alerts: [],
  },
  {
    name: "a key for an old message stays quiet",
    events: ["hello", "secret"],
    now: 600_000,
    threads: [
      [step("sync", [order("hello", "secret"), live(["secret", locked(false)])])],
      [step("key", [decrypted(["secret", unlocked(true)])], ["sync"])],
    ],
    alerts: [],
    mentions: ["secret"],
  },
  {
    name: "reading the room clears mentions the order cannot place",
    events: ["hello", "secret", "last"],
    skew: { secret: 600_000 },
    threads: [
      [
        step("limited", [order("secret"), live(["secret", locked(false)])]),
        step("key", [decrypted(["secret", unlocked(false)])]),
        step("reset", [order("last")]),
        step("read", [{ type: "read", id: "last" }]),
      ],
    ],
    alerts: [],
  },
];

let failed = 0;
for (const test of cases) {
  let count = 0;
  let failure: string | undefined;
  for (const schedule of schedules([...test.threads, reload])) {
    count++;
    const error = run(test, schedule);
    if (error && !failure) failure = `${error}\n    after ${schedule.map(({ name }) => name).join(", ")}`;
  }
  console.log(`${failure ? "FAIL" : "ok  "} ${test.name} (${count} orderings)${failure ? `\n    ${failure}` : ""}`);
  if (failure) failed++;
}
if (failed) throw new Error(`${failed} unread tests failed`);
