<!--
@component
One dated line with its own word, "updated 6m ago": the age in a `<time>` that
holds the exact value, and a tip with the exact times. The tip shows on hover
and on keyboard focus, and Escape hides it for as long as the pointer or the
focus stays (WCAG 1.4.13: dismissible, hoverable, persistent). The line is
focusable so a keyboard reader gets the tip, and it is described by it, so the
visible words stay the whole accessible name (WCAG 2.5.3). The tip has no
`role="tooltip"` on purpose: every row carries one, and specs and readers that
look for a row's tooltip mean the pills' own.
-->
<script lang="ts">
  import { keepTipInside } from "../tip-shift.js";
  import { touchTip } from "../touch-tip.js";

  interface Props {
    /** "updated", "opened", "finished": what the time is. */
    word: string;
    /** The exact time, for `datetime`. */
    iso: string;
    /** The age, in the page's own words. */
    age: string;
    /** The exact times, one per line. */
    tip: string;
    /** Plain text after the age, inside the same line: " (ran 4m 12s)". */
    after?: string;
  }

  let { word, iso, age, tip, after = "" }: Props = $props();

  const uid = $props.id();
  const tipId = `when-tip-${uid}`;

  let hovered = $state(false);
  let focused = $state(false);
  // Opened by a finger: touch-tip.ts closes it after a few seconds (#8308).
  let touched = $state(false);
  let dismissed = $state(false);
  const shown = $derived((hovered || focused || touched) && !dismissed);
  // A tap is followed by emulated mouse events that no mouseleave undoes, so a
  // hover only counts when the last pointer was not a finger.
  let finger = false;
  let tipBox = $state<HTMLElement>();

  // The year makes the times of an older item wider, and the board clips what
  // spills past it (#9286), so each showing is measured.
  $effect(() => {
    // Read so that new words are measured again.
    void tip;
    if (shown && tipBox) keepTipInside(tipBox);
  });

  function leave() {
    // A new visit asks for the tip again.
    if (!hovered && !focused) dismissed = false;
  }

  function dismiss(event: KeyboardEvent) {
    if (event.key !== "Escape" || !shown) return;
    dismissed = true;
    // Escape closes the dialog the line may sit in; this press only closes the tip.
    event.preventDefault();
    event.stopPropagation();
  }

  // A hover has no focus to carry the key, so Escape is listened for on the
  // window for as long as the tip is up.
  $effect(() => {
    if (!shown) return;
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  });
</script>

<!-- Focusable on purpose: the tip has to be reachable without a pointer
(WCAG 1.4.13), and the element has no action of its own. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_static_element_interactions -->
<span
  class="when-tip-host"
  tabindex="0"
  aria-describedby={tipId}
  data-tip-shown={shown ? "" : undefined}
  onpointerover={(e) => (finger = e.pointerType !== "mouse")}
  onpointerdown={(e) => (finger = e.pointerType !== "mouse")}
  onmouseenter={() => (hovered = !finger)}
  {@attach (host) =>
    touchTip(host, {
      show() {
        dismissed = false;
        touched = true;
      },
      hide() {
        touched = false;
      },
    })}
  onmouseleave={() => {
    hovered = false;
    leave();
  }}
  onfocus={(e) => {
    // Decided as focus lands: a key pressed later makes any focused element
    // :focus-visible, which would show a tip nobody asked for.
    focused = e.currentTarget.matches(":focus-visible");
  }}
  onblur={() => {
    focused = false;
    leave();
  }}
  onkeydown={dismiss}
>
  <span class="when-word">{word}</span>{" "}<time datetime={iso}>
    {age}
  </time>{after}<span class="pill-tip when-tip" id={tipId} bind:this={tipBox}>
    {tip}
  </span>
</span>

<style>
  :global(.when-tip-host) {
    position: relative;
    /* Above .title::after's stretched overlay, as the other small controls. */
    z-index: 1;
    display: inline-block;
    max-width: 100%;
    border-radius: 4px;
  }
  :global(.when-tip-host:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  /* The tip is a child of the host, so the pointer can move onto it without
     the host losing its hover. */
  :global(.when-tip-host[data-tip-shown] > .when-tip) {
    display: block;
    pointer-events: auto;
  }
  /* The tip opens upward. The board clips what spills past its edge, and the
     last row of a list sits on that edge, so a tip below it was cut off. */
  :global(.when-tip-host > .when-tip) {
    top: auto;
    bottom: calc(100% + 6px);
  }
  /* A bridge over that gap: a pointer moved slowly from the date to its tip
     would lose the hover inside it (#9293). It is the gap and the tip's
     border. */
  :global(.when-tip-host > .when-tip::after) {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    top: 100%;
    height: 8px;
  }
  /* The tip can reach into the row above, whose author link has the same
     z-index and comes later in the page, so it would sit on top of the tip
     and take the pointer. Lift the host while its tip is open. The first
     row's tip also reaches up under the sticky card header (z-index 5), so
     the lift clears that too (#6350). */
  :global(.when-tip-host[data-tip-shown]) {
    z-index: 6;
  }
</style>
