/**
 * The highlight on a worklog just saved: a soft green band behind its row and a check before its
 * summary, for 3 seconds in one motion: it brightens once, then fades away (options.css,
 * .is-just-saved).
 *
 * - createSavedHighlight(): which worklog is highlighted, by its stable ID, and since when. One at
 *   a time: a later save replaces it. No DOM.
 * - savedRowAttributes() and renderSavedIndicator(): what a row's renderer adds to the highlighted row.
 *
 * Rows are drawn again often (a list refresh, a reorder, the timer), so a row only says how long
 * the highlight has already shown (--saved-delay, a negative animation delay): a row drawn again
 * mid-way carries on where it was, instead of starting over.
 */

import { h, svg } from './dom.js';

/** How long the highlight takes to brighten to its deepest green, in milliseconds. */
export const SAVED_HIGHLIGHT_MS = 1000;

/** How long it then takes to fade away (options.css's saved-highlight animation lasts both). */
export const SAVED_FADE_MS = 2000;

/**
 * The page's highlighted worklog.
 *
 * @param {object} [options]
 * @param {() => number} [options.now=Date.now]
 * @param {(fn: () => void, ms: number) => unknown} [options.setTimer=setTimeout]
 * @param {(handle: unknown) => void} [options.clearTimer=clearTimeout]
 * @param {(previous: { kind: string, id: string }) => void} [options.onClear] - Called once a highlight
 *   is over (faded out) or replaced, to take it off the rows already drawn
 */
export function createSavedHighlight({ now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, onClear } = {}) {
  let current = null;
  let timer = null;

  const clear = () => {
    clearTimer(timer);
    timer = null;
    const previous = current;
    current = null;
    if (previous) onClear?.({ kind: previous.kind, id: previous.id });
  };

  return {
    /**
     * Highlights a worklog that was just saved, replacing any other. Only call it once the save
     * is confirmed.
     * @param {'worklog' | 'pending'} kind - A Jira worklog in the selected day's list, or a pending
     *   worklog in the Worklog Queue
     * @param {string | number} id - Its stable ID (never its position)
     */
    show(kind, id) {
      clear();
      current = { kind, id: String(id), at: now() };
      timer = setTimer(clear, SAVED_HIGHLIGHT_MS + SAVED_FADE_MS);
    },

    /**
     * The highlighted worklog of a kind, for a render, or null.
     * @param {'worklog' | 'pending'} kind
     * @returns {{ id: string, elapsedMs: number } | null}
     */
    get(kind) {
      if (!current || current.kind !== kind) return null;
      return { id: current.id, elapsedMs: Math.max(0, now() - current.at) };
    },

    /** Ends the highlight at once (nothing to show any more). */
    clear
  };
}

/**
 * The class and animation delay of a row, when it's the highlighted worklog.
 * @param {string | number} id - The row's worklog ID
 * @param {{ id: string, elapsedMs: number } | null | undefined} justSaved - createSavedHighlight().get()
 * @returns {{ highlighted: boolean, style?: string }}
 */
export function savedRowAttributes(id, justSaved) {
  if (!justSaved || String(id) !== justSaved.id) return { highlighted: false };
  return { highlighted: true, style: `--saved-delay: -${Math.round(justSaved.elapsedMs)}ms` };
}

/**
 * The check before the highlighted row's summary. Decorative: the toast says what was saved.
 * @returns {HTMLElement}
 */
export function renderSavedIndicator() {
  return h('span', { class: 'saved-indicator', 'aria-hidden': 'true' },
    svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '3', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', focusable: 'false' },
      svg('polyline', { points: '20 6 9 17 4 12' })));
}

/**
 * Takes the highlight off the rows already drawn under `root`, once it's over or replaced.
 * @param {ParentNode} root
 */
export function clearSavedRows(root) {
  for (const row of root.querySelectorAll('.is-just-saved')) {
    row.classList.remove('is-just-saved');
    row.removeAttribute('style');
    row.querySelector('.saved-indicator')?.remove();
  }
}
