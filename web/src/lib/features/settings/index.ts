// The one entry to the settings feature: the sections of the settings page, its
// navigation, and what a section saves or counts.

export type { BehaviourError, BehaviourField } from './behaviour-save.js';
export {
  behaviourBody,
  behaviourFailure,
  behaviourNoteText,
  behaviourSaveError,
} from './behaviour-save.js';
export { default as DisplaySection } from './DisplaySection.svelte';
export { default as InstallHelp } from './InstallHelp.svelte';
export { default as IssuesSection } from './IssuesSection.svelte';
export {
  addIgnoredTitle,
  countsArePending,
  countsHaveAnswer,
  ignoredCountsFrom,
  issueSettingsFrom,
  nextCountRetry,
} from './issue-settings.js';
export { default as PullRequestBehaviorSection } from './PullRequestBehaviorSection.svelte';
export { default as RepositoriesSection } from './RepositoriesSection.svelte';
export { default as RepoToggle } from './RepoToggle.svelte';
export { default as SettingsNav } from './SettingsNav.svelte';
