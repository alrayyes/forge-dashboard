<script lang="ts">
  import { createMarkFlash } from "#lib/ui/mark-flash.js";
  import { textMarks } from "#lib/ui/search-marks.js";
  import Marked from "#lib/ui/Marked.svelte";

  // An editable combobox that picks one name from a list (the W3C APG "list
  // autocomplete with manual selection" pattern, #7570). Typing only narrows
  // the list: `value` changes when a listed name is chosen, so a partial name
  // is never handed on. Leaving the box puts the chosen name back.
  let {
    labelledby,
    id,
    options,
    value,
    inline = false,
    counts,
    leftOut = [],
    onchange,
  }: {
    labelledby: string;
    id: string;
    options: string[];
    value: string;
    // In the flow of its container (a phone's sheet) instead of floating.
    inline?: boolean;
    // How many events each listed name matches with the other filters on, by
    // the name as listed. Without it the list shows no counts.
    counts?: Record<string, number>;
    // Names the list leaves out because they match nothing with the other
    // filters: counted in its last line, and named when typed.
    leftOut?: string[];
    onchange: (value: string) => void;
  } = $props();

  let text = $state("");
  let typed = $state(false);
  let open = $state(false);
  let active = $state(-1);
  let input = $state<HTMLInputElement>();
  const flashMarks = createMarkFlash();

  // A repository's name is the same in any case, so find the chosen one that way.
  const ruledOut = $derived.by(() => {
    if (!value || !counts) return false;
    const key = value.toLowerCase();
    return !Object.entries(counts).some(
      ([n, c]) => n.toLowerCase() === key && c > 0,
    );
  });
  const shown = $derived(typed ? text : value);
  const needle = $derived(typed ? text.trim() : "");
  // One function both narrows the list and marks what it narrowed by.
  const matching = (name: string) => textMarks(name, needle).length > 0;
  const matches = $derived(options.filter((o) => !needle || matching(o)));
  // A `#number` is not a repository, so it narrows to nothing.
  const typedLeftOut = $derived(needle ? leftOut.find(matching) : undefined);

  function choose(name: string) {
    typed = false;
    open = false;
    active = -1;
    if (name !== value) onchange(name);
  }

  function settle() {
    typed = false;
    open = false;
    active = -1;
  }

  function move(key: string) {
    if (!open) {
      open = true;
      active = key === "ArrowDown" ? 0 : matches.length - 1;
      return;
    }
    const n = matches.length;
    if (n === 0) return;
    active = key === "ArrowDown" ? (active + 1) % n : (active - 1 + n) % n;
  }

  // Enter picks the highlighted name, or the one the text spells out whole.
  function pick(): boolean {
    const name =
      open && matches[active]
        ? matches[active]
        : typed
          ? options.find((o) => o.toLowerCase() === text.trim().toLowerCase())
          : undefined;
    if (name) choose(name);
    return name !== undefined;
  }

  function onkeydown(e: KeyboardEvent) {
    const arrow = e.key === "ArrowDown" || e.key === "ArrowUp";
    if (arrow) move(e.key);
    else if (e.key === "Enter" && !pick()) return;
    else if (e.key === "Escape" && open) settle();
    else return;
    e.preventDefault();
  }
</script>

<div class={["repo-combobox", { inline }]}>
  <div class={["field", { ruled: ruledOut && !typed }]}>
    <input
      bind:this={input}
      {id}
      type="text"
      class="filter-field"
      role="combobox"
      autocomplete="off"
      spellcheck="false"
      placeholder="Any repository"
      aria-labelledby={labelledby}
      aria-describedby={ruledOut && !typed ? `${id}-ruled-out` : undefined}
      aria-autocomplete="list"
      aria-expanded={open && matches.length > 0}
      aria-controls="{id}-list"
      aria-activedescendant={open && active >= 0
        ? `${id}-opt-${active}`
        : undefined}
      value={shown}
      oninput={(e) => {
        text = e.currentTarget.value;
        typed = true;
        open = true;
        active = -1;
        flashMarks();
      }}
      onfocus={() => {
        open = true;
      }}
      onclick={() => {
        open = true;
      }}
      onblur={settle}
      {onkeydown}
    />
    {#if value && !typed}
      <button
        type="button"
        class="search-clear"
        aria-label="Clear Target"
        onmousedown={(e) => e.preventDefault()}
        onclick={() => {
          choose("");
          input?.focus();
        }}
      >
        <svg
          viewBox="0 0 16 16"
          width="14"
          height="14"
          aria-hidden="true"
          focusable="false"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
        >
          <path d="m4 4 8 8M12 4l-8 8" />
        </svg>
      </button>
    {/if}
  </div>
  <!-- With no match the list is empty and hidden, since a listbox with no
       option trips axe's aria-required-children; the message sits beside it. -->
  <ul
    id="{id}-list"
    role="listbox"
    aria-labelledby={labelledby}
    hidden={!open || matches.length === 0}
  >
    {#each matches as name, i (name)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li
        id="{id}-opt-{i}"
        role="option"
        aria-selected={active >= 0 ? i === active : name === value}
        class={{ active: i === active }}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => choose(name)}
      >
        <span class="name">
          <Marked text={name} ranges={textMarks(name, needle)} />
        </span>
        {#if counts}
          <span class="count">{counts[name] || "matches nothing"}</span>
        {/if}
      </li>
    {/each}
    {#if leftOut.length > 0 && !needle}
      <li class="none more" role="presentation">
        {`${leftOut.length} more ${leftOut.length === 1 ? "repository has" : "repositories have"} nothing with the other filters`}
      </li>
    {/if}
  </ul>
  <p class={["none", { quiet: !open || matches.length > 0 }]} role="status">
    {open && matches.length === 0
      ? typedLeftOut
        ? `${typedLeftOut} has nothing with the other filters`
        : "No repository matches"
      : ""}
  </p>
  {#if ruledOut && !typed}
    <p class="ruled-out" id="{id}-ruled-out">matches nothing</p>
  {/if}
</div>

<style>
  .repo-combobox {
    position: relative;
    flex: 1 1 18rem;
    max-width: 28rem;
    min-width: 0;
  }
  .field {
    position: relative;
  }
  /* Size, radius, type and edge are the shared .filter-field; only the room
     for the clear button is this box's own. */
  input {
    width: 100%;
    padding-inline-end: 32px;
  }
  @media (width <= 760px) {
    input {
      padding-inline-end: 44px;
    }
  }
  ul {
    z-index: 5;
    position: absolute;
    inset-inline: 0;
    margin: 4px 0 0;
    padding: 4px;
    max-height: 14rem;
    overflow-y: auto;
    list-style: none;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 6px 18px rgb(0 0 0 / 14%);
  }
  ul[hidden] {
    display: none;
  }
  .inline ul {
    position: static;
    box-shadow: none;
  }
  li {
    display: flex;
    align-items: center;
    min-height: var(--tap, 44px);
    padding: 0 10px;
    border-radius: 6px;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .name {
    flex: 1;
    min-width: 0;
  }
  .count {
    padding-inline-start: 12px;
    font-size: 0.8125rem;
    font-style: normal;
    font-variant-numeric: tabular-nums;
    color: var(--ink-2);
  }
  li.more {
    margin-top: 4px;
    font-size: 0.8125rem;
    border-top: 1px solid var(--border);
    border-radius: 0;
  }
  /* Chosen, and ruled out by the other filters: the dashed edge and the words
     every such choice wears. */
  .ruled input {
    padding-inline-end: 10rem;
    color: var(--accent-text);
    background: var(--accent-tint);
    border: 1px dashed var(--accent);
  }
  .ruled-out {
    position: absolute;
    top: 0;
    inset-inline-end: var(--tap, 44px);
    margin: 0;
    line-height: var(--tap, 44px);
    font-size: 0.75rem;
    font-style: italic;
    color: var(--accent-text);
    pointer-events: none;
  }
  li[aria-selected="true"] {
    font-weight: 600;
  }
  li.active,
  li:hover {
    background: var(--accent-tint);
  }
  .none {
    z-index: 5;
    position: absolute;
    inset-inline: 0;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    min-height: var(--tap, 44px);
    margin: 4px 0 0;
    padding: 4px 14px;
    color: var(--ink-2);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 6px 18px rgb(0 0 0 / 14%);
  }
  .none.quiet {
    position: absolute;
    width: 1px;
    height: 1px;
    min-height: 0;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    border: 0;
    box-shadow: none;
  }
  .inline .none {
    position: static;
    box-shadow: none;
  }
</style>
