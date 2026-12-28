// What the Notifications card shows, decided from facts about this device and
// nothing else, so the states the mockup draws can each be tested (#8043).

export type Permission = 'default' | 'granted' | 'denied';

export interface DeviceFacts {
  /** An iPhone or iPad, which only pushes to an app on the Home Screen. */
  ios: boolean;
  /** Running as an installed app rather than in a browser tab. */
  installed: boolean;
  /** The browser has service workers, the push API and notifications. */
  supported: boolean;
  permission: Permission;
  /** The browser holds a push subscription and the server kept it. */
  subscribed: boolean;
  /** The browser's own question is on screen. */
  asking: boolean;
  /** The server did not save this device when the switch was pressed. */
  saveFailed: boolean;
}

export type CardState =
  | 'ios-not-installed'
  | 'unsupported'
  | 'blocked'
  | 'asking'
  | 'on'
  | 'failed'
  | 'off';

export function cardState(f: DeviceFacts): CardState {
  // First: Safari in a tab has no push API, and "add it first" is the cure.
  if (f.ios && !f.installed) return 'ios-not-installed';
  if (!f.supported) return 'unsupported';
  if (f.permission === 'denied') return 'blocked';
  if (f.asking) return 'asking';
  if (f.subscribed && f.permission === 'granted') return 'on';
  if (f.saveFailed) return 'failed';
  return 'off';
}

export type EventKey =
  | 'branchRed'
  | 'branchGreen'
  | 'reviewRequested'
  | 'securityAlert'
  | 'runHeld'
  | 'scheduledRunFailed'
  | 'runnerOffline'
  | 'mirrorFailed'
  | 'ownChangesRequested'
  | 'ownChecksFailed'
  | 'ownConflict'
  | 'mentionedOrAssigned'
  | 'deploymentFailed'
  | 'actionsAllowanceLow'
  | 'accessTokenExpiring'
  | 'vulnerabilityReported'
  | 'ownDequeued'
  | 'accessChanged';

export interface EventChoice {
  key: EventKey;
  label: string;
  hint: string;
  /** Listed under "What you'd hear about" while off. Green again is opt-in. */
  heard: boolean;
}

export const EVENT_CHOICES: readonly EventChoice[] = [
  {
    key: 'branchRed',
    label: 'A main branch goes red',
    hint: 'Once, when it stops passing. Not again while it stays red.',
    heard: true,
  },
  {
    key: 'branchGreen',
    label: 'It’s green again',
    hint: 'When that branch passes again. Replaces the red one.',
    heard: false,
  },
  {
    key: 'reviewRequested',
    label: 'Someone requests your review',
    hint: 'On any repository the board tracks.',
    heard: true,
  },
  {
    key: 'securityAlert',
    label: 'A new security alert opens',
    hint: 'With its severity. Not for the ones already open.',
    heard: true,
  },
  {
    key: 'runHeld',
    label: 'A run waits for approval',
    hint: 'When a run is held or a deployment awaits your review.',
    heard: true,
  },
  {
    key: 'accessTokenExpiring',
    label: 'An organization’s access token is about to expire',
    hint: 'Once per token, 7 days before.',
    heard: true,
  },
  {
    key: 'scheduledRunFailed',
    label: 'A scheduled run fails',
    hint: 'Once, not again until it has passed.',
    heard: true,
  },
  {
    key: 'runnerOffline',
    label: 'A self-hosted runner goes offline',
    hint: 'Once, not again until it has come back.',
    heard: true,
  },
  {
    key: 'mirrorFailed',
    label: 'A push mirror starts failing',
    hint: 'Once for each failure, not again while it lasts.',
    heard: true,
  },
  {
    key: 'ownChangesRequested',
    label: 'Changes are requested on your pull request',
    hint: 'Once, until the review says otherwise.',
    heard: true,
  },
  {
    key: 'ownChecksFailed',
    label: 'Checks fail on your pull request',
    hint: 'Once, not again until they have passed.',
    heard: true,
  },
  {
    key: 'ownConflict',
    label: 'Your pull request gets a merge conflict',
    hint: 'Once, until it can be merged again.',
    heard: true,
  },
  {
    key: 'mentionedOrAssigned',
    label: 'Someone mentions or assigns you',
    hint: 'Once each. Needs mention notifications, on from Account.',
    heard: true,
  },
  {
    key: 'deploymentFailed',
    label: 'A deployment fails',
    hint: 'Once, not again until one to it succeeds.',
    heard: true,
  },
  {
    key: 'actionsAllowanceLow',
    label: 'Included Actions use runs low',
    hint: 'Once a month for each account, under 20% left.',
    heard: true,
  },
  {
    key: 'vulnerabilityReported',
    label: 'A vulnerability is reported privately',
    hint: 'Once per report. Not for the ones already waiting.',
    heard: true,
  },
  {
    key: 'accessChanged',
    label: 'A deploy key or collaborator is added, or a repository goes public',
    hint: 'Once each. Not for what was already there.',
    heard: true,
  },
  {
    key: 'ownDequeued',
    label: 'Your pull request drops out of the merge queue',
    hint: 'When it leaves without merging. Not when it moves up or merges.',
    heard: true,
  },
];

// How to allow notifications again, since a browser never asks twice.
export function blockedSteps(agent: string, touch: boolean): string[] {
  const back = 'Come back here and turn the switch on.';
  if (/Firefox/.test(agent)) {
    return [
      'Choose the icon left of the address, then Permissions.',
      'Remove the block on Notifications.',
      back,
    ];
  }
  if (/Chrome|Chromium|Edg/.test(agent)) {
    return touch
      ? [
          'In Chrome, open the menu and choose Site controls, then Permissions.',
          'Choose Notifications and turn them on.',
          back,
        ]
      : [
          'Choose the icon left of the address, “View site information”.',
          'Turn Notifications on.',
          back,
        ];
  }
  return [
    'Open this browser’s settings for this site.',
    'Allow Notifications.',
    back,
  ];
}

// PushManager.subscribe wants the server's key as bytes, not base64url.
export function applicationServerKey(key: string): Uint8Array<ArrayBuffer> {
  const padded = key.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
