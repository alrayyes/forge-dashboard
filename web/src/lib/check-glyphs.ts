// The glyphs a CI state or outcome is drawn with (#1473, #1563): the same
// shapes as the pull request row's CI slot, so a status reads the same on
// every page. Static markup, never built from forge data. The class names
// (`check-glyph check-glyph-<name>`) are painted by CheckGlyphs.svelte, which
// owns the outline, the spinning arc and the still clock for
// prefers-reduced-motion. A container sets only the size and the colour.

export type CheckGlyph = { name: string; body: string };

const RING = '<circle cx="8" cy="8" r="6.25"/>';
const X = '<path d="m5.8 5.8 4.4 4.4m0-4.4-4.4 4.4"/>';
const CROSS = `${RING}${X}`;
// Three quarters of the ring: the running arc.
const ARC = 'M8 1.75a6.25 6.25 0 1 1-6.25 6.25';

const SAND =
  '<path d="M5.8 4.6h4.4M5.8 11.4h4.4M6.2 4.6c0 2 3.6 2 3.6 3.4' +
  's-3.6 1.4-3.6 3.4M9.8 4.6c0 2-3.6 2-3.6 3.4s3.6 1.4 3.6 3.4"/>';
const HOURGLASS = `<circle cx="8" cy="8" r="6.25" stroke-dasharray="2 2"/>${SAND}`;

// Queued with a job already passed (#9047): the hourglass inside the turning
// arc, in place of the dashed ring.
const QUEUED_STARTED = `<path class="check-glyph-spin" d="${ARC}"/>${SAND}`;

const QUESTION: CheckGlyph[] = [
  {
    name: 'question',
    body: `${RING}<path d="M6.3 6.4c0-1 .8-1.6 1.7-1.6s1.7.6 1.7 1.5c0 1.2-1.7 1.3-1.7 2.6M8 10.9v.1"/>`,
  },
];

// Running carries both glyphs: the arc spins, the clock stays still when the
// visitor asks for less motion.
export const CHECK_GLYPHS: Record<string, CheckGlyph[]> = {
  success: [
    { name: 'check', body: `${RING}<path d="m5.3 8.2 1.9 1.9 3.5-3.9"/>` },
  ],
  failure: [{ name: 'cross', body: CROSS }],
  timed_out: [{ name: 'cross', body: CROSS }],
  running: [
    { name: 'arc', body: `<path d="${ARC}"/>` },
    { name: 'clock', body: `${RING}<path d="M8 4.6V8l2.3 1.4"/>` },
  ],
  // A failure with checks still going (#8599): one icon, the cross still inside
  // the arc. CheckGlyphs.svelte turns the arc alone, and holds it still for
  // reduced motion, where its gap tells it from a finished failure's ring.
  failing: [
    {
      name: 'failing',
      body: `<path class="check-glyph-spin" d="${ARC}"/>${X}`,
    },
  ],
  queued: [{ name: 'hourglass', body: HOURGLASS }],
  queued_started: [{ name: 'hourglass-turning', body: QUEUED_STARTED }],
  awaiting_approval: [
    { name: 'pause', body: `${RING}<path d="M6.4 5.6v4.8M9.6 5.6v4.8"/>` },
  ],
  not_reported: [{ name: 'hourglass', body: HOURGLASS }],
  // A dashed ring with nothing in it: the job was never started.
  not_started: [
    {
      name: 'dashed',
      body: '<circle cx="8" cy="8" r="6.25" stroke-dasharray="2 2"/>',
    },
  ],
  unknown: QUESTION,
  question: QUESTION,
  skipped: [{ name: 'slash', body: `${RING}<path d="m3.6 3.6 8.8 8.8"/>` }],
  cancelled: [
    {
      name: 'stop',
      body: `${RING}<rect x="5.6" y="5.6" width="4.8" height="4.8" rx=".8"/>`,
    },
  ],
};

// The glyph of a merged pull request (#4406): a ring with the two nodes of a
// merge, a branch joined to the line it lands on. It is a pull request state,
// not a check result, so it has no CHECK_GLYPHS key. Drawn in the ring-and-
// stroke style above and always `aria-hidden`: the word "Merged" is the name.
export const MERGE_GLYPH =
  `${RING}<circle cx="6" cy="5.4" r="1"/><circle cx="6" cy="10.6" r="1"/>` +
  '<circle cx="10.2" cy="8.6" r="1"/>' +
  '<path d="M6 6.4v3.2M6 6.4c0 1.4 1.2 2.2 3.2 2.2"/>';

const SVG_NS = 'http://www.w3.org/2000/svg';

// The merge glyph as a node, for the row's badge. Static markup, never built
// from forge data.
export function mergeGlyphElement(): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'merged-glyph');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.innerHTML = MERGE_GLYPH;

  return svg;
}
