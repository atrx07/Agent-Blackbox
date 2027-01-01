import type { Activity as Action, Timeline } from './core/timeline.js';

export interface Recording {
  id: string;
  project: string;
  title: string;
  modified: number;
  demo?: boolean;
}

// Only the demo decorates projected activities with invented text.
export type Activity = Action & { demoText?: string };
export interface Trace extends Timeline {
  events: Activity[];
}
