/**
 * Runs jobs with the same key one after another (§451). Two saves of one post must land in the
 * order they were made: sent side by side, a slow older one can arrive last and put the old words
 * back. A job that fails doesn't stop the next.
 */
export function inTurn(): <T>(key: string, job: () => Promise<T>) => Promise<T> {
  const last = new Map<string, Promise<unknown>>();
  return (key, job) => {
    const mine = (last.get(key) ?? Promise.resolve()).then(job, job);
    last.set(key, mine);
    const done = () => void (last.get(key) === mine && last.delete(key));
    mine.then(done, done);
    return mine;
  };
}
