// What the Account page says about who is signed in and the ways back in,
// read from the facts in GET /api/v1/auth/session, /api/v1/auth/credentials
// and /api/v1/settings. The server states facts and this decides the wording.
import type { Schema } from '#lib/data/api.js';
import { FORGE_NAMES, type Forge } from './state.js';

type Settings = Partial<Schema<'SettingsResponse'>>;

// What the picture is read from, as the settings summary names it. pictureOf
// reads the same names from the full settings, so both are checked.
export type PictureSummary = Pick<
  Schema<'SettingsSummary'>,
  | 'githubOAuthConnected'
  | 'githubAvatarUrl'
  | 'forgejoOAuthConnected'
  | 'forgejoAvatarUrl'
>;

export type Picture = { forge: Forge; url: string };

// The picture to show: GitHub's, else Forgejo's, else the initial.
export function pictureOf(settings: Settings | null): Picture | null {
  if (!settings) return null;
  if (settings.githubOAuthConnected && settings.githubAvatarUrl)
    return { forge: 'github', url: settings.githubAvatarUrl };
  if (settings.forgejoOAuthConnected && settings.forgejoAvatarUrl)
    return { forge: 'forgejo', url: settings.forgejoAvatarUrl };
  return null;
}

export function signedInLine(
  user: Pick<Schema<'SessionUser'>, 'username' | 'kind' | 'signedInWith'>,
): string {
  const how =
    user.kind === 'forge'
      ? `signed in with ${user.signedInWith || 'a linked account'}`
      : 'signed in with a passkey';
  return `${user.username} · ${how}`;
}

export type WayIn = 'passkey' | Forge;

// The single way back into the board, or null when there are several or it is
// not known yet. The server refuses to remove it either way; this is so the
// page can say why before anyone presses.
export function onlyWayIn(
  passkeys: number | null,
  settings: Settings | null,
): WayIn | null {
  if (passkeys === null || !settings) return null;
  const ways: WayIn[] = Array<WayIn>(passkeys).fill('passkey');
  if (settings.githubOAuthConnected && settings.githubSignInEnabled)
    ways.push('github');
  if (settings.forgejoOAuthConnected && settings.forgejoSignInEnabled)
    ways.push('forgejo');
  return ways.length === 1 ? ways[0] : null;
}

export function onlyWayReason(way: WayIn): string {
  if (way === 'passkey')
    return "This passkey is your only way to sign in, so you can't remove it. Add another, or allow signing in with a linked account first.";
  const other = way === 'github' ? 'forgejo' : 'github';
  return `${FORGE_NAMES[way]} is your only way to sign in, so you can't turn this off or disconnect it. Add a passkey or allow ${FORGE_NAMES[other]} first.`;
}
