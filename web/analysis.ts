import type {Trace, Usage} from '../src/model.js';

// Standard API-equivalent USD per million tokens, not subscription billing.
export function estimate(u: Usage) {
  const model = u.model;
  const [input, output, cache] = model === 'opus-5-6' || model === 'opus-5-5' ? [4,20,0.20]
    : model.startsWith('opus-') ? [5,25,0.50]
    : model.startsWith('sonnet-5') ? [2,10,0.10]
    : model === 'haiku-4-5' ? [1,5,0.10] : [3,15,0.30];
  return ((u.input + (u.created - u.hourly)*1.25 + u.hourly*2)*input + u.output*output + u.cached*cache) / 1e6;
}
export function context(u: Usage) { return u.input + u.cached + u.created; }
export const clock = (ms: number) => {
  const s = Math.floor(ms/1000);
  return [Math.floor(s/60), s%60].map(x=>String(x).padStart(2,'0')).join(':');
};
export const money = (n:number) => n > 0 && n < .01 ? '<$0.01' : `$${n.toFixed(2)}`;
export const format = (n:number) => n.toLocaleString('en-US');
export function analyze({events}: Trace) {
  const points: {index:number, at:number, context:number, total:number}[] = [];
  const files = new Map<string, number[]>();
  const reads = new Map<string,number[]>(), failures = new Map<string,number[]>();
  const insights: {label:string, indices:number[], unit:string}[] = [];
  let total = 0, cost = 0, fallback = false, tools = 0, errors = 0;
  let run:number[] = [];
  function finishRun() {
    if (run.length >= 8) insights.push({label:'Long tool loop', indices:run, unit:'calls'});
    run = [];
  }
  function append(map: Map<string,number[]>, key:string, index:number) {
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(index);
  }
  events.forEach((e,index) => {
    if (e.usage) {
      const input = context(e.usage);
      total += input + e.usage.output;
      points.push({index, at:e.at, context:input, total});
      cost += estimate(e.usage);
      fallback ||= e.usage.model === 'unknown';
    }
    if (e.file) {
      append(files, e.file, index);
      if (e.kind === 'Read') append(reads, e.file, index);
    }
    if (e.result === 'Failed') {
      errors++;
      if (e.command) append(failures, e.command, index);
    }
    if (e.tool) { tools++; run.push(index); }
    else finishRun();
  });
  finishRun();
  for (const indices of failures.values()) if (indices.length >= 2)
    insights.push({label:'Repeated failed command', indices, unit:'failures'});
  for (const indices of reads.values()) if (indices.length >= 3)
    insights.push({label:'Repeated file reads', indices, unit:'reads'});
  const history = [...files.entries()].sort((a,b)=>b[1].length-a[1].length);
  return {points, history, insights, total, cost, fallback, tools, errors};
}
export type Analysis = ReturnType<typeof analyze>;
