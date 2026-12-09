// shared/utils/mapLimit.js
// Promise.all(items.map(fn)) with a ceiling on how many calls run at once, and
// results kept in input order. Bulk actions (assign 40 bugs, …) used to walk their
// items one await at a time: every item costs a handful of database round-trips,
// so against a remote database a long selection outlived the client's request
// timeout. A small, fixed ceiling cuts the wall-clock time without letting one
// request take over the connection pool.
//
// On the first failure no further items are started and the error is rethrown;
// calls already in flight are left to finish.
const BULK_CONCURRENCY = 5;

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  let failed = false;

  async function worker() {
    while (!failed) {
      const index = next++;
      if (index >= items.length) return;
      try {
        results[index] = await fn(items[index], index);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  }

  const workers = Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, worker);
  await Promise.all(workers);
  return results;
}

module.exports = { mapLimit, BULK_CONCURRENCY };
