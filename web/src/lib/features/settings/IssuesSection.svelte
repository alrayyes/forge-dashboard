<script lang="ts">
  // The "Issues" card: the Dependency Dashboard switch and the ignored title
  // patterns. The page owns the values, the saves and the counting, so this
  // only draws them and reports a change, an add or a remove.
  import { tokenizeRegex } from "#lib/features/settings/regex-tokens.js";
  import {
    ignoredCountLabel,
    MAX_IGNORED_TITLES,
    MAX_PATTERN_LENGTH,
  } from "#lib/features/settings/issue-settings.js";

  type Note = { text: string; kind: "" | "error" | "ok" };

  let {
    checked,
    titles,
    counts,
    saved,
    pending,
    draft = $bindable(),
    error,
    note,
    disabled,
    onhidechange,
    onadd,
    onremove,
    onpatternkeydown,
  }: {
    checked: boolean;
    titles: string[];
    counts: Map<string, number | null> | null;
    saved: Set<string>;
    pending: boolean;
    draft: string;
    error: string;
    note: Note;
    disabled: boolean;
    onhidechange: (checked: boolean) => void;
    onadd: () => void;
    onremove: (pattern: string) => void;
    onpatternkeydown: (e: KeyboardEvent) => void;
  } = $props();
</script>

<div class="card" id="issue-settings">
  <h2>Issues</h2>
  <p class="field-hint">
    These apply to every issue list and total: the Issues page, Insights and the
    count in the navigation. Each change is saved as soon as you make it.
  </p>
  <p class="field-hint" id="pill-style-hint">
    Pull request pills on an issue say how it is linked. A pill that starts with
    closes means the pull request closes the issue when it merges. One that
    starts with refs only references the issue and does not close it. The
    pop-up's Related band says which in the row's label.
  </p>
  <label class="check-row">
    <input
      type="checkbox"
      name="hideDependencyDashboard"
      {checked}
      {disabled}
      onchange={(e) => onhidechange(e.currentTarget.checked)}
    />
    Hide the Dependency Dashboard issue
  </label>

  <h3 id="ignored-titles-heading">Ignored issue titles</h3>
  <p class="field-hint" id="ignored-titles-hint">
    An issue whose title matches any of these patterns is left out. A pattern
    matches anywhere in the title and ignores case, so
    <code>^Weekly report</code> ignores every title that starts with those
    words. The server checks the patterns with its own syntax (RE2), which has
    no lookahead and no backreferences. Up to {MAX_IGNORED_TITLES}
    patterns of {MAX_PATTERN_LENGTH}
    characters each. The filter box on the Issues page uses a different engine.
  </p>
  <ul
    class="entry-list"
    id="ignored-titles"
    aria-labelledby="ignored-titles-heading"
  >
    {#each titles as pattern, i (pattern)}
      {const countText = $derived(
        counts === null
          ? ""
          : ignoredCountLabel(counts.get(pattern), saved.has(pattern), pending),
      )}
      <li>
        <span class="pattern-text">
          <code>
            {#each tokenizeRegex(pattern) as token}<span
                class={`rx-${token.kind}`}
              >
                {token.text}
              </span>{/each}
          </code>
          {#if countText}
            <span class="pattern-count" id={`ignored-count-${i}`}>
              {countText}
            </span>
          {/if}
        </span>
        <button
          class="btn-remove"
          type="button"
          {disabled}
          aria-label={`Remove ${pattern}`}
          aria-describedby={countText ? `ignored-count-${i}` : undefined}
          onclick={() => onremove(pattern)}
        >
          Remove
        </button>
      </li>
    {/each}
  </ul>
  <p
    class="empty-state"
    id="ignored-titles-empty"
    hidden={disabled || titles.length > 0}
  >
    No titles are ignored. Add a pattern to leave matching issues out.
  </p>
  <div class="field" id="ignored-pattern-field">
    <label for="ignored-pattern">Pattern</label>
    <div class="pattern-row">
      <input
        id="ignored-pattern"
        name="ignoredTitles"
        type="text"
        autocomplete="off"
        spellcheck="false"
        placeholder="^Weekly report"
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error
          ? "ignored-titles-hint ignored-titles-error"
          : "ignored-titles-hint"}
        bind:value={draft}
        onkeydown={onpatternkeydown}
      />
      <button type="button" class="btn" {disabled} onclick={onadd}>
        Add
      </button>
    </div>
    <p class="pattern-error" id="ignored-titles-error" hidden={!error}>
      {error}
    </p>
  </div>
  <p
    class={`status${note.kind ? ` ${note.kind}` : ""}`}
    id="issues-status"
    role="status"
    aria-live="polite"
  >
    {note.text}
  </p>
</div>
