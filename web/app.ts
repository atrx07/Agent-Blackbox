import type {Activity,Recording,Trace} from '../src/model.js';
import { analyze, context, type Analysis } from '../src/core/analysis.js';
import { clock, format, money } from './format.js';
import {drawCard, report} from './export.js';
import {compact, heatmap, plot} from './charts.js';
import {icon} from './icons.js';

const $ = <T extends HTMLElement=HTMLElement>(selector:string)=>document.querySelector<T>(selector)!;
for (const i of document.querySelectorAll<HTMLElement>('[data-icon]')) i.innerHTML=icon(i.dataset.icon!);
const filter=$<HTMLSelectElement>('#filter'), seek=$<HTMLInputElement>('#seek');
const dialog=$<HTMLDialogElement>('dialog'), detail=$('#detail');
const list=$('#events'), play=$<HTMLButtonElement>('#play');
let sessions:Recording[]=[], current:Recording, trace:Trace, analysis:Analysis;
let visible:number[]=[], position=0, timer=0, request=0;
const date=(s:Recording)=>new Date(s.modified).toLocaleDateString('en-US',{day:'numeric',month:'short',year:'numeric'});
const time=(s:Recording)=>new Date(s.modified).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
function modal(heading:string) {
  stop(); detail.replaceChildren();
  $('dialog h2').textContent=heading;
  if (!dialog.open) dialog.showModal();
  detail.scrollTop=0;
}
$('#close').onclick=()=>dialog.close();
dialog.onclick=e=>{if(e.target===dialog && !dialog.matches(':hover')) dialog.close();};
$('#theme').onclick=()=>{
  const dark=document.documentElement.dataset.theme==='dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme=dark?'light':'dark';
};
let indexed = false;
let lastRead: string | null = null;
const indexNotes = new Map([
  ['initial', 'This recording was indexed for the first time.'],
  ['hit', 'This recording was loaded from the index without reading transcript contents.'],
  ['append', 'The earlier bytes matched. Only the new or unfinished lines were parsed.'],
  ['rebuild', 'The recording changed. Its index was rebuilt.'],
]);
$('#privacy').onclick=()=>{
  modal('Local only');
  const status = current?.demo ? 'The demo is never indexed.' : indexNotes.get(lastRead ?? '') ?? '';
  const storage = indexed
    ? 'Index on. SQLite stores anonymous events, timing, file metadata and keyed lookup tags for opened recordings. Stop the server and run npm run index:clear to clear the index.'
    : 'Index off. Recordings are processed in memory.';
  detail.innerHTML=`<p>Blackbox reads recordings on this computer. Only event types, anonymous labels, timing and token counts reach this page for local sessions. The demo uses invented text.</p><p>${storage} ${status}</p><p>Exports omit dates, project names and all message content. Timing and activity patterns may still be recognizable. Review before sharing.</p>`;
};
function link(label:string, info:string, action:()=>void) {
  const b=document.createElement('button'); b.className='link';
  const title=document.createElement('strong'),meta=document.createElement('span');
  title.textContent=label; meta.textContent=info;
  b.append(title,meta); b.onclick=()=>{dialog.close();action();};
  detail.append(b);
}
$('#choose').onclick=()=>{
  modal('Sessions');
  detail.innerHTML='<p>Grouped by project and last modified date</p>';
  for (const [name,group] of Object.entries(Object.groupBy(sessions,s=>s.project))) {
    const h=document.createElement('h3');h.textContent=name;detail.append(h);
    for (const [day,items] of Object.entries(Object.groupBy(group!,date))) {
      const label=document.createElement('p');label.textContent=day;detail.append(label);
      for(const s of items!) link(s.title+(s.demo?' · Demo':''),time(s)+(s.id===current?.id?' ✓':''),()=>load(s));
    }
  }
};
function stop() {
  clearInterval(timer);timer=0;play.innerHTML=icon('play');play.setAttribute('aria-label','Play events');
}
function move(to:number,scroll=true) {
  if(!visible.length) return;
  position=Math.min(visible.length-1,Math.max(0,to));
  seek.value=String(position);
  const e=trace.events[visible[position]];
  seek.setAttribute('aria-valuetext',`${position+1} of ${visible.length}, ${e.kind}, ${clock(e.at)}`);
  seek.style.setProperty('--progress',`${100*position/Math.max(1,visible.length-1)}%`);
  $('#time').innerHTML=`<b>${clock(e.at)}</b> / ${clock(trace.duration)}`;
  $<HTMLButtonElement>('#prev').disabled=position===0;
  $<HTMLButtonElement>('#next').disabled=position===visible.length-1;
  list.querySelector('[aria-current]')?.removeAttribute('aria-current');
  const row=list.children[position] as HTMLElement;
  row.setAttribute('aria-current','step');
  if (scroll) {
    const y=row.offsetTop-list.offsetTop;
    if (y<list.scrollTop || y+row.offsetHeight>list.scrollTop+list.clientHeight) list.scrollTop=y-list.clientHeight/3;
  }
  if(position===visible.length-1) stop();
}
seek.oninput=()=>{stop();move(+seek.value);};
$('#prev').onclick=()=>{stop();move(position-1);};
$('#next').onclick=()=>{stop();move(position+1);};
play.onclick=()=>{
  if(timer) return stop();
  if(position===visible.length-1) move(0);
  play.innerHTML=icon('pause');play.setAttribute('aria-label','Pause events');
  timer=window.setInterval(()=>move(position+1),1000);
};
const target=(e:Activity)=>e.demoText ?? e.file ?? e.command ?? (e.tool?'Input hidden':'Content hidden');
function jump(index:number) {
  stop();
  if (!visible.includes(index)) {filter.selectedIndex=0;timeline();}
  move(visible.indexOf(index));
  (list.children[position] as HTMLElement).focus({preventScroll:true});
  if (window.innerWidth<900) $('.timeline').scrollIntoView();
}
function history(title:string, indices:number[]) {
  modal(title);
  for(const index of indices) {
    const e=trace.events[index];
    link(`${clock(e.at)} · ${e.tool??e.kind} · ${target(e)}`,`#${index+1} ${e.result??''}`,()=>jump(index));
  }
}
function inspect(index:number) {
  const e=trace.events[index],u=e.usage;
  modal(`#${index+1} · ${e.tool??e.kind}`);
  const t=document.createElement('h3');t.textContent=target(e);detail.append(t);
  const facts=[['Elapsed',clock(e.at)],['Activity',e.kind]];
  if(e.tool) facts.push(['Result',e.result??'Not recorded'],['Tool time',e.duration==null?'—':`${e.duration/1000}s`]);
  if(u) facts.push(['Model',u.model],['Input',format(u.input)],['Cache read',format(u.cached)],['Cache write',format(u.created)],['Output',format(u.output)]);
  for (const [name,value] of facts) {
    const p=document.createElement('p');p.className='fact';p.textContent=name;
    const b=document.createElement('strong');b.textContent=value;p.append(b);detail.append(p);
  }
  const previous=e.retryOf;
  if(previous!==undefined) link('Previous failed attempt',`#${previous+1} →`,()=>jump(previous));
  const file=analysis.history.find(([name])=>name===e.file);
  if(file) link('File history',`${file[1].length} touches →`,()=>history(...file));
}
function timeline() {
  stop(); list.replaceChildren();list.scrollTop=0;
  const matches=(e:Activity)=>[true,e.kind==='Prompt',e.kind==='Assistant',!!e.tool,e.kind==='Edit',e.kind==='Command',e.result==='Failed',e.retryOf!=null][filter.selectedIndex];
  visible=[];
  const fragment=document.createDocumentFragment();
  trace.events.forEach((e,index)=>{
    if(!matches(e)) return;
    const pos=visible.length;visible.push(index);
    const row=document.createElement('button');row.className='row '+e.kind;
    const glyph=e.kind==='Command'?'terminal':e.tool==='Grep'?'search':e.kind;
    const status=(e.retryOf!=null?'<span class="retry">↻ Retry</span>':'')+(e.result==='Failed'?'<span class="fail">× Failed</span>':'');
    row.innerHTML=`<time>${clock(e.at)}</time><i>${icon(glyph,16)}</i><strong></strong><span class="payload"></span><span class="status">${status}</span>${icon('right',15)}`;
    row.querySelector('strong')!.textContent=e.tool??e.kind;
    row.querySelector('.payload')!.textContent=target(e);
    row.onclick=()=>{move(pos,false);inspect(index);};
    fragment.append(row);
  });
  list.append(fragment);
  $('#count').textContent=`${visible.length} events`;
  seek.max=String(Math.max(0,visible.length-1));
  seek.disabled=play.disabled=visible.length<2;
  $('.player').hidden=!visible.length;
  $('#ticks').style.setProperty('--gap', `${100/Math.max(1,Math.min(100,visible.length-1))}%`);
  if (!visible.length) list.innerHTML='<p>No matching events.</p>';
  else move(0);
}
filter.onchange=timeline;
window.addEventListener("resize",()=>{if (visible.length) move(position);});
function graph(metric:'context'|'total') {
  const {points}=analysis;
  for(const key of ['context','total']) $('#'+key).setAttribute('aria-pressed',String(metric===key));
  const peak=points.reduce((n,p)=>Math.max(n,p[metric]),0);
  $('#peak').textContent=points.length?`${compact(peak)} ${metric==='context'?'peak':'total'}`:'';
  plot($('#plot'),points,metric,jump);
}
$('#context').onclick=()=>graph('context');$('#total').onclick=()=>graph('total');
$('#table').onclick=()=>{
  modal('Token usage');
  detail.innerHTML=`<p>Context is input including cache reads and writes. Cumulative adds context and output across responses. Cost uses estimated API rates${analysis.fallback?' with fallback pricing for unknown models':''}.</p><table><tr><th>Time</th><th>Context</th><th>Output</th><th>Cumulative</th></tr>${analysis.points.map(p=>`<tr><td>${clock(p.at)}</td><td>${format(context(trace.events[p.index].usage!))}</td><td>${format(trace.events[p.index].usage!.output)}</td><td>${format(p.total)}</td></tr>`).join('')}</table>`;
};
function render() {
  const a=analysis;
  $('h1').textContent=current.title;
  $('#badge').textContent=current.demo?'Demo':'Redacted';
  $('.meta').innerHTML=`${icon('folder',16)}${current.project}<em></em><b>✳</b>Claude Code<em></em>${icon('calendar',16)}${date(current)} · ${time(current)}`;
  const stats=[['clock','Duration',clock(trace.duration)],['tokens','Total tokens',a.points.length?format(a.total):'—'],['dollar','Est. cost',a.points.length?money(a.cost)+(a.fallback?' *':''):'—'],['terminal','Tool calls',format(a.tools)],['warning','Failures',format(a.errors)]];
  $('#stats').innerHTML=stats.map(([glyph,label,value])=>`<div><span>${icon(glyph,16)}${label}</span><strong>${value}</strong></div>`).join('');
  filter.selectedIndex=0;timeline();graph('context');
  heatmap($('#files'),a.history,trace.events.length,i=>history(...a.history[i]));
  $('#flags').textContent=String(a.insights.length);
  $('#insights').replaceChildren();
  a.insights.forEach(s=>{
    const b=document.createElement('button');b.className='finding';
    const glyph=s.unit==='calls'?'repeat':s.unit==='reads'?'Read':'warning';
    b.innerHTML=`${icon(glyph,17)}${s.label}<span>${s.indices.length} ${s.unit}</span>${icon('right',15)}`;
    b.onclick=()=>history(s.label,s.indices);$('#insights').append(b);
  });
  if(!a.insights.length) $('#insights').innerHTML='<p>No patterns flagged.</p>';
}
function download(data:Blob,name:string) {
  const a=document.createElement('a');a.href=URL.createObjectURL(data);a.download='blackbox-'+name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
$('#export').onclick=()=>download(new Blob([report(trace,current.demo)],{type:'text/html'}),'report.html');
$('#card').onclick=()=>{
  modal('Summary card');
  const canvas=document.createElement('canvas');drawCard(canvas,trace,!!current.demo);
  const b=document.createElement('button');b.className='primary';b.innerHTML=icon('download')+'Download PNG';
  b.onclick=()=>canvas.toBlob(blob=>{if(blob) download(blob,'summary.png');});detail.append(canvas,b);
};
async function load(session:Recording) {
  stop();const n=++request;
  $('#dashboard').hidden=true;$('#message').textContent='Loading recording…';
  try {
    const res=await fetch('/api/sessions/'+session.id);
    if(!res.ok) throw Error();
    const data:Trace=await res.json();
    if(n!==request) return;
    lastRead=res.headers.get('X-Blackbox-Index');
    trace=data;current=session;analysis=analyze(trace);
    $('#message').textContent=[trace.malformed?`${trace.malformed} malformed lines skipped.`:'',analysis.fallback?'* Unknown model: fallback API rates applied.':''].join(' ').trim();
    $('#dashboard').hidden=false;render();
  } catch {if(n===request) $('#message').textContent='Unable to open recording. Choose another session.';}
}
try {
  const res = await fetch('/api/sessions');
  indexed = res.headers.get('X-Blackbox-Index') === 'enabled';
  const label = indexed ? 'Local · Indexed' : 'Local only';
  $('#privacy span').textContent = label;
  $('#privacy').setAttribute('aria-label', label + ' · Privacy and storage');
  sessions=await res.json();
  await load(sessions[0]);
} catch {$('#message').textContent='Could not reach Blackbox. Restart the local server and reload.';}
