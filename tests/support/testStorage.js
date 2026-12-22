/**
 * Test doubles for the workspace migration and storage tests: a lock shared by "every page", and
 * storage.local with faults.
 */

/** One callback at a time, in order, like a Web Lock shared by every page. */
export function createMutex() {
  let tail = Promise.resolve();
  return {
    run(fn) {
      const result = tail.then(() => fn());
      tail = result.catch(() => {});
      return result;
    }
  };
}

/**
 * storage.local for tests: values are copied in and out (as the browser serializes them), and a
 * fault can be set on the nth set():
 * - 'reject': writes nothing; 'partial': writes the first half of the keys; both then reject.
 * - 'lost-ack': writes everything, then rejects.
 * - 'corrupt': writes everything, but one value differs.
 * - 'crash': writes nothing, and every later call fails until restart() (the browser closed).
 * A set() that would take storage past `quotaBytes` writes nothing and rejects.
 */
export function createTestArea(initial = {}, { faults = {}, quotaBytes = Infinity, beforeSet } = {}) {
  let data = structuredClone(initial);
  let sets = 0;
  let crashed = false;
  const alive = () => {
    if (crashed) throw new Error('The browser closed.');
  };
  return {
    writes: 0,
    snapshot: () => structuredClone(data),
    restart() {
      crashed = false;
    },
    async get(keys) {
      alive();
      const all = structuredClone(data);
      if (keys === null || keys === undefined) return all;
      return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((key) => key in all).map((key) => [key, all[key]]));
    },
    async set(items) {
      alive();
      sets += 1;
      this.writes += 1;
      await beforeSet?.(sets);
      const entries = Object.entries(structuredClone(items));
      const fault = faults[sets];
      if (fault === 'crash') {
        crashed = true;
        alive();
      }
      if (fault === 'reject') throw new Error('Write failed.');
      if (fault === 'partial') {
        for (const [key, value] of entries.slice(0, Math.ceil(entries.length / 2))) data[key] = value;
        throw new Error('Write failed partway.');
      }
      const next = { ...data, ...Object.fromEntries(entries) };
      if (JSON.stringify(next).length > quotaBytes) throw new Error('QUOTA_BYTES quota exceeded');
      if (fault === 'corrupt') next[entries.at(-1)[0]] = 'corrupted';
      data = next;
      if (fault === 'lost-ack') throw new Error('Write reported as failed.');
    },
    async remove(keys) {
      alive();
      this.writes += 1;
      for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key];
    }
  };
}
