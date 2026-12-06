import { mentioned, reduce, type Arrival, type RoomUnread, type UnreadFact } from "./unread.ts";

type Kind = Omit<Arrival, "id">;

type Fact =
  | { type: "order"; ids: string[] }
  | { type: "receipt" | "read"; id: string }
  | { type: "live" | "page" | "decrypted"; events: [string, Kind][] }
  | { type: "reload" };

type Step = { name: string; after?: string[]; at?: number; facts: Fact[] };

type Case = {
  name: string;
  events: string[];
  threads: Step[][];
  alerts: string[];
  mentions?: number;
  bytes?: number;
};

type World = { room?: RoomUnread; alerts: string[]; receipt: number };

const plain: Kind = { notify: true, mention: false, encrypted: false };
const quiet: Kind = { notify: false, mention: false, encrypted: false };
const locked = (notify: boolean): Kind => ({ notify, mention: false, encrypted: true });
const unlocked = (notify: boolean): Kind => ({ notify, mention: true, encrypted: false });

const order = (...ids: string[]): Fact => ({ type: "order", ids });
const receipt = (id: string): Fact => ({ type: "receipt", id });
const live = (...events: [string, Kind][]): Fact => ({ type: "live", events });
const page = (...events: [string, Kind][]): Fact => ({ type: "page", events });
const decrypted = (...events: [string, Kind][]): Fact => ({ type: "decrypted", events });
const step = (name: string, facts: Fact[], after?: string[], at?: number): Step => ({ name, facts, after, at });
const reload: Step[] = [step("reload", [{ type: "reload" }])];
const many = (name: string, count: number) => Array.from({ length: count }, (_, index) => `${name} ${index}`);
const all = (ids: string[], kind: Kind) => ids.map((id): [string, Kind] => [id, kind]);
const flood = many("mention", 10_000);

function* schedules(threads: Step[][], done: string[] = []): Generator<Step[]> {
  if (threads.every((thread) => !thread.length)) return yield [];
  for (const [index, [first, ...rest]] of threads.entries()) {
    if (!first || !(first.after ?? []).every((name) => done.includes(name))) continue;
    for (const tail of schedules(threads.with(index, rest), [...done, first.name])) yield [first, ...tail];
  }
}

function run(test: Case, schedule: Step[]) {
  const resolve = (fact: Exclude<Fact, { type: "reload" }>, now: number): UnreadFact => {
    if (fact.type === "order") return { type: "order", events: fact.ids.map((id) => ({ id })) };
    if ("id" in fact) return fact;
    return { type: fact.type, events: fact.events.map(([id, kind]) => ({ id, ...kind })), now };
  };
  const world: World = { alerts: [], receipt: -1 };
  for (const { name, facts, at = 0 } of schedule)
    for (const fact of facts) {
      if (fact.type === "reload") {
        world.room = world.room && JSON.parse(JSON.stringify(world.room));
        continue;
      }
      if (fact.type === "receipt" || fact.type === "read")
        world.receipt = Math.max(world.receipt, test.events.indexOf(fact.id));
      const { room, alerts } = reduce(world.room, resolve(fact, at));
      world.room = room;
      const repeated = alerts.find((id) => world.alerts.includes(id));
      if (repeated) return `${name}: alerted ${repeated} twice`;
      const stale = alerts.find((id) => test.events.indexOf(id) <= world.receipt);
      if (stale) return `${name}: alerted ${stale} after it was read`;
      world.alerts.push(...alerts);
    }
  const mentions = mentioned(world.room);
  const bytes = JSON.stringify(world.room ?? {}).length;
  const same = (a: string[], b: string[]) => a.toSorted().join() === b.toSorted().join();
  if (!same(world.alerts, test.alerts)) return `alerted [${world.alerts}], expected [${test.alerts}]`;
  if (mentions !== (test.mentions ?? 0)) return `${mentions} mentions, expected ${test.mentions ?? 0}`;
  if (bytes > (test.bytes ?? Infinity)) return `kept ${bytes} bytes, expected at most ${test.bytes}`;
}

const cases: Case[] = [
  {
    name: "a live mention rings and counts three hundred quiet events past an old receipt",
    events: ["hello", ...many("quiet", 300), "mention"],
    threads: [
      [
        step("initial", [order("hello"), receipt("hello")]),
        step("quiet", [order("hello", ...many("quiet", 300)), live(...all(many("quiet", 300), quiet))]),
        step("mention", [order("quiet 299", "mention"), live(["mention", unlocked(true)])]),
      ],
    ],
    alerts: ["mention"],
    mentions: 1,
  },
  {
    name: "reading an evicted event elsewhere clears the mention before it",
    events: ["hello", "mention", ...many("quiet", 300)],
    threads: [
      [
        step("initial", [order("hello"), receipt("hello")]),
        step("mention", [order("hello", "mention"), live(["mention", unlocked(false)])]),
        step("quiet", [order("mention", ...many("quiet", 300)), live(...all(many("quiet", 300), quiet))]),
        step("receipt", [order("hello", "mention", ...many("quiet", 51)), receipt("quiet 50")]),
      ],
    ],
    alerts: [],
  },
  {
    name: "a receipt on a live event after a reset clears the mentions before it",
    events: ["hello", "mention", "quiet", "last"],
    threads: [
      [
        step("mention", [order("hello", "mention"), live(["mention", unlocked(false)])]),
        step("quiet", [order("mention", "quiet"), live(["quiet", quiet])]),
        step("reset", [order("last"), live(["last", quiet])]),
        step("receipt", [receipt("last")]),
      ],
    ],
    alerts: [],
  },
  {
    name: "reading the first of twenty one decrypted mentions never undercounts",
    events: ["hello", ...many("m", 21)],
    threads: [
      [
        step("live", [order("hello", ...many("m", 21)), live(...all(many("m", 21), locked(false)))]),
        step("key", [decrypted(...all(many("m", 21), unlocked(false)))]),
        step("receipt", [receipt("m 0")]),
      ],
    ],
    alerts: [],
    mentions: 21,
  },
  {
    name: "a gap page orders a mention after the read point",
    events: ["join", "hello", "mention", "quiet"],
    threads: [
      [
        step("initial", [order("join", "hello"), receipt("join")]),
        step("limited", [order("quiet")]),
      ],
      [step("page", [order("hello", "mention", "quiet"), page(["mention", plain], ["quiet", quiet])], ["limited"])],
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
      [step("page", [order("hello", "mention", "quiet"), page(["mention", plain], ["quiet", quiet])], ["receipt"])],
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
    mentions: 1,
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
    mentions: 1,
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
    mentions: 1,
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
      [step("page", [order("hello", "mention", "quiet"), page(["mention", plain], ["quiet", quiet])], ["receipt"])],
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
          [order("hello", "before", "mention", "quiet"), page(["before", plain], ["mention", plain], ["quiet", quiet])],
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
    mentions: 1,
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
    mentions: 1,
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
      [step("page", [order("hello", "mention", "quiet"), page(["mention", plain], ["quiet", quiet])], ["reset"])],
    ],
    alerts: [],
  },
  {
    name: "a gap page rings a mention right after the read event",
    events: ["hello", "mention", "quiet"],
    threads: [
      [step("initial", [order("hello"), receipt("hello")]), step("limited", [order("quiet")])],
      [step("page", [order("hello", "mention", "quiet"), page(["mention", plain], ["quiet", quiet])], ["limited"])],
    ],
    alerts: ["mention"],
  },
  {
    name: "a mention read on another device, then key and reset in one sync, stays quiet",
    events: ["hello", "secret", "after"],
    threads: [
      [
        step("sync", [order("hello", "secret"), live(["secret", locked(false)])]),
        step("reset", [order("after"), receipt("after"), live(["after", quiet]), decrypted(["secret", unlocked(true)])]),
      ],
    ],
    alerts: [],
  },
  {
    name: "a key that lands two minutes after its message stays quiet",
    events: ["hello", "secret"],
    threads: [
      [step("sync", [order("hello", "secret"), live(["secret", locked(false)])])],
      [step("key", [decrypted(["secret", unlocked(true)])], ["sync"], 120_000)],
    ],
    alerts: [],
    mentions: 1,
  },
  {
    name: "reading the room clears mentions the order cannot place",
    events: ["hello", "secret", "last"],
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
  {
    name: "a silent mention rings when its key lands within two minutes, after two hundred quiet events",
    events: ["hello", "secret", ...many("quiet", 200)],
    threads: [
      [
        step("sync", [order("hello", "secret"), live(["secret", locked(false)])]),
        step("quiet", [order("secret", ...many("quiet", 200)), live(...all(many("quiet", 200), quiet))]),
      ],
      [step("key", [decrypted(["secret", unlocked(true)])], ["sync"])],
    ],
    alerts: ["secret"],
    mentions: 1,
  },
  {
    name: "a mention read while its gap page loads stays quiet after three hundred newer events",
    events: ["hello", "mention", "quiet", "later", ...many("filler", 300)],
    threads: [
      [
        step("initial", [order("hello")]),
        step("limited", [order("quiet")]),
        step("later", [order("quiet", "later"), live(["later", quiet])]),
        step("receipt", [receipt("later")]),
        step("filler", [order("later", ...many("filler", 300)), live(...all(many("filler", 300), quiet))]),
      ],
      [step("page", [order("hello", "mention", "quiet"), page(["mention", plain], ["quiet", quiet])], ["receipt"])],
    ],
    alerts: [],
  },
  {
    name: "ten thousand unread mentions keep a small record",
    events: ["hello", ...flood],
    threads: [[step("mentions", [order("hello", ...flood), live(...all(flood, unlocked(false)))])]],
    alerts: [],
    mentions: 10_000,
    bytes: 40_000,
  },
  {
    name: "a receipt past ten thousand mentions clears them all",
    events: ["hello", ...flood, "last"],
    threads: [
      [step("mentions", [order("hello", ...flood), live(...all(flood, unlocked(false)))])],
      [step("receipt", [order("mention 9999", "last"), receipt("last")])],
    ],
    alerts: [],
  },
  {
    name: "a receipt halfway through forty mentions keeps the other twenty",
    events: ["hello", ...flood.slice(0, 40)],
    threads: [
      [step("mentions", [order("hello", ...flood.slice(0, 40)), live(...all(flood.slice(0, 40), unlocked(false)))])],
      [step("receipt", [order("mention 19"), receipt("mention 19")])],
    ],
    alerts: [],
    mentions: 20,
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
