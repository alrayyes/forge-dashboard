<script lang="ts">
  // The "Pull request behavior" card: one text field, the Renovate rebase
  // label. The page owns the value, the save and the refusal, so this only
  // draws them and reports a blur or a key press.
  type Note = { text: string; kind: "" | "error" | "ok" };

  let {
    label = $bindable(),
    error,
    note,
    disabled,
    describedby,
    onsave,
    onkeydown,
  }: {
    label: string;
    error: string | undefined;
    note: Note;
    disabled: boolean;
    describedby: string;
    onsave: () => void;
    onkeydown: (e: KeyboardEvent) => void;
  } = $props();
</script>

<div class="card">
  <h2>Pull request behavior</h2>
  <p class="field-hint">
    release-please, Dependabot, and Renovate already keep their own pull
    requests current on their own schedule, so "Update branch" never shows on a
    PR any of them opened — Dependabot and Renovate get their own dedicated
    rebase actions instead.
  </p>
  <div class="field" id="renovate-rebase-label-field">
    <label for="renovate-rebase-label">Renovate rebase label</label>
    <input
      id="renovate-rebase-label"
      name="botRebaseLabel"
      type="text"
      autocomplete="off"
      placeholder="rebase"
      aria-invalid={error ? "true" : undefined}
      aria-describedby={describedby}
      {disabled}
      bind:value={label}
      onblur={onsave}
      {onkeydown}
    />
    <p class="pattern-error" id="renovate-rebase-label-error" hidden={!error}>
      {error}
    </p>
    <p
      class={`status${note.kind ? ` ${note.kind}` : ""}`}
      id="renovate-rebase-label-status"
      role="status"
      aria-live="polite"
    >
      {note.text}
    </p>
    <p class="field-hint" id="renovate-rebase-label-hint">
      Only used when a Renovate pull request's body has no rebase checkbox, so
      the button falls back to this label (Renovate's own
      <code>rebaseLabel</code> config option — genuinely per-repo configurable). Leave
      blank to use Renovate's own default, "rebase".
    </p>
  </div>
</div>
