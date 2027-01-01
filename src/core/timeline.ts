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
}

export interface Timeline {
  events: Activity[];
  duration: number;
  malformed: number;
}
