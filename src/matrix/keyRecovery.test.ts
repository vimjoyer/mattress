import { keyRecovery } from "./keyRecovery.ts";

const room = "!room:example.org";
const skipDelay = async () => {};
let checks = 0;
let restored = false;
const late = keyRecovery(async () => {
  if (++checks <= 4) throw new Error("Not backed up yet");
  restored = true;
}, () => true, skipDelay);

const first = late.recover(room, "session");
const second = late.recover(room, "session");
if (first !== second) throw new Error("Two messages started separate key downloads");
await first;
if (!restored || checks !== 5) throw new Error("Stopped before the late key or retried after success");

const attempts: string[] = [];
let available = false;
const background = keyRecovery(async (_, session) => {
  attempts.push(session);
  if (!available) throw new Error("Missing key");
}, () => false, skipDelay);
await background.recover(room, "missing");
if (attempts.length !== 4) throw new Error("Retried an inactive room too often");
available = true;
await background.recover(room, "missing");
if (attempts[4] !== "missing") throw new Error("A failed lookup prevented recovery on room open");

let enabled = false;
let imported = false;
const backup = keyRecovery(async () => {
  if (enabled) imported = true;
}, () => true, skipDelay);
await backup.recover(room, "unavailable");
enabled = true;
await backup.recover(room, "unavailable");
if (!imported) throw new Error("Enabling backup did not allow another lookup");

let active = 0;
let overlap = false;
const downloads: string[] = [];
const recovery = keyRecovery(async (_, session) => {
  if (++active > 1) overlap = true;
  await Promise.resolve();
  downloads.push(session);
  active--;
}, () => true, skipDelay);
const cancelled = recovery.recover(room, "already delivered");
recovery.cancel(room, "already delivered");
await Promise.all([cancelled, recovery.recover(room, "one"), recovery.recover(room, "two")]);
if (overlap || downloads.join() !== "one,two") throw new Error("Overlapping or cancelled downloads");

console.log("ok  room key recovery shares downloads, handles late keys and retries after failure");
