// The pieces of the Settings page's behaviour saves (#6206, #6830) that need no
// page state: what each field sends and how a refusal is worded. The page keeps
// the fetch and the state it sets.
import type { Schema } from './data/api.js';

export type BehaviourField =
  | 'botRebaseLabel'
  | 'hideDependencyDashboard'
  | 'ignoredTitles';

export type BehaviourValues = {
  botRebaseLabel: string;
  hideDependencyDashboard: boolean;
  ignoredTitles: string[];
};

export type BehaviourError = Error & { field?: string };

// Each change sends only its own field: the server keeps the rest (#6205).
export const behaviourBody = (
  field: BehaviourField,
  values: BehaviourValues,
): Schema<'SettingsRequest'> =>
  ({
    botRebaseLabel: { botRebaseLabel: values.botRebaseLabel.trim() },
    hideDependencyDashboard: {
      hideDependencyDashboard: values.hideDependencyDashboard,
    },
    ignoredTitles: { ignoredTitles: values.ignoredTitles },
  })[field];

// The server's refusal as an Error that remembers which field it named.
export const behaviourSaveError = (failure: Schema<'Error'>): BehaviourError =>
  Object.assign(new Error(failure.error || 'save failed'), {
    field: failure.field,
  });

// What the person reads: the field's own name where the server named one.
export const behaviourFailure = (
  err: BehaviourError,
  labels: Record<string, string>,
): string => {
  const label = err.field ? labels[err.field] : undefined;
  return err.field && label
    ? err.message.replaceAll(err.field, label)
    : err.message || 'Could not save settings.';
};

// The note under the Issues card stays short; the others carry the message.
export const behaviourNoteText = (
  field: BehaviourField,
  message: string,
): string => (field === 'ignoredTitles' ? 'Not saved.' : message);
