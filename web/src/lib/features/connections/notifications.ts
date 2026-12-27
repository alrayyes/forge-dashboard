// Turning Forgejo notifications on for the next sign-in.

import type { Schema } from '#lib/data/api.js';

// True when the server recorded it.
export async function turnOnForgejoNotifications(): Promise<boolean> {
  try {
    const body: Schema<'ForgejoNotificationsRequest'> = { turnOn: true };
    const res = await fetch('/api/v1/connections/forgejo/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}
