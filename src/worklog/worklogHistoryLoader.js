/**
 * Loads Timesheet History's worklogs (JiraClient.getSubmittedWorklogs()) and reports each state it
 * goes through. No DOM: the page controller renders the states, and asks for a load only while the
 * history is shown, so nothing is asked of Jira for a collapsed group.
 *
 * A load covers a period from its start (`since`) to now. A period already covered by the worklogs
 * loaded, or being loaded, for the same Jira site isn't loaded again: a shorter period is a part of
 * a longer one. invalidate() makes the next load ask Jira again (Sync, Retry, a worklog logged,
 * edited, deleted, or submitted). A newer load cancels an older one, whose answer, even a late one,
 * is never shown.
 *
 * While a load runs after an earlier one for the same site worked, its worklogs stay shown; if the
 * load fails, they stay beside the error. Each state is always Jira's answer to one load.
 */

/**
 * @typedef {object} WorklogHistoryState
 * @property {string} site - The Jira site the worklogs are from (`${deploymentType}|${baseUrl}`)
 * @property {'loading' | 'ready' | 'error'} status
 * @property {Array<object>} worklogs - The last worklogs loaded (from getSubmittedWorklogs()), kept
 *   while loading again and after a failure; empty before the first load worked
 * @property {number | null} since - The start of the period `worklogs` cover (epoch milliseconds);
 *   null while none are
 * @property {string} message - Why the load failed, with `error`
 */

/**
 * @param {() => void} onChange - Called after each change of state; never during clear()
 * @param {object} [options]
 * @param {(err: Error) => void} [options.logError=console.error] - Reports a failed load
 * @returns {{
 *   getState: (client: object) => WorklogHistoryState | null,
 *   load: (client: object, since: Date | number) => void,
 *   invalidate: () => void,
 *   clear: () => void
 * }}
 */
export function createWorklogHistoryLoader(onChange, { logError = (err) => console.error('Failed to load the worklog history:', err) } = {}) {
  // The load in flight: { controller, site, since }.
  let request = null;
  // The last worklogs loaded: { site, since, worklogs }.
  let loaded = null;
  // What's reported.
  let state = null;
  // The worklogs loaded may be out of date: the next load asks Jira again.
  let stale = false;

  const siteOf = (client) => `${client.deploymentType}|${client.baseUrl}`;
  const report = (next) => {
    state = next;
    onChange();
  };

  return {
    /** The state for a client's Jira site; null when nothing was loaded, or loading, for it. */
    getState(client) {
      return client && state?.site === siteOf(client) ? state : null;
    },

    /**
     * Loads the worklogs submitted since an instant, unless they're loaded, or loading, already.
     * @param {object} client - JiraClient (or a test double with baseUrl, deploymentType, and getSubmittedWorklogs())
     * @param {Date | number} since - historySince()
     */
    load(client, since) {
      const site = siteOf(client);
      const sinceTime = new Date(since).getTime();
      const covers = (part) => part?.site === site && part.since <= sinceTime;
      if (!stale && (request ? covers(request) : covers(loaded))) return;

      request?.controller.abort();
      stale = false;
      const current = { controller: new AbortController(), site, since: sinceTime };
      request = current;
      // The same site's worklogs stay shown while the new ones load; another site's go.
      const previous = loaded?.site === site ? loaded : null;
      loaded = previous;
      report({ site, status: 'loading', worklogs: previous?.worklogs ?? [], since: previous?.since ?? null, message: '' });

      Promise.resolve()
        .then(() => client.getSubmittedWorklogs(new Date(sinceTime), { signal: current.controller.signal }))
        .then((worklogs) => {
          if (request !== current || current.controller.signal.aborted) return;
          request = null;
          loaded = { site, since: sinceTime, worklogs: Array.isArray(worklogs) ? worklogs : [] };
          report({ site, status: 'ready', worklogs: loaded.worklogs, since: sinceTime, message: '' });
        }, (err) => {
          if (request !== current || current.controller.signal.aborted) return;
          request = null;
          logError(err);
          report({
            site, status: 'error', worklogs: previous?.worklogs ?? [], since: previous?.since ?? null,
            message: err?.message || "Couldn't retrieve your worklogs from Jira."
          });
        });
    },

    /** The worklogs loaded may be out of date: the next load() asks Jira again. */
    invalidate() {
      stale = true;
    },

    /** Cancels any load and forgets everything (no Jira site, or no access to it). */
    clear() {
      request?.controller.abort();
      request = null;
      loaded = null;
      state = null;
      stale = false;
    }
  };
}
