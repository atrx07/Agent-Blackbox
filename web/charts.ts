import type { Analysis } from '../src/core/analysis.js';
import { clock, format } from './format.js';

export function compact(n:number) {
  return new Intl.NumberFormat('en-US',{notation:'compact', maximumFractionDigits:1}).format(n);
}
export function plot(container:HTMLElement, points:Analysis['points'], metric:'context'|'total', jump:(index:number)=>void) {
  if (!points.length) {container.textContent = 'No usage recorded.'; return;}
  const peak = points.reduce((m,p)=>Math.max(p[metric],m),1);
  const step = 10**Math.floor(Math.log10(peak/3));
  const tick = Math.max(1,Math.ceil(peak/3/step)*step);
  const x = (i:number)=>points.length===1 ? 50 : 100*i/(points.length-1);
  const y = (i:number)=>100 - points[i][metric]*100/(tick*3);
  const line = points.map((_,i)=>`${x(i)},${y(i)}`).join(' ');
  container.innerHTML = `<div class="graph">
    ${[0,1,2,3].map(i=>`<div class="gridline" style="bottom:${100*i/3}%"><span>${compact(i*tick)}</span></div>`).join('')}
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="var(--series)" stop-opacity=".23"/><stop offset="1" stop-color="var(--series)" stop-opacity=".02"/></linearGradient></defs>
      <polygon fill="url(#fade)" points="0,100 ${line} 100,100"/>
      <polyline stroke="var(--series)" stroke-width="2.4" vector-effect="non-scaling-stroke" stroke-linejoin="round" fill="none" points="${line}"/>
    </svg>
    ${Array.from({length:Math.min(points.length,5)},(_,t)=>{
      const i = Math.round(t*(points.length-1)/Math.min(4,points.length-1 || 1));
      return `<span class="axis" style="left:${x(i)}%">${i+1}</span>`;
    }).join('')}
    <div class="guide"><i></i></div><div class="bubble"></div>
    <input type="range" min="0" max="${points.length-1}" aria-label="Response, press Enter to jump">
  </div><div class="axisLabel">Response number</div>`;
  const guide=container.querySelector<HTMLElement>('.guide')!;
  const bubble=container.querySelector<HTMLElement>('.bubble')!;
  const range=container.querySelector('input')!;
  const rangeWidth = () => range.clientWidth || 1;
  function show(i:number, hover=true) {
    range.value=String(i);
    guide.style.left=`${x(i)}%`;
    guide.querySelector('i')!.style.top=`${y(i)}%`;
    const label=`#${i+1} · ${clock(points[i].at)} · ${format(points[i][metric])} tokens`;
    range.setAttribute('aria-valuetext',label);
    bubble.textContent=label;
    bubble.style.left=`clamp(56px, ${x(i)}%, 100% - 90px)`;
    bubble.hidden=!hover;
    guide.classList.toggle('hover',hover);
  }
  const end=points.length-1;
  range.onpointermove=e=>show(Math.round(Math.min(1,Math.max(0,e.offsetX/rangeWidth()))*end));
  range.oninput=()=>show(+range.value);
  range.onfocus=()=>show(+range.value);
  range.onblur=()=>show(end,false);
  range.onpointerleave=()=>{if(document.activeElement!==range) show(end,false);};
  range.onclick=()=>jump(points[+range.value].index);
  range.onkeydown=e=>{if (e.key==='Enter') jump(points[+range.value].index);};
  show(end,false);
}

// Columns are equal-sized windows in event order. Intensity encodes touches per cell.
export function heatmap(container:HTMLElement, history:Analysis['history'], length:number, open:(i:number)=>void) {
  container.replaceChildren();
  const columns = Math.min(length,12);
  history.forEach(([file, indices], i)=>{
    const row=document.createElement('button');
    row.className='file';
    const label=document.createElement('span');
    label.textContent=file;
    const cells=document.createElement('span');
    cells.className='cells';
    const counts=Array<number>(columns).fill(0);
    for (const index of indices) counts[Math.floor(index*columns/length)]++;
    counts.forEach((n,col)=>{
      const cell=document.createElement('i');
      cell.className='heat'+Math.min(n,3);
      cell.title=`Events ${Math.ceil(col*length/columns)+1}–${Math.ceil((col+1)*length/columns)}: ${n} touches`;
      cells.append(cell);
    });
    row.setAttribute('aria-label',`${file}, ${indices.length} touches. Open history`);
    row.append(label,cells,String(indices.length));
    row.onclick=()=>open(i);
    container.append(row);
  });
  if (!history.length) container.textContent='No file activity.';
}
