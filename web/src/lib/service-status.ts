// What the page knows of the service itself (#6697), from the public status
// resource: its phase, and which release it runs. The first release seen is the
// one the page loaded with, so a later one means a deploy. The page offers a
// reload then and never does it, since a dialog or an unsaved setting may be
// open.

import type { Schema } from './data/api.js';

export type ServiceStatus = Schema<'Status'>;
export type ServicePhase = ServiceStatus['phase'];

export type ServiceState = {
  phase?: ServicePhase;
  version?: string;
  // The release the first answer named.
  loadedWith?: string;
};

export const NO_STATUS: ServiceState = {};

const PHASES: readonly string[] = ['starting', 'ready', 'stopping'];

export function parseStatus(body: unknown): ServiceStatus | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { phase, version } = body as Record<string, unknown>;
  if (typeof phase !== 'string' || !PHASES.includes(phase)) return undefined;
  if (typeof version !== 'string') return undefined;
  return { phase: phase as ServicePhase, version };
}

export function withReading(
  state: ServiceState,
  reading: ServiceStatus,
): ServiceState {
  return {
    phase: reading.phase,
    version: reading.version,
    loadedWith: state.loadedWith ?? reading.version,
  };
}

export function reloadOffered(state: ServiceState): boolean {
  return state.loadedWith !== undefined && state.version !== state.loadedWith;
}

// A dev build or an unknown version is no release, so it is never named.
function isRelease(version: string | undefined): version is string {
  return !!version && version !== 'dev';
}

// The two releases to compare, when both are known.
export function releasedRange(
  version: string | undefined,
  loadedWith: string | undefined,
): { from: string; to: string } | undefined {
  if (!isRelease(version) || !isRelease(loadedWith)) return undefined;
  return { from: loadedWith, to: version };
}

// The reload prompt's words. They name the release the page loaded with and the
// one now running, or as much of that as is known.
export function reloadMessage(
  version: string | undefined,
  loadedWith?: string,
): string {
  if (!isRelease(version)) return 'A new version is available.';
  if (!isRelease(loadedWith)) return `A new version, ${version}, is available.`;
  return `A new version is available: ${loadedWith} becomes ${version}.`;
}

// Whether to ask again in a moment: the service is on its way up or down and
// someone is looking. A hidden tab stops asking, and asks once it is shown.
export function recheckSoon(
  phase: ServicePhase | undefined,
  visibility: string,
): boolean {
  return (
    (phase === 'starting' || phase === 'stopping') && visibility === 'visible'
  );
}

// How often a visible page asks while nothing else has made it ask.
export const STATUS_POLL_MS = 60_000;

export function createServiceStatus(deps: {
  // The status resource's body, or a throw when it can't be read.
  read: () => Promise<unknown>;
  onChange: (state: ServiceState) => void;
}) {
  let state = NO_STATUS;
  let inFlight: Promise<void> | undefined;

  async function run() {
    try {
      const reading = parseStatus(await deps.read());
      if (!reading) return;
      state = withReading(state, reading);
      deps.onChange(state);
    } catch {
      // A server on its way up or down can't answer; the state stands.
    }
  }

  return {
    get state() {
      return state;
    },
    check(): Promise<void> {
      inFlight ??= run().finally(() => {
        inFlight = undefined;
      });
      return inFlight;
    },
  };
}

export async function readStatusResource(): Promise<unknown> {
  const res = await fetch('/api/v1/status', { cache: 'no-store' });
  if (!res.ok) throw new Error(`status ${res.status}`);
  return res.json();
}
