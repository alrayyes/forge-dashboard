<!--
@component
The "Run a workflow" form inside the pipeline checks dialog: a body and a
footer for the dialog's own header. The server says which workflows exist and
what each asks for, and the forge checks what is sent.
-->
<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import ExternalLinkIcon from "#lib/ui/ExternalLinkIcon.svelte";
  import {
    readWorkflows,
    type RunnableWorkflow,
    type WorkflowInput,
    type Workflows,
  } from "#lib/run-workflow.js";
  import {
    inputProblems,
    keepValues,
    refusalText,
    requestInputs,
    startRun,
    startValues,
    type Values,
  } from "#lib/run-workflow-form.js";

  let {
    forge,
    fullName,
    forgeName,
    startRef,
    initial,
    chosen,
    locked = false,
    oncancel,
    onstarted,
    onsend,
  }: {
    forge: string;
    fullName: string;
    forgeName: string;
    // The branch the dialog is about, or "" when it has none of this
    // repository's.
    startRef: string;
    initial: Workflows;
    // The workflow file to start on; the first one when left out.
    chosen?: string;
    // Whether `chosen` is the only workflow this form may start.
    locked?: boolean;
    oncancel: () => void;
    onstarted: (workflowName: string, ref: string) => void;
    // Told as the run is sent, and then what the forge answered: nothing when
    // it took it. It hears even when the form is gone by then.
    onsend?: (workflowName: string, ref: string) => (error?: string) => void;
  } = $props();

  // The form is a draft of what it opened with: a later read replaces the list.
  // svelte-ignore state_referenced_locally
  let workflows = $state.raw<RunnableWorkflow[]>(initial.workflows);
  // svelte-ignore state_referenced_locally
  let ref = $state(startRef);
  // svelte-ignore state_referenced_locally
  let listRef = startRef;
  // svelte-ignore state_referenced_locally
  const first =
    initial.workflows.find((w) => w.file === chosen) ?? initial.workflows[0];
  let file = $state(first?.file ?? "");
  let values = $state<Values>(startValues(first?.inputs ?? []));
  // Apart, because an input may be named "ref" or "workflow" too.
  let fields = $state<{ workflow?: string; ref?: string }>({});
  let problems = $state<Values>({});
  let failure = $state("");
  let starting = $state(false);
  let reading = $state(false);
  let form: HTMLFormElement | undefined;
  let reads = 0;
  let pending: Promise<void> | null = null;
  let gone = false;
  // Read once: an answer belongs to the opening of the dialog that asked.
  // svelte-ignore state_referenced_locally
  const report = onstarted;

  const selected = $derived(workflows.find((w) => w.file === file));

  function choose(next: string) {
    file = next;
    values = startValues(workflows.find((w) => w.file === next)?.inputs ?? []);
    fields = {};
    problems = {};
    failure = "";
  }

  async function read(at: string) {
    const mine = ++reads;
    reading = true;
    failure = "";
    try {
      const answer = await readWorkflows(forge, fullName, at);
      if (mine !== reads) return;
      listRef = at;
      workflows = answer.workflows;
      const next =
        workflows.find((w) => w.file === file) ??
        (locked ? undefined : workflows[0]);
      fields = {};
      problems = {};
      // A locked form keeps its choice and what was typed for another branch.
      if (!next && locked) {
        failure = `${first?.name} can’t be run by hand on ${at}.`;
        return;
      }
      file = next?.file ?? "";
      values = keepValues(next?.inputs ?? [], values);
      if (!next)
        failure = `No workflow on ${at} can be run by hand. The branch or tag may not exist.`;
    } catch (err) {
      if (mine === reads)
        failure = `Couldn't read the workflows on ${at}. ${(err as Error).message}`;
    } finally {
      if (mine === reads) reading = false;
    }
  }

  // Reads the inputs again when the branch or tag changed: each one declares
  // its own.
  function follow(): Promise<void> {
    const at = ref.trim();
    if (at && at !== listRef && !pending)
      pending = read(at).finally(() => {
        pending = null;
      });
    return pending ?? Promise.resolve();
  }

  const asked = () => JSON.stringify([file, selected?.inputs]);

  async function showProblems(own: typeof fields, inputs: Values = {}) {
    fields = own;
    problems = inputs;
    await tick();
    form?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (starting) return;
    const before = asked();
    starting = true;
    try {
      await follow();
      // Cancelled or closed while the branch was read.
      if (gone) return;
      // A branch that asks for something else is shown before it is run.
      if (before !== asked() || !selected) return;
      if (ref.trim() && ref.trim() !== listRef) return;
      await run(selected, ref.trim());
    } finally {
      starting = false;
    }
  }

  async function run(workflow: RunnableWorkflow, at: string) {
    failure = "";
    const found = inputProblems(workflow.inputs, values);
    const own = at ? {} : { ref: "Enter a branch or tag" };
    await showProblems(own, found);
    if (!at || Object.keys(found).length) return;
    const answered = onsend?.(workflow.name, at);
    const result = await startRun({
      forge,
      fullName,
      workflow: workflow.file,
      ref: at,
      inputs: requestInputs(workflow.inputs, values),
    });
    answered?.(
      result.ok
        ? undefined
        : result.field
          ? result.message
          : refusalText(result, forgeName),
    );
    if (result.ok) return report(workflow.name, at);
    if (result.field === "ref" || result.field === "workflow")
      return showProblems({ [result.field]: result.message });
    failure = refusalText(result, forgeName);
  }

  function describedBy(input: WorkflowInput, id: string): string | undefined {
    return (
      [
        input.description ? `${id}-hint` : "",
        problems[input.name] ? `${id}-error` : "",
      ]
        .filter(Boolean)
        .join(" ") || undefined
    );
  }

  onDestroy(() => (gone = true));

  // The first field takes the focus the button that opened the form had.
  onMount(() => form?.querySelector<HTMLElement>("select, input")?.focus());
</script>

{#snippet error(message: string | undefined, id: string)}
  {#if message}
    <p class="workflow-error" id="{id}-error">{message}</p>
  {/if}
{/snippet}

{#snippet caption(input: WorkflowInput)}
  <span class="workflow-name">{input.name}</span>
  {#if !input.required}<span class="workflow-optional">(optional)</span>{/if}
{/snippet}

{#snippet hint(input: WorkflowInput, id: string)}
  {#if input.description}
    <p class="workflow-hint" id="{id}-hint">{input.description}</p>
  {/if}
{/snippet}

<div class="pipeline-dialog-body">
  <form id="run-workflow-form" novalidate onsubmit={submit} bind:this={form}>
    <div class="workflow-field">
      {#if workflows.length > 1 && !locked}
        <label class="workflow-name" for="run-workflow">Workflow</label>
        <select
          id="run-workflow"
          class="workflow-control"
          value={file}
          aria-invalid={fields.workflow ? "true" : undefined}
          aria-describedby={fields.workflow ? "run-workflow-error" : undefined}
          onchange={(e) => choose(e.currentTarget.value)}
        >
          {#each workflows as workflow (workflow.file)}
            <option value={workflow.file}>{workflow.name}</option>
          {/each}
        </select>
      {:else if selected}
        <span class="workflow-name">Workflow</span>
        <span>{selected.name}</span>
      {/if}
      {@render error(fields.workflow, "run-workflow")}
    </div>
    <div class="workflow-field">
      <label class="workflow-name" for="run-ref">Branch or tag</label>
      <input
        id="run-ref"
        class="workflow-control"
        type="text"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        aria-required="true"
        aria-invalid={fields.ref ? "true" : undefined}
        aria-describedby={fields.ref ? "run-ref-error" : undefined}
        bind:value={ref}
        oninput={() => delete fields.ref}
        onchange={() => void follow()}
      />
      {@render error(fields.ref, "run-ref")}
    </div>
    {#if selected}
      <h3 class="workflow-asks">
        {selected.inputs.length
          ? `What ${selected.name} asks for`
          : `${selected.name} asks for nothing else`}
      </h3>
      {#each selected.inputs as input, i (`${selected.file}/${input.name}`)}
        {const id = $derived(`run-input-${i}`)}
        {#if input.type === "boolean"}
          <div class="workflow-check">
            <input
              {id}
              type="checkbox"
              aria-describedby={describedBy(input, id)}
              checked={values[input.name] === "true"}
              onchange={(e) =>
                (values[input.name] = String(e.currentTarget.checked))}
            />
            <div>
              <label class="workflow-name" for={id}>{input.name}</label>
              {@render hint(input, id)}
            </div>
          </div>
        {:else}
          <div class="workflow-field">
            <label for={id}>{@render caption(input)}</label>
            {@render hint(input, id)}
            {#if input.type === "choice"}
              <select
                {id}
                class="workflow-control"
                aria-required={input.required}
                aria-invalid={problems[input.name] ? "true" : undefined}
                aria-describedby={describedBy(input, id)}
                bind:value={values[input.name]}
                onchange={() => delete problems[input.name]}
              >
                {#if !input.default}
                  <option value="">Choose one</option>
                {/if}
                {#each input.options ?? [] as option (option)}
                  <option value={option}>{option}</option>
                {/each}
              </select>
            {:else}
              <input
                {id}
                class="workflow-control"
                type="text"
                inputmode={input.type === "number" ? "decimal" : undefined}
                autocomplete="off"
                aria-required={input.required}
                aria-invalid={problems[input.name] ? "true" : undefined}
                aria-describedby={describedBy(input, id)}
                bind:value={values[input.name]}
                oninput={() => delete problems[input.name]}
              />
            {/if}
            {@render error(problems[input.name], id)}
          </div>
        {/if}
      {/each}
      <a
        class="workflow-link"
        href={selected.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Open {selected.name} on {forgeName} (opens in a new tab)"
      >
        Open {selected.name} on {forgeName}<ExternalLinkIcon />
      </a>
    {/if}
  </form>
</div>
<div class="pipeline-dialog-footer">
  <!-- Kept on the page, so a failure that arrives in it is announced. -->
  <div role="alert">
    {#if failure}<p class="workflow-failure">{failure}</p>{/if}
  </div>
  <div class="workflow-actions">
    <button
      type="submit"
      form="run-workflow-form"
      class="workflow-button workflow-submit"
      aria-disabled={starting || reading || !selected}
    >
      {starting ? "Starting…" : "Run workflow"}
    </button>
    <button type="button" class="workflow-button" onclick={oncancel}>
      Cancel
    </button>
  </div>
</div>

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 14px;
    font-size: 0.8125rem;
  }
  .workflow-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .workflow-name {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .workflow-optional {
    color: var(--ink-3);
  }
  .workflow-hint,
  .workflow-error,
  .workflow-failure {
    margin: 0;
    font-size: 0.78125rem;
    overflow-wrap: anywhere;
  }
  .workflow-hint {
    color: var(--ink-3);
  }
  .workflow-error,
  .workflow-failure {
    color: var(--critical);
  }
  .workflow-failure {
    margin-bottom: 8px;
  }
  .workflow-control {
    box-sizing: border-box;
    width: 100%;
    min-height: var(--tap);
    padding: 6px 10px;
    border: 1px solid var(--control-border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    /* A smaller text size makes a phone zoom in on focus. */
    font-size: 1rem;
  }
  .workflow-control[aria-invalid="true"] {
    border-color: var(--critical);
  }
  .workflow-asks {
    margin: 0;
    padding-top: 14px;
    border-top: 1px solid var(--border);
    font-size: 0.8125rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .workflow-check {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .workflow-check input {
    flex: none;
    width: 18px;
    height: 18px;
    margin: 0;
    accent-color: var(--accent);
  }
  .workflow-check label {
    display: inline-block;
    min-height: 24px;
  }
  .workflow-link {
    display: inline-flex;
    align-self: flex-start;
    align-items: center;
    gap: 4px;
    min-height: var(--tap);
    color: var(--accent);
    text-decoration: underline;
  }
  .workflow-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .workflow-button {
    min-height: var(--tap);
    padding: 8px 14px;
    border: 1px solid var(--control-border);
    border-radius: 8px;
    background: transparent;
    color: var(--ink);
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
  }
  .workflow-submit {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-ink);
  }
  .workflow-button[aria-disabled="true"] {
    cursor: default;
    opacity: 0.7;
  }
  .workflow-button:focus-visible,
  .workflow-link:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  @media (forced-colors: active) {
    .workflow-button {
      border-color: ButtonText;
      color: ButtonText;
    }
    .workflow-control[aria-invalid="true"] {
      border-width: 2px;
    }
  }
</style>
