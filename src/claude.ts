import type { Activity, Timeline, Usage } from './core/timeline.js';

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
function aliaser(label: string) {
  const aliases = new Map<string, string>();
  return (key: unknown) => {
    if (typeof key !== 'string' || !key.trim()) return;
    if (!aliases.has(key)) aliases.set(key, `${label} ${String(aliases.size + 1).padStart(2, '0')}`);
    return aliases.get(key);
  };
}

export async function parseClaude(lines: AsyncIterable<string> | Iterable<string>): Promise<Timeline> {
  const events: Activity[] = [];
  const file = aliaser('File'), command = aliaser('Command');
  const calls = new Map<string, number>();
  const failed = new Map<string, number>();
  const messages = new Map<string, Activity>();
  const seen = new Set<string>();
  let start: number | undefined, duration = 0, malformed = 0;
  const key = (e: Activity) => e.command || e.file ? `${e.tool}:${e.command ?? e.file}` : undefined;

  for await (const line of lines) {
    if (!line.trim()) continue;
    let row: Fields;
    try { row = object(JSON.parse(line)); } catch { malformed++; continue; }
    const assistant = row.type === 'assistant';
    if (!assistant && row.type !== 'user') continue;
    if (typeof row.uuid === 'string' && row.uuid) {
      if (seen.has(row.uuid)) continue;
      seen.add(row.uuid);
    }
    const message = object(row.message);
    const content = message.content;
    const blocks = Array.isArray(content) ? content.map(object) :
      typeof content === 'string' ? [{type: 'text', text: content}] : [];
    const stamp = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN;
    if (Number.isFinite(stamp)) {
      start ??= stamp;
      duration = Math.max(duration, stamp - start);
    }
    const at = duration;
    const first = events.length;
    for (const b of blocks) {
      if (b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
        const index = calls.get(b.tool_use_id);
        if (index === undefined) continue;
        const e = events[index];
        if (e.result) continue;
        e.result = b.is_error === true ? 'Failed' : 'Passed';
        e.duration = at - e.at;
        const target = key(e);
        if (target && e.result === 'Failed') failed.set(target, index);
      } else if (assistant && b.type === 'tool_use') {
        const tool = tools.find(t => t === b.name) ?? 'Other tool';
        const input = object(b.input);
        const kind = tool === 'Bash' || tool === 'PowerShell' ? 'Command' : tool === 'Read' ? 'Read'
          : ['Write','Edit','MultiEdit','NotebookEdit'].includes(tool) ? 'Edit' : 'Tool';
        if (typeof b.id === "string" && calls.has(b.id)) continue;
        const e: Activity = { kind, tool, at };
        if (kind === 'Command') e.command = command(input.command);
        if (kind === 'Read' || kind === 'Edit') e.file = file(input.file_path ?? input.notebook_path);
        const target = key(e);
        if (target && failed.has(target)) {
          e.retryOf = failed.get(target);
          failed.delete(target);
        }
        if (typeof b.id === 'string') {
          calls.set(b.id, events.length);
        }
        events.push(e);
      } else if (b.type === 'text' && typeof b.text === 'string' && b.text.trim() && (assistant || !row.isMeta)) {
        events.push({kind: assistant ? 'Assistant' : 'Prompt', at});
      }
    }
    // One response may span multiple JSONL records with cumulative usage.
    const u = assistant && usage(message);
    if (u) {
      const id = typeof message.id === 'string' && message.id;
      let event = id && messages.get(id);
      if (!event) {
        if (events.length === first) events.push({kind:'Assistant', at});
        event = events[first];
        if (id) messages.set(id, event);
      }
      event.usage = u;
    }
  }
  return {events, duration, malformed};
}
