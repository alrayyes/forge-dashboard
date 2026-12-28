// The one entry to the connections feature: signing in to a forge, from the
// setup page and from Settings → Connections (#3951).

export {
  onlyWayIn,
  onlyWayReason,
  type Picture,
  type PictureSummary,
  pictureOf,
  signedInLine,
  type WayIn,
} from './account.js';
export { default as ConnectionActions } from './ConnectionActions.svelte';
export { default as ConnectionButton } from './ConnectionButton.svelte';
export { default as ConnectionDisconnect } from './ConnectionDisconnect.svelte';
export { default as ConnectionSignInToggle } from './ConnectionSignInToggle.svelte';
export { default as ConnectionsSection } from './ConnectionsSection.svelte';
export { ConnectionsForm, FIELD_LABELS } from './connections-form.svelte.js';
export type { Disconnected } from './disconnect.js';
export { default as ForgejoAppGuide } from './ForgejoAppGuide.svelte';
export { default as ForgejoConnection } from './ForgejoConnection.svelte';
export { default as ForgejoNotifications } from './ForgejoNotifications.svelte';
export { default as ForgejoSignIn } from './ForgejoSignIn.svelte';
export { default as GitHubAppCard } from './GitHubAppCard.svelte';
export { default as GitHubConnection } from './GitHubConnection.svelte';
export { default as GitHubSignIn } from './GitHubSignIn.svelte';
export type { CardView } from './github-app.js';
export { default as NoForgeConnected } from './NoForgeConnected.svelte';
export { default as RevokeWarning } from './RevokeWarning.svelte';
export {
  APP_CREATION_ERRORS,
  parseSignInReturn,
  rememberAppCreation,
  type SignInReturn,
  takeAppCreation,
} from './return.js';
export { default as SignInCheck } from './SignInCheck.svelte';
export {
  both as signInForgesFixture,
  first as firstSignInForgeFixture,
  second as secondSignInForgeFixture,
} from './sign-in-fixture.js';
export { signInIconPath } from './sign-in-icons.js';
export { startSignIn } from './start.js';
export { FORGE_NAMES, type Forge, warnForgejoChoices } from './state.js';
export {
  acceptHref,
  accountFor,
  dialogNote,
  dismissedNotices,
  dismissNotice,
  noticeKey,
  permissionsIntro,
  readUnaccepted,
  type UnacceptedAccount,
} from './unaccepted-permissions.js';
export { default as WarningNote } from './WarningNote.svelte';
