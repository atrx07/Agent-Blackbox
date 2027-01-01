import { createReadStream } from 'node:fs';
import { appendFile, mkdtemp, open, rm, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { claude } from '../src/adapters/claude.js';
import { capture } from '../src/core/trace.js';
import { SessionIndex } from '../src/storage/index.js';

const pairs = Number(process.argv[2] ?? 2500);
const samples = Number(process.argv[3] ?? 5);
const extra = 100;
const seed = 42;

// Fixed formula rather than random source data. Each pair emits two activities in the log:
// a tool start and its result. The invented output is discarded during normalization.
function pair(i: number) {
  const timestamp = new Date(1_700_000_000_000 + i * 1000).toISOString();
  const id = `call-${i}`;
  const file_path = `synthetic-${(seed + i * 17) % 128}.ts`;
  const start = { type: 'tool_use', id, name: 'Read', input: { file_path } };
  const result = { type: 'tool_result', tool_use_id: id, is_error: i % 31 === 0, content: 'x'.repeat(3700) };
  return JSON.stringify({ type: 'assistant', timestamp, uuid: `a-${i}`, message: { content: [start] } }) + '\n'
    + JSON.stringify({ type: 'user', timestamp, uuid: `u-${i}`, message: { content: [result] } }) + '\n';
}

async function generate(path: string) {
  const file = await open(path, 'w');
  try {
    for (let i = 0; i < pairs; i += 256) {
      const batch = Array.from({ length: Math.min(256, pairs - i) }, (_, n) => pair(i + n));
      await file.writeFile(batch.join(''));
    }
  } finally { await file.close(); }
}

function distribution(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const quantile = (p: number) => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(2));
  return { medianMs: quantile(.5), p95Ms: quantile(.95) };
}

async function run() {
  if (!Number.isInteger(pairs) || pairs < 1 || pairs > 100000 ||
      !Number.isInteger(samples) || samples < 1 || samples > 30) {
    throw new Error('Invalid counts');
  }
  const dir = await mkdtemp(join(tmpdir(), 'blackbox-benchmark-'));
  const path = join(dir, 'synthetic.jsonl');
  const timings = { direct: [] as number[], initial: [] as number[], hit: [] as number[], append: [] as number[] };
  const suffix = Array.from({ length: extra }, (_, n) => pair(pairs + n)).join('');
  let size = 0;
  let parsedBytes = 0;
  let verifiedBytes = 0;
  try {
    for (let i = 0; i < samples; i++) {
      await generate(path);
      size = (await stat(path)).size;
      const start = performance.now();
      const direct = await capture(claude, createInterface({input: createReadStream(path), crlfDelay: Infinity}));
      timings.direct.push(performance.now() - start);
      if (direct.events.length !== 2 * pairs) throw new Error('Unexpected direct count');
      for (const mode of ['initial', 'hit', 'append'] as const) {
        if (mode === 'append') await appendFile(path, suffix);
        const index = new SessionIndex(dir);
        try {
          if (mode === 'initial') index.clear();
          const t = performance.now();
          const result = await index.load(path);
          timings[mode].push(performance.now() - t);
          const expected = 2 * (pairs + (mode === 'append' ? extra : 0));
          if (result.mode !== mode || result.trace.events.length !== expected) throw new Error('Unexpected index state');
          if (mode === 'append') {
            ({ parsedBytes, verifiedBytes } = result);
            if (parsedBytes !== Buffer.byteLength(suffix) || verifiedBytes !== size) throw new Error('Unexpected byte counts');
          }
        } finally { index.close(); }
      }
    }
    console.log(JSON.stringify({
      node: process.version, os: `${platform()} ${release()} ${arch()}`, cpu: cpus()[0]?.model,
      seed, pairs, samples, size, extra, parsedBytes, verifiedBytes,
      timings: Object.fromEntries(Object.entries(timings).map(([name, values]) => [name, distribution(values)])),
      peakProcessRSSMiB: Math.round(process.resourceUsage().maxRSS / 1024),
    }, null, 2));
  } finally { await rm(dir, { recursive: true, force: true }); }
}

run().catch(() => {
  console.error('Benchmark failed. Use 1–100000 pairs and 1–30 samples with a writable temporary directory.');
  process.exitCode = 1;
});
