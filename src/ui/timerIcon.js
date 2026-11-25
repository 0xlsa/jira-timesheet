/**
 * The timer buttons' icons, shared by My Work's Issues rows and header (src/ui/weekView.js), the
 * Log work panel (src/ui/worklogEditor.js), and the Worklog Queue's Pending rows
 * (src/ui/pendingWorklogs.js).
 */

import { svg } from './dom.js';

const ICON_STROKE = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' };
const buttonIcon = (...shapes) => svg('svg', {
  class: 'icon', ...ICON_STROKE, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'
}, ...shapes);

/**
 * A timer button's icon: 'play' (start or resume), 'pause', or 'stop' (a square). For the Log work
 * panel, `true` is stop and `false` play.
 * @param {'play' | 'pause' | 'stop' | boolean} kind
 * @returns {SVGElement}
 */
export function renderTimerIcon(kind) {
  if (kind === true || kind === 'stop') return buttonIcon(svg('rect', { x: '6', y: '6', width: '12', height: '12', rx: '1' }));
  if (kind === 'pause') {
    return buttonIcon(
      svg('rect', { x: '6', y: '5', width: '4', height: '14', rx: '1' }),
      svg('rect', { x: '14', y: '5', width: '4', height: '14', rx: '1' }));
  }
  return buttonIcon(svg('polygon', { points: '7 4 20 12 7 20 7 4' }));
}
