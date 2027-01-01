import { claude } from './adapters/claude.js';
import { capture, replay } from './core/index.js';
import type { Recording, Trace } from './model.js';

export const demo: Recording = { id: 'demo', project: 'atlas-web', title: 'Fix checkout validation',
  modified: Date.parse('2026-12-18T14:32:00Z'), demo: true };

// An entirely synthetic recording. Display text is joined AFTER parsing and never read from disk.
const steps: [number, string, string, number?, boolean?][] = [
  [0, 'Prompt', 'Fix the checkout form. Empty addresses still pass validation.'],
  [12, 'Assistant', 'I’ll trace the submit handler and reproduce the failure.'],
  [21, 'Read', 'CheckoutForm.tsx', 3],
  [36, 'Read', 'validation.ts', 2],
  [48, 'Grep', 'Find address validators', 4],
  [68, 'Read', 'checkout.test.ts', 2],
  [92, 'Bash', 'npm test -- checkout', 19, true],
  [128, 'Assistant', 'The address check accepts whitespace. I’ll add a regression test.'],
  [152, 'Edit', 'checkout.test.ts', 4],
  [183, 'Read', 'validation.ts', 3],
  [194, 'Edit', 'validation.ts', 5],
  [217, 'Bash', 'npm test -- checkout', 23, true],
  [267, 'Read', 'CheckoutForm.tsx', 4],
  [291, 'Read', 'validation.ts', 3],
  [305, 'Read', 'address.ts', 2],
  [319, 'Edit', 'validation.ts', 6],
  [349, 'Edit', 'CheckoutForm.tsx', 4],
  [373, 'Bash', 'npm test -- checkout', 24],
  [418, 'Assistant', 'Checkout tests pass. Blank addresses are now rejected.'],
  [445, 'Prompt', 'Check the shipping form for the same issue.'],
  [469, 'Read', 'ShippingForm.tsx', 3],
  [482, 'Read', 'address.ts', 3],
  [507, 'Edit', 'ShippingForm.tsx', 4],
  [535, 'Write', 'shipping.test.ts', 5],
  [551, 'Bash', 'npm run typecheck', 32],
  [598, 'Bash', 'npm test', 49],
  [672, 'Assistant', 'Both forms use the shared validator. All 42 tests pass.']
];

export async function example(): Promise<Trace> {
  const lines: string[] = [];
  function add(t: number, type: string, block: object, extra = {}) {
    lines.push(JSON.stringify({type, timestamp: new Date(demo.modified + (t - 672) * 1000),
      message: {content:[block], ...extra}}));
  }
  let context = 2600;
  steps.forEach(([t, name, text, seconds, fail], i) => {
    if (name === 'Prompt') return add(t, 'user', {type:'text', text});
    const id = `step-${i}`;
    const input = name === 'Bash' ? {command:text} : {file_path:text};
    const block = seconds ? {type:'tool_use', name, input, id} : {type:'text', text};
    const growth = [420,165,2110,830,218,940,3610][i%7];
    add(t, 'assistant', block, {id, model:'claude-opus-5-6', usage:{input_tokens: growth,
      cache_read_input_tokens:context, output_tokens: 120 + (i*173)%835}});
    context += growth + 380;
    if (seconds) add(t+seconds, 'user', {type:'tool_result', tool_use_id:id, is_error:!!fail});
  });
  const timeline = replay(await capture(claude, lines));
  const events = timeline.events.map((event, i) => {
    const text = steps[i][2];
    return event.file ? { ...event, file: text } : { ...event, demoText: text };
  });
  return { ...timeline, events };
}
