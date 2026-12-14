// The Connections fields of Settings: their values, what the server last said,
// the Save, the refusals and the disconnects. ConnectionsSection draws it; the
// page asks it only what it must know (is anything unsaved, is a write under
// way). It sits here, not on the page, because it names the forges (#6997).
import { tick } from 'svelte';
import { skippedAvatarHosts } from '#lib/avatar-skipped.js';
import type { Loose, Schema } from '#lib/data/api.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import { exceptTyped } from '#lib/except-typed.js';
import { installationIdPayload } from '#lib/installation-id.js';
import type { SettingsGroupId } from '#lib/settings-groups.js';
import { allowLeaving } from '#lib/settings-leave.js';
import { listedInstallations, readSetupFacts } from '#lib/setup.js';
import { boardNeedsSetup } from '#lib/setup-gate.js';
import { type Disconnected, follow, recheck } from './disconnect.js';
import type { SignInReturn } from './return.js';
import { parseSignInReturn, rememberRevokeUnconfirmed } from './return.js';
import type SignInCheck from './SignInCheck.svelte';
import { FORGE_NAMES, type Forge, warnForgejoChoices } from './state.js';

type SettingsResponse = Schema<'SettingsResponse'>;

// What each field's label says, for wording its error. The server names fields
// by their API name ("forgejoUrl must be..."), which nobody sees. The Behaviour
// field is here because a refusal can name it whichever save it came from.
export const FIELD_LABELS: Record<string, string> = {
  githubToken: 'Personal access token',
  githubUsername: 'GitHub username',
  githubAppInstallationId: 'GitHub App installation ID',
  forgejoUrl: 'Instance URL',
  forgejoToken: 'Forgejo API token',
  forgejoUsername: 'Forgejo username',
  botRebaseLabel: 'Renovate rebase label',
};

// Which group each saved field lives in, so a refused save can open the group
// of the field it names before focusing it.
const FIELD_GROUPS: Record<string, SettingsGroupId> = {
  githubToken: 'connections',
  githubUsername: 'connections',
  githubAppInstallationId: 'connections',
  forgejoUrl: 'connections',
  forgejoToken: 'connections',
  forgejoUsername: 'connections',
  botRebaseLabel: 'behaviour',
  hideDependencyDashboard: 'behaviour',
  ignoredTitles: 'behaviour',
};

export type ConnectionFields = {
  githubToken: string;
  githubUsername: string;
  githubAppInstallationId: string;
  forgejoUrl: string;
  forgejoToken: string;
  forgejoUsername: string;
};

// What the page lends: whether the first settings read has landed, and a way
// to open the group a refused field sits in.
export type ConnectionsFormHost = {
  loaded: () => boolean;
  reveal: (group: SettingsGroupId) => Promise<void>;
};

export class ConnectionsForm {
  githubToken = $state('');
  githubTokenShown = $state(false);
  githubUsername = $state('');
  githubTokenSet = $state(false);
  githubAppInstallationId = $state('');
  githubAppConfigured = $state(false);
  forgejoUrl = $state('');
  forgejoToken = $state('');
  forgejoTokenShown = $state(false);
  forgejoUsername = $state('');
  forgejoTokenSet = $state(false);
  skippedAvatarHostList = $state<string[]>([]);

  // The saved settings as the server last sent them, and the setup facts
  // (accounts, installations, the redirect URI) the cards also need.
  savedSettings = $state.raw<SettingsResponse | null>(null);
  setupFacts = $state.raw<Schema<'SetupResponse'> | null>(null);
  setupFactsFailed = $state(false);
  listedBefore = $state.raw<readonly number[] | null>(null);
  // What a sign-in came back with.
  signInReturn = $state.raw<SignInReturn>({
    forge: 'github',
    message: '',
    installRequested: false,
    installationsUnreadable: false,
  });

  // The server's refusal of a Connections or Behaviour field, keyed by the
  // API's field name and worded with the label the person sees.
  fieldErrors = $state<Record<string, string>>({});
  saving = $state(false);
  status = $state('');
  statusKind = $state<'' | 'error' | 'ok'>('');
  // One write at a time: a Save, or one forge's disconnect.
  disconnecting = $state<Forge | null>(null);
  // Typed in the Forgejo sign-in fields, so a GitHub sign-in would lose it.
  typedForgejo = $state(false);
  // Found out at a Save rather than from the card's own disconnect.
  revokeFoundLater = $state(false);
  // Set by the section: the question asked before another instance is saved.
  instanceCheck = $state<SignInCheck>();

  // The saved ID that field's value came from: the one installation a Save may
  // remove. Not always savedSettings', since typing can outlast an answer.
  #shownInstallationId = 0;
  // A disconnect that seemed to fail may have happened since, so a Save reads
  // the server again first.
  #doubted = new Set<Forge>();
  // Kept here, not on the card: whichever forge is disconnected last carries
  // it to the setup page.
  #githubRevokeUnconfirmed = false;
  #savedSnapshots = $state.raw({ connections: '' });
  // Settled by the first settings read, which sets what counts as saved.
  #firstReadDone = () => {};
  #firstRead = new Promise<void>((done) => {
    this.#firstReadDone = done;
  });
  #host: ConnectionsFormHost;

  constructor(host: ConnectionsFormHost) {
    this.#host = host;
  }

  // Saving another Forgejo instance deletes its choices (#5364).
  instanceWarnings = $derived(
    warnForgejoChoices(this.setupFacts?.forgejo.choices, this.forgejoUrl),
  );

  fields(): ConnectionFields {
    return {
      githubToken: this.githubToken,
      githubUsername: this.githubUsername,
      githubAppInstallationId: this.githubAppInstallationId,
      forgejoUrl: this.forgejoUrl,
      forgejoToken: this.forgejoToken,
      forgejoUsername: this.forgejoUsername,
    };
  }

  // The Connections fields that differ from what is saved, in page order.
  changedKeys = $derived.by(() => {
    const saved = JSON.parse(
      this.#savedSnapshots.connections || '{}',
    ) as Record<string, string>;
    const now = this.fields() as Record<string, string>;
    return Object.keys(now).filter(
      (field) => now[field] !== (saved[field] ?? ''),
    );
  });

  // The same, by the name the person sees. The Save bar shows while there are
  // any.
  changed = $derived(
    this.changedKeys.map((field) => FIELD_LABELS[field] ?? field),
  );

  // Whether a sign-in, which leaves the page, would discard something here.
  unsaved = $derived(
    JSON.stringify(this.fields()) !== this.#savedSnapshots.connections,
  );

  // A Connections save speaks only for Connections, so a Behaviour field's
  // error, still showing, is kept.
  #behaviourErrors() {
    const kept: Record<string, string> = {};
    for (const [field, group] of Object.entries(FIELD_GROUPS))
      if (group === 'behaviour' && this.fieldErrors[field])
        kept[field] = this.fieldErrors[field];
    return kept;
  }

  // Starts the page's Connections: what a sign-in came back with, which is
  // read once, then dropped from the address so a reload doesn't repeat an old
  // failure, and the setup facts.
  start() {
    this.signInReturn = parseSignInReturn(window.location.search);
    if (
      this.signInReturn.message ||
      this.signInReturn.installRequested ||
      this.signInReturn.installationsUnreadable
    ) {
      history.replaceState(
        history.state,
        '',
        window.location.pathname + window.location.hash,
      );
    }
    void this.loadSetupFacts();
  }

  // The first settings read. Only a field still at its untouched "" default is
  // filled, so a real edit in flight never gets clobbered by the read landing
  // late.
  load(data: SettingsResponse) {
    this.savedSettings = data;
    if (!this.githubUsername) this.githubUsername = data.githubUsername || '';
    if (!this.githubAppInstallationId) {
      this.githubAppInstallationId = data.githubAppInstallationId
        ? String(data.githubAppInstallationId)
        : '';
      this.#shownInstallationId = data.githubAppInstallationId;
    }
    if (!this.forgejoUrl) this.forgejoUrl = data.forgejoUrl || '';
    if (!this.forgejoUsername)
      this.forgejoUsername = data.forgejoUsername || '';
    this.githubTokenSet = data.githubTokenSet;
    this.githubAppConfigured = data.githubAppConfigured;
    this.forgejoTokenSet = data.forgejoTokenSet;
    this.skippedAvatarHostList = skippedAvatarHosts(data);
    this.#savedSnapshots = this.#loadedSnapshots(data);
    this.#firstReadDone();
  }

  // A setup read can save installations (#5315), and a Save sends back what the
  // form holds, so the settings are read again after one.
  async loadSetupFacts() {
    await this.#readSetup();
    await this.#followSetup();
  }

  async #followSetup() {
    await this.#firstRead;
    const before = this.savedSettings;
    try {
      const res = await fetch('/api/v1/settings', {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      const after: SettingsResponse | null = res.ok ? await res.json() : null;
      if (typeof after?.githubTokenSet !== 'boolean') return;
      // A Save or a disconnect since then knows better than this answer.
      if (this.saving || this.disconnecting || this.savedSettings !== before)
        return;
      // This answers no Save, so what the last one refused still stands.
      const refused = this.fieldErrors;
      this.#followServer(after);
      this.fieldErrors = refused;
    } catch {
      // The form keeps what it last heard.
    }
  }

  // The failure stays up until a read succeeds, so the button that retries it
  // is not taken away mid-press.
  async #readSetup() {
    try {
      const res = await fetch('/api/v1/setup', {
        headers: { Accept: 'application/json' },
      });
      const read = res.ok ? readSetupFacts(await res.json()) : null;
      if (read) {
        this.setupFacts = read;
        this.listedBefore = listedInstallations(this.listedBefore, read.github);
      }
      this.setupFactsFailed = !read;
    } catch {
      this.setupFactsFailed = true;
    }
  }

  // The question is asked on the read taken at that moment, not the one from
  // page load.
  async #mayChangeInstance(): Promise<boolean> {
    await this.#readSetup();
    await tick();
    return (await this.instanceCheck?.ask()) ?? true;
  }

  // The form has to follow the server: a field left as it was would put the
  // value back on the next Save. Edits to anything else stay unsaved. Every
  // answer from the server comes through here, whatever asked for it. A Save's
  // own answer passes what it `sent`.
  #followServer(
    after: SettingsResponse,
    removed?: Forge,
    sent?: ConnectionFields,
  ) {
    const taken = follow(this.savedSettings, after, this.#doubted, removed);
    // A Save also settles the installation ID, and empties the tokens: they
    // never come back, and the "Configured" badge says they took.
    const answered = sent
      ? {
          ...taken.fields,
          githubToken: '',
          forgejoToken: '',
          githubAppInstallationId: after.githubAppInstallationId
            ? String(after.githubAppInstallationId)
            : '',
        }
      : taken.fields;
    // The form stays open while a Save runs, so what was typed since stays.
    const fields = sent ? exceptTyped(answered, sent, this.fields()) : answered;
    this.savedSettings = after;
    this.githubToken = fields.githubToken ?? this.githubToken;
    this.githubUsername = fields.githubUsername ?? this.githubUsername;
    this.githubAppInstallationId =
      fields.githubAppInstallationId ?? this.githubAppInstallationId;
    if (fields.githubAppInstallationId !== undefined)
      this.#shownInstallationId = after.githubAppInstallationId;
    // Typed over while this Save ran, so over what it sent.
    else if (sent)
      this.#shownInstallationId = Number(sent.githubAppInstallationId) || 0;
    this.forgejoToken = fields.forgejoToken ?? this.forgejoToken;
    this.forgejoUsername = fields.forgejoUsername ?? this.forgejoUsername;
    this.forgejoUrl = fields.forgejoUrl ?? this.forgejoUrl;
    this.githubTokenSet = after.githubTokenSet;
    this.githubAppConfigured = after.githubAppConfigured;
    this.forgejoTokenSet = after.forgejoTokenSet;
    this.skippedAvatarHostList = skippedAvatarHosts(after);
    // Saved is what the server holds, whether or not the form took it.
    this.#rememberSaved(answered);
    for (const forge of taken.gone) this.#doubted.delete(forge);
    if (taken.revokeUnconfirmed) {
      this.#githubRevokeUnconfirmed = true;
      this.revokeFoundLater = true;
    }
    this.fieldErrors = this.#behaviourErrors();
  }

  async afterDisconnect(forge: Forge, result: Disconnected) {
    const removed = result.kind === 'removed';
    if (removed) this.#doubted.delete(forge);
    else this.#doubted.add(forge);
    const after = result.settings as SettingsResponse | null;
    if (after) this.#followServer(after, removed ? forge : undefined);
    // The card gets its facts now. The form is followed once every setup read,
    // the gate's included, has had its chance to save. Not awaited: the card
    // moves focus when this returns.
    const read = this.#readSetup();
    if (removed) {
      this.#githubRevokeUnconfirmed ||= result.revokeUnconfirmed;
      const at = {
        pathname: window.location.pathname,
        search: window.location.search,
      };
      // Without storage the warning would be lost on the way, so stay here.
      if (
        (await boardNeedsSetup(fetch, at)) &&
        (!this.#githubRevokeUnconfirmed || rememberRevokeUnconfirmed())
      ) {
        allowLeaving();
        window.location.href = '/setup';
        return;
      }
    }
    void read.then(() => this.#followSetup());
  }

  // Whether the form still matches the server where a disconnect is in doubt.
  // When not, it says why and nothing is saved.
  async #readBeforeSaving(): Promise<boolean> {
    if (!this.#doubted.size || !this.savedSettings) return true;
    const now = await recheck(this.#doubted, this.savedSettings);
    if (now.kind === 'unchanged') return true;
    if (now.kind === 'signed-out') {
      goToSignIn();
      return false;
    }
    this.statusKind = 'error';
    if (now.kind === 'unread') {
      this.status =
        'Could not check what is still saved, so nothing was saved. Try again.';
      return false;
    }
    this.#followServer(now.settings as SettingsResponse);
    void this.loadSetupFacts();
    const changed = now.forges.map((forge) => FORGE_NAMES[forge]);
    this.status = `What is saved for ${changed.join(' and ')} changed on the server, so nothing was saved. Check the fields, then save.`;
    return false;
  }

  // Counts only these fields as saved, so another edit still reads as one.
  #rememberSaved(fields: Partial<ConnectionFields>) {
    this.#savedSnapshots = {
      connections: JSON.stringify({
        ...JSON.parse(this.#savedSnapshots.connections || '{}'),
        ...fields,
      }),
    };
  }

  // What the server holds, not what the fields show: something typed while the
  // answer was on its way is still unsaved.
  #loadedSnapshots(data: SettingsResponse) {
    return {
      connections: JSON.stringify({
        githubToken: '',
        githubUsername: data.githubUsername || '',
        githubAppInstallationId: data.githubAppInstallationId
          ? String(data.githubAppInstallationId)
          : '',
        forgejoUrl: data.forgejoUrl || '',
        forgejoToken: '',
        forgejoUsername: data.forgejoUsername || '',
      } satisfies ConnectionFields),
    };
  }

  // The first settings read failed, so nothing here may be saved.
  notLoaded(message: string) {
    this.status = message;
    this.statusKind = 'error';
  }

  // Puts Connections back as it was saved. Nothing is sent.
  async discard() {
    // The bar goes with the edit, and the button that had focus with it, so
    // focus goes to the first field that was changed (WCAG 2.4.3).
    const first = this.changedKeys[0];
    const saved = JSON.parse(
      this.#savedSnapshots.connections || '{}',
    ) as Partial<ConnectionFields>;
    this.githubToken = saved.githubToken ?? '';
    this.githubUsername = saved.githubUsername ?? '';
    this.githubAppInstallationId = saved.githubAppInstallationId ?? '';
    this.forgejoUrl = saved.forgejoUrl ?? '';
    this.forgejoToken = saved.forgejoToken ?? '';
    this.forgejoUsername = saved.forgejoUsername ?? '';
    this.fieldErrors = this.#behaviourErrors();
    this.status = '';
    this.statusKind = '';
    await tick();
    if (first)
      document
        .querySelector<HTMLElement>(`[name="${CSS.escape(first)}"]`)
        ?.focus();
  }

  async save(e: SubmitEvent) {
    e.preventDefault();
    // Enter in a field can submit while the button is disabled.
    if (!this.#host.loaded() || this.saving) return;
    if (this.disconnecting) {
      this.status = 'Wait for the disconnect to finish, then save.';
      this.statusKind = 'error';
      return;
    }

    // A Save made from the bar takes the focused button away when it ends, so
    // the answer is then where focus goes. One made with Enter in a field
    // leaves focus in it.
    const fromBar =
      document
        .getElementById('connections-save-bar')
        ?.contains(document.activeElement) ?? false;

    if (!(await this.#mayChangeInstance())) return;

    // What is valid is the server's call, not the page's: it merges the save
    // with what is stored, checks it, and names the field it refused
    // (`field`), which gets focus below (#810). This only sends what was
    // typed. Only Connections is saved here; Behaviour saves as it changes.

    this.saving = true;
    this.status = 'Saving…';
    this.statusKind = '';
    if (!(await this.#readBeforeSaving())) {
      this.saving = false;
      return;
    }

    // What a Save counts as saved is what it sent, not what the fields show
    // when the answer arrives.
    const sent = { fields: this.fields() };
    const body = {
      githubToken: this.githubToken,
      githubUsername: this.githubUsername.trim(),
      githubAppInstallationId: installationIdPayload(
        this.githubAppInstallationId,
      ),
      previousGithubAppInstallationId: this.#shownInstallationId,
      forgejoUrl: this.forgejoUrl.trim(),
      forgejoToken: this.forgejoToken,
      forgejoUsername: this.forgejoUsername.trim(),
    } satisfies Loose<
      'SettingsRequest',
      // Text that doesn't read as a number is sent for the server to refuse.
      { githubAppInstallationId?: number | string }
    >;
    this.fieldErrors = this.#behaviourErrors();

    fetch('/api/v1/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    })
      .then((res) => {
        if (res.status === 401) {
          goToSignIn();
          return null;
        }
        return res.json().then((data) => {
          if (!res.ok) {
            // `field` names the input the server refused.
            const failure = data as Schema<'Error'>;
            const refused = new Error(failure.error || 'save failed') as Error &
              Pick<Schema<'Error'>, 'field'>;
            refused.field = failure.field;
            throw refused;
          }
          return data as SettingsResponse;
        });
      })
      .then((data) => {
        if (!data) return;
        // The sent values. What the server answered differently is laid over
        // them by #followServer.
        this.#savedSnapshots = {
          connections: JSON.stringify(sent.fields),
        };
        this.#followServer(data, undefined, sent.fields);
        this.status = 'Saved.';
        this.statusKind = 'ok';
        if (fromBar)
          void tick().then(() =>
            document.getElementById('connections-status')?.focus(),
          );
      })
      .catch((err: Error & { field?: string }) => {
        this.status = err.message || 'Could not save settings.';
        this.statusKind = 'error';
        const label = err.field ? FIELD_LABELS[err.field] : undefined;
        if (err.field && label) {
          this.status = this.status.replaceAll(err.field, label);
          this.fieldErrors = {
            ...this.#behaviourErrors(),
            [err.field]: this.status,
          };
        }
        // Its inputs are named for the API's own field names. The field may sit
        // in a group that isn't showing: open it first, so the focus lands and
        // the error is on screen.
        const refusedField = err.field;
        if (refusedField) {
          const refusedGroup = FIELD_GROUPS[refusedField];
          void (refusedGroup ? this.#host.reveal(refusedGroup) : tick()).then(
            () => {
              const el =
                document.querySelector<HTMLElement>(
                  `[name="${CSS.escape(refusedField)}"]`,
                ) ??
                (refusedField === 'ignoredTitles'
                  ? document.getElementById('ignored-pattern')
                  : null);
              el?.focus();
            },
          );
        }
      })
      .finally(() => {
        this.saving = false;
      });
  }
}
