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

// Keep the source strings in the adapter only. File and command ordinals are independent.
function ordinalTable() {
  const ordinals = new Map<string, number>();
  return (value: unknown) => {
    const key = identifier(value);
    if (key === undefined) return;
    if (!ordinals.has(key)) ordinals.set(key, ordinals.size + 1);
    return ordinals.get(key);
  };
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

async function read(lines: Lines, recorder: Recorder) {
  const file = ordinalTable();
  const command = ordinalTable();
  const calls = new Map<string, EventId>();
  const results = new Set<string>();
  const responses = new Map<string, EventId>();
  const seen = new Set<string>();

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
    const uuid = identifier(row.uuid);
    if (uuid) {
      if (seen.has(uuid)) continue;
      seen.add(uuid);
    }
    if (typeof row.timestamp === 'string') recorder.advance(Date.parse(row.timestamp));

    const message = object(row.message);
    const content = message.content;
    const blocks = Array.isArray(content) ? content.map(object) :
      typeof content === 'string' ? [{ type: 'text', text: content }] : [];
    const response = assistant ? identifier(message.id) : undefined;
    let activityId = response ? responses.get(response) : undefined;
    for (const block of blocks) {
      if (block.type === 'tool_result') {
        const id = identifier(block.tool_use_id);
        if (id && results.has(id)) continue;
        if (id) results.add(id);
        const callId = id ? calls.get(id) ?? null : null;
        recorder.emit({ type: 'tool.result', callId, failed: block.is_error === true });
      } else if (assistant && block.type === 'tool_use') {
        const id = identifier(block.id);
        if (id && calls.has(id)) continue;
        const tool = tools.find(name => name === block.name) ?? 'Other tool';
        const op = operation(tool);
        const input = object(block.input);
        const target = op === 'command' ? command(input.command)
          : op === 'read' || op === 'edit' ? file(input.file_path ?? input.notebook_path) : undefined;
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

export const claude: Adapter = { provider: 'claude-code', read };
