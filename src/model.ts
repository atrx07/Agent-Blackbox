export interface Recording {
  id: string;
  project: string;
  title: string;
  modified: number;
  demo?: boolean;
}

export interface Usage {
  input: number;
  output: number;
  cached: number;
  created: number;
  hourly: number;
  model: string;
}

export interface Activity {
  kind: 'Prompt' | 'Assistant' | 'Tool' | 'Read' | 'Edit' | 'Command';
  at: number; // milliseconds from start
  tool?: string;
  file?: string;
  command?: string;
  result?: 'Failed' | 'Passed';
  duration?: number;
  retryOf?: number; // zero-based activity index
  usage?: Usage;
  demoText?: string;
}

export interface Trace {
  events: Activity[];
  duration: number;
  malformed: number;
}
