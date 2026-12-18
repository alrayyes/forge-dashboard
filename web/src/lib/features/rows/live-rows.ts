// What the board does when a live update lands, apart from drawing it: marks
// what changed (#7896) and plays rows entering, leaving and moving (#7897).
// One per list, so each keeps its own motion in flight.

import { markLanded } from './change-cue.js';
import { createRowMotion } from './row-motion.js';

export function createLiveRows() {
  const motion = createRowMotion();
  return {
    pulls: { cue: markLanded, glide: motion.pulls },
    issues: { cue: markLanded, glide: motion.issues },
  };
}
