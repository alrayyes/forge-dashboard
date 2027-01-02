<script module lang="ts">
  // The CI states a pill can wear, in the Main branches vocabulary that sets
  // the tone. A page maps its own states onto it.
  export type CiFilterStatus =
    | "failed"
    | "missed"
    | "passed"
    | "running"
    | "queued"
    | "cancelled"
    | "awaiting_approval"
    | "unknown"
    | "none";
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
  import { GLYPH_STATE } from "#lib/ci-filter-glyph.js";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import CheckGlyphs from "#lib/ui/CheckGlyphs.svelte";
  import { inRadioGroup } from "#lib/ui/pill-radio.js";
  import {
    ensureNoMatchReason,
    NO_MATCH_ID,
    NO_MATCH_REASON,
  } from "#lib/features/filters/offers.js";

  // The one pill every filter group draws (#4279): 32px high, outlined, tinted
  // with the accent when pressed, and a count in it. A group of these sits in a
  // FilterGroup, which labels it. `status` gives the pill the CI pill's glyph
  // and tone (#4221, #4246); without it the pill is plain. `pressed` is the
  // aria-pressed a toggle reads from, or the aria-checked of a radio in a
  // one-choice group (#8335). The count always follows the words (#8337), so a
  // pill reads "Failing 3" to the eye and the ear. `forge` leads the words with
  // that forge's mark, as decoration: the words name the pill (#8490). A pill
  // with nothing to show is `noMatch`: dimmed, with the reason, and still
  // pressable (#7363). There is no `disabled` (#8494).
  let {
    pressed,
    count,
    status,
    forge,
    noMatch = false,
    class: className = "",
    children,
    ...rest
  }: {
    pressed: boolean;
    count?: number;
    status?: CiFilterStatus;
    forge?: string;
    noMatch?: boolean;
    children: Snippet;
  } & Omit<
    HTMLButtonAttributes,
    "aria-pressed" | "role" | "disabled"
  > = $props();

  const radio = inRadioGroup();
  // Spread only while it applies, so the pages that mark their pills
  // themselves keep their marks.
  const emptyMarks = $derived(
    noMatch
      ? {
          "data-no-match": "true",
          "aria-describedby": NO_MATCH_ID,
          title: NO_MATCH_REASON,
        }
      : {},
  );
  $effect(() => {
    if (noMatch) ensureNoMatchReason(document);
  });
</script>

<button
  type="button"
  {...rest}
  {...emptyMarks}
  class="filter-pill {status ? 'ci-filter-pill' : ''} {className}"
  role={radio ? "radio" : undefined}
  aria-checked={radio ? pressed : undefined}
  aria-pressed={radio ? undefined : pressed}
  data-status={status}
>
  {#if status}<CheckGlyphs
      state={GLYPH_STATE[status]}
    />{/if}{#if forge}<ForgeMark {forge} alone />{/if}{@render children()}
  {#if count !== undefined}
    <span class="filter-pill-count">{count}</span>
  {/if}
</button>
