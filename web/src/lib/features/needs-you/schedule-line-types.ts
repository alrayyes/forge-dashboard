// What the page hands Needs you to draw a line about a schedule with: the
// Scheduled runs row's parts, which a feature can't import itself.

import type { Component } from 'svelte';
import type { Schema } from '#lib/data/api.js';
import type { CiPillModel } from '#lib/ui/ci-pill-model.js';

type ScheduleKind = 'failed' | 'missed' | 'off';

export type ScheduleLine = {
  row: Schema<'ScheduledWorkflow'>;
  Facts: Component<{
    row: Schema<'ScheduledWorkflow'>;
    line: ScheduleKind;
    now: number;
    stale: string | null;
  }>;
  stale: string | null;
  pill: CiPillModel;
  // The run the pill's dialog links to, and what opens that dialog.
  runHref: string | undefined;
  checks?: (opener: HTMLElement) => void;
};

export type ScheduleLines = {
  // Nothing while the workflows aren't read, or for one not listed.
  of(item: {
    forge: string;
    fullName: string;
    workflow: string;
  }): ScheduleLine | undefined;
  reread(): void;
};
