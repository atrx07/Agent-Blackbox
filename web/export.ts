import type {Trace} from '../src/model.js';
import { analyze, context } from '../src/core/analysis.js';
import { clock, format, money } from './format.js';

function metrics(trace:Trace) {
  const a = analyze(trace);
  return [ ['Duration', clock(trace.duration)], ['Events', format(trace.events.length)], ['Tool calls', format(a.tools)],
    ['Failures', format(a.errors)], ['Total tokens', a.points.length ? format(a.total) : '—'],
    ['Est. cost', a.points.length ? money(a.cost) : '—'] ];
}

// Rebuild rather than serializing the UI. Never include labels, paths, dates, or demo annotations.
export function report(trace:Trace, demo=false) {
  const {history,insights, fallback} = analyze(trace);
  const files = new Map(history.map(([file],i)=>[file,`File ${i+1}`]));
  const commands = new Map<string,number>();
  const rows = trace.events.map((e,i)=>{
    if (e.command && !commands.has(e.command)) commands.set(e.command, commands.size+1);
    const target = e.file ? files.get(e.file) : e.command ? `Command ${commands.get(e.command)}` : '';
    const kind = ['Prompt','Assistant','Tool','Read','Command','Edit'].find(k=>k===e.kind) ?? 'Other';
    const result = e.result === 'Failed' ? 'Failed' : e.result === 'Passed' ? 'Passed' : '—';
    return `<tr id="e${i}"><td>${i+1}</td><td>${clock(e.at)}</td><td>${kind}</td><td>${target}</td><td>${result}${e.retryOf == null ? '' : ` · retry of #${e.retryOf+1}`}</td><td>${e.usage ? format(context(e.usage)) : '—'}</td><td>${e.usage ? format(e.usage.output) : '—'}</td></tr>`;
  });
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>Agent Blackbox · Redacted report</title><style>
body{font:16px/1.6 system-ui;background:#f6f8fc;color:#182539;max-width:1000px;margin:42px auto;padding:0 20px}section{display:flex;gap:24px;flex-wrap:wrap}b{display:block;font-size:24px}table{width:100%;text-align:left;background:white;border-collapse:collapse;font-variant-numeric:tabular-nums}td,th{padding:9px;border-bottom:1px solid #dee3ed}tr:target{background:#d8ebff}a{color:#2256ba}div{overflow:auto}</style>
<strong>AGENT BLACKBOX / REDACTED${demo?' / SYNTHETIC DEMO':''}</strong><h1>Session report</h1>
<section>${metrics(trace).map(([k,v])=>`<span>${k}<b>${v}</b></span>`).join('')}</section>
<p>Counts include cached inputs. Cost is an API estimate${fallback?' using fallback rates for unknown models':''}. ${trace.malformed} malformed lines skipped.</p>
<h2>Insights</h2>${insights.map(s=>`<p>${s.label}: ${s.indices.map(i=>`<a href="#e${i}">#${i+1}</a>`).join(' ')}</p>`).join('') || 'No patterns flagged.'}
<h2>Timeline</h2><div><table><thead><tr><th>#</th><th>Elapsed</th><th>Activity</th><th>Target</th><th>Result</th><th>Context</th><th>Output</th></tr></thead><tbody>${rows.join('')}</tbody></table></div></html>`;
}

export function drawCard(canvas:HTMLCanvasElement, trace:Trace, demo:boolean) {
  canvas.width = 1200; canvas.height = 630;
  const g = canvas.getContext('2d')!;
  g.fillStyle='#111f36'; g.fillRect(0,0,1200,630);
  g.fillStyle='#579dff'; g.fillRect(0,0,16,630);
  function text(label:string,x:number,y:number,size:number,muted=false) {
    g.font=`${muted?500:650} ${size}px system-ui`;
    g.fillStyle=muted?'#b8c8e0':'#ffffff'; g.fillText(label,x,y,335);
  }
  text('Agent Blackbox',74,96,40);
  text(demo?'SYNTHETIC DEMO':'REDACTED SUMMARY',846,93,24,true);
  g.fillStyle='#344563'; g.fillRect(74,151,1052,2);
  metrics(trace).forEach(([k,v],i)=>{
    const x=74+i%3*365, y=235+Math.floor(i/3)*184;
    text(k,x,y,28,true); text(v,x,y+80,60);
  });
  text('CLAUDE CODE   /   SESSION REPLAY',74,583,19,true);
}
