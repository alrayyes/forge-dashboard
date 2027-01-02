// The history of one environment: read when its dialog opens, never with the
// list, and drawn with the Deployments tab's own words.

import type { Query, Schema } from '#lib/data/api.js';
import type { DeployState } from './deployments.js';

export type DeploymentHistory = Schema<'DeploymentHistory'>;
export type HistoryEntry = DeploymentHistory['items'][number];

export type HistoryTarget = {
  forge: string;
  fullName: string;
  environment: string;
};

export type HistoryRead =
  | { kind: 'ready'; history: DeploymentHistory }
  | { kind: 'error'; message: string }
  | { kind: 'signed-out' };

export const stateOf = (state: HistoryEntry['state']): DeployState =>
  state === 'success' ? 'deployed' : state;

async function refusal(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as Partial<Schema<'Error'>>;
    if (body.error) return body.error;
  } catch {
    // Keep the status.
  }
  return `The deployments could not be read (${res.status}).`;
}

export async function readDeploymentHistory(
  { forge, fullName, environment }: HistoryTarget,
  fetcher: (url: string) => Promise<Response> = (url) => fetch(url),
): Promise<HistoryRead> {
  const query = new URLSearchParams({
    forge,
    fullName,
    environment,
  } satisfies Query<'/api/v1/environments/deployments'>);
  try {
    const res = await fetcher(`/api/v1/environments/deployments?${query}`);
    if (res.status === 401) return { kind: 'signed-out' };
    if (!res.ok) return { kind: 'error', message: await refusal(res) };
    return { kind: 'ready', history: (await res.json()) as DeploymentHistory };
  } catch (err) {
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
