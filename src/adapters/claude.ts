import { createHmac, createSecretKey } from 'node:crypto';
import type { Usage } from '../core/timeline.js';
import type { Adapter, EventId, Lines, Recorder } from '../core/trace.js';

// Only these literals, generated aliases and numbers may leave the adapter.
const tools = ['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Bash', 'PowerShell',
  'Grep', 'Glob', 'Agent', 'Task', 'WebFetch', 'WebSearch', 'TodoWrite', 'Skill'];
const models = ['opus-5-6', 'opus-5-5', 'opus-5', 'opus-4-8', 'opus-4-7', 'opus-4-6',
  'sonnet-5-6', 'sonnet-5-5', 'sonnet-5', 'sonnet-4-6', 'haiku-4-5'];

type Fields = Record<string, unknown>;
function object(x: unknown): Fields {
  return x && typeof x === 'object' && !Array.isArray(x) ? x as Fields : {};
}
function count(x: unknown) {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x <= 1e9 ? x : 0;
}
function usage(message: Fields): Usage | undefined {
  const u = object(message.usage);
  if (!['input_tokens','output_tokens','cache_read_input_tokens','cache_creation_input_tokens']
    .some(k => typeof u[k] === 'number')) return;
  const id = typeof message.model === 'string' ? message.model.replace(/-\d{8}$/, '') : '';
  const model = models.find(m => id === `claude-${m}`) ?? 'unknown';
  const created = count(u.cache_creation_input_tokens);
  return { input: count(u.input_tokens), output: count(u.output_tokens), model, created,
    cached: count(u.cache_read_input_tokens), hourly: Math.min(created, count(object(u.cache_creation).ephemeral_1h_input_tokens)) };
}

function identifier(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

// Each lookup has its own domain so a file and command cannot share a persisted tag.
type Domain = 'file' | 'command' | 'call' | 'response' | 'row';
type Tag = (domain: Domain, value: string) => string;

export interface ClaudeCheckpoint {
  files: [string, number][];
  commands: [string, number][];
  calls: [string, EventId][];
  results: string[];
  responses: [string, EventId][];
  seen: string[];
}

function session(tag: Tag, saved?: ClaudeCheckpoint) {
  const files = new Map(saved?.files);
  const commands = new Map(saved?.commands);
  const calls = new Map(saved?.calls);
  const results = new Set(saved?.results);
  const responses = new Map(saved?.responses);
  const seen = new Set(saved?.seen);

  function key(domain: Domain, value: unknown) {
    const text = identifier(value);
    return text === undefined ? undefined : tag(domain, text);
  }

  function ordinal(domain: 'file' | 'command', value: unknown) {
    const id = key(domain, value);
    if (id === undefined) return;
    const table = domain === 'file' ? files : commands;
    if (!table.has(id)) table.set(id, table.size + 1);
    return table.get(id);
  }

  function checkpoint(): ClaudeCheckpoint {
    return {
      files: [...files], commands: [...commands], calls: [...calls], results: [...results],
      responses: [...responses], seen: [...seen],
    };
  }

  return { key, ordinal, calls, results, responses, seen, checkpoint };
}

function operation(tool: string) {
  switch (tool) {
    case 'Bash':
    case 'PowerShell': return 'command';
    case 'Read': return 'read';
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit': return 'edit';
    default: return 'other';
  }
}

async function read(lines: Lines, recorder: Recorder, state: ReturnType<typeof session>) {
  const { key, ordinal, calls, results, responses, seen } = state;

  for await (const line of lines) {
    if (!line.trim()) continue;
    let row: Fields;
    try {
      row = object(JSON.parse(line));
    } catch {
      recorder.emit({ type: 'record.invalid' });
      continue;
    }
    const assistant = row.type === 'assistant';
    if (!assistant && row.type !== 'user') continue;
    const uuid = key('row', row.uuid);
    if (uuid) {
      if (seen.has(uuid)) continue;
      seen.add(uuid);
    }
    if (typeof row.timestamp === 'string') recorder.advance(Date.parse(row.timestamp));

    const message = object(row.message);
    const content = message.content;
    const blocks = Array.isArray(content) ? content.map(object) :
      typeof content === 'string' ? [{ type: 'text', text: content }] : [];
    const response = assistant ? key('response', message.id) : undefined;
    let activityId = response ? responses.get(response) : undefined;
    for (const block of blocks) {
      if (block.type === 'tool_result') {
        const id = key('call', block.tool_use_id);
        if (id && results.has(id)) continue;
        if (id) results.add(id);
        const callId = id ? calls.get(id) ?? null : null;
        recorder.emit({ type: 'tool.result', callId, failed: block.is_error === true });
      } else if (assistant && block.type === 'tool_use') {
        const id = key('call', block.id);
        if (id && calls.has(id)) continue;
        const tool = tools.find(name => name === block.name) ?? 'Other tool';
        const op = operation(tool);
        const input = object(block.input);
        const target = op === 'command' ? ordinal('command', input.command)
          : op === 'read' || op === 'edit' ? ordinal('file', input.file_path ?? input.notebook_path) : undefined;
        const callId = recorder.emit({
          type: 'tool.start', operation: op, tool, ...(target === undefined ? {} : { target }),
        });
        if (id) calls.set(id, callId);
        activityId ??= callId;
      } else if (block.type === 'text' && identifier(block.text) && (assistant || !row.isMeta)) {
        const id = recorder.emit({ type: assistant ? 'assistant.message' : 'prompt' });
        activityId ??= id;
      }
    }
    // A split response can report usage for the first time after its visible content.
    // Keep every snapshot in order, including a correction that changes only usage.
    const snapshot = assistant && usage(message);
    if (snapshot) {
      activityId ??= recorder.emit({ type: 'assistant.message' });
      recorder.emit({ type: 'usage.snapshot', activityId, usage: snapshot });
    }
    if (response && activityId !== undefined) responses.set(response, activityId);
  }
}

// Ordinary captures never expose a checkpoint and never share lookup state.
export const claude: Adapter = {
  provider: 'claude-code',
  read: (lines, recorder) => read(lines, recorder, session((_, value) => value)),
};

/** One indexed recording. Use a different private key for each source. */
export function resumeClaude(key: Uint8Array, saved?: ClaudeCheckpoint) {
  // Import key material once per recording, not once per identifier.
  const handle = createSecretKey(key);
  const state = session((domain, value) => createHmac('sha256', handle)
    .update(domain).update('\0').update(value, 'utf16le').digest('base64url'), saved);
  const adapter: Adapter = {
    provider: claude.provider,
    read: (lines, recorder) => read(lines, recorder, state),
  };
  return { adapter, checkpoint: state.checkpoint };
}
