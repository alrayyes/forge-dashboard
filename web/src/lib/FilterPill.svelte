<script module lang="ts">
  // The CI states a pill can wear, in the Main branches vocabulary that sets
  // the tone. A page maps its own states onto it.
  export type CiFilterStatus =
    | "failed"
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
  import { inRadioGroup } from "#lib/pill-radio.js";

  // The one pill every filter group draws (#4279): 32px high, outlined, tinted
  // with the accent when pressed, and a count in it. A group of these sits in a
  // FilterGroup, which labels it. `status` gives the pill the CI pill's glyph
  // and tone (#4221, #4246); without it the pill is plain. `pressed` is the
  // aria-pressed a toggle reads from, or the aria-checked of a radio in a
  // one-choice group (#8335). The count always follows the words (#8337), so a
  // pill reads "Failing 3" to the eye and the ear. `forge` leads the words with
  // that forge's mark, as decoration: the words name the pill (#8490).
  let {
    pressed,
    count,
    status,
    forge,
    class: className = "",
    children,
    ...rest
  }: {
    pressed: boolean;
    count?: number;
    status?: CiFilterStatus;
    forge?: string;
    children: Snippet;
  } & Omit<HTMLButtonAttributes, "aria-pressed" | "role"> = $props();

  const radio = inRadioGroup();
</script>

<button
  type="button"
  {...rest}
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
