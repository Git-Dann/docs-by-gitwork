/**
 * One browser at a time for journeys, across every business: the server runs the app and the
 * database too. A run waits its turn, and says so if its turn never comes.
 * On globalThis because Next can load a module more than once in one process.
 */
const g = globalThis as unknown as { __pulseJourneyQueue?: Promise<void> };

/** Runs `work` when the browser is free. Null when it wasn't free within `maxWaitMs`. */
export async function withBrowserSlot<T>(work: () => Promise<T>, maxWaitMs: number): Promise<T | null> {
  const before = g.__pulseJourneyQueue ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => { release = r; });
  g.__pulseJourneyQueue = before.then(() => mine);
  let timer: NodeJS.Timeout | undefined;
  const turn = await Promise.race([before.then(() => true), new Promise<false>((r) => { timer = setTimeout(() => r(false), maxWaitMs); })]);
  clearTimeout(timer);
  // Gave up: leave the queue moving for whoever is behind.
  if (!turn) { release(); return null; }
  try {
    return await work();
  } finally {
    release();
  }
}
