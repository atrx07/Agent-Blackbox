import type {Recording,Trace} from '../src/model.js';
const picker = document.querySelector('select')!;
const seek = document.querySelector('input')!;
const sessions: Recording[] = await (await fetch('/api/sessions')).json();
for (const s of sessions) picker.add(new Option(`${s.project} / ${s.title}`,s.id));
async function open() {
  const trace: Trace = await (await fetch('/api/sessions/'+picker.value)).json();
  seek.max = String(trace.events.length - 1);
  seek.value = '0';
  function display() {
    const e = trace.events[+seek.value];
    document.querySelector('output')!.textContent = e ? `${e.kind} ${e.file ?? e.demoText ?? ''}` : 'No events';
  }
  seek.oninput = display;
  display();
}
picker.onchange = open;
await open();
