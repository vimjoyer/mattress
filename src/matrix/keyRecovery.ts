const lateRetry = 300000;
const delays = [1000, 5000, 30000, 120000, lateRetry, 900000];
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function keyRecovery(
  download: (roomId: string, sessionId: string) => Promise<void>,
  waiting: (roomId: string, sessionId: string) => boolean,
  wait = sleep,
) {
  const pending = new Map<string, Promise<void>>();
  let queue = Promise.resolve();

  function recover(roomId: string, sessionId: string) {
    const key = `${roomId} ${sessionId}`;
    const existing = pending.get(key);
    if (existing) return existing;

    const current = () => pending.get(key) === task;
    const task: Promise<void> = (async () => {
      for (const delay of delays) {
        const needed = () => delay < lateRetry || waiting(roomId, sessionId);
        if (!needed()) return;
        await wait(delay);
        if (!current()) return;
        const attempt = queue.then(() => {
          if (current() && needed()) return download(roomId, sessionId);
        });
        queue = attempt.catch(() => {});
        try {
          await attempt;
          return;
        } catch {}
      }
    })().finally(() => {
      if (current()) pending.delete(key);
    });
    pending.set(key, task);
    return task;
  }

  return { recover, cancel: (roomId: string, sessionId: string) => pending.delete(`${roomId} ${sessionId}`) };
}
