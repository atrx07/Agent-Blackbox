// Simple stroke icons share a 24-unit view box.
const paths:Record<string,string> = {
  sessions:'M4 6h16M4 12h16M4 18h16', down:'m6 9 6 6 6-6', right:'m9 6 6 6-6 6', close:'M6 6l12 12M6 18 18 6',
  shield:'M12 3 4 6v6q0 5 8 9 8-4 8-9V6z M8.5 12l2.5 2.5 5-5', moon:'M20.5 14A9 9 0 0 1 10 3.5a9 9 0 1 0 10.5 10.5Z',
  folder:'M2.5 6q0-2 2-2h5l2 3h8q2 0 2 2v9q0 2-2 2h-15q-2 0-2-2z', calendar:'M5 5h14q2 0 2 2v11q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4', card:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M3 15l5-5 6 6 3-3 4 4M16 8h.5',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2', tokens:'m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  dollar:'M12 2v20M17 6H9a3 3 0 0 0 0 6h6a3 3 0 0 1 0 6H7', terminal:'m4 6 6 6-6 6m8 0h8',
  warning:'M10 4q2-3 4 0l8 14q1 2-2 2H4q-3 0-2-2zM12 9v4m0 3v.3',
  pulse:'M2 12h5l3-9 4 18 3-9h5', prev:'M5 5v14M19 5 9 12l10 7z', next:'M19 5v14M5 5l10 7-10 7z',
  play:'M7 4v16l13-8z', pause:'M8 5v14M16 5v14', chart:'M3 4v16h18M6 15l5-6 4 3 6-8', table:'M3 4h18v16H3zM3 10h18M3 15h18M10 10v10',
  insight:'M9 17h6q0-2 2-4a7 7 0 1 0-10 0q2 2 2 4M10 21h4', grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  Prompt:'M5 4h14q2 0 2 2v10q0 2-2 2H9l-6 3V6q0-2 2-2z', Assistant:'m10 4 2.5 7L19 13l-6.5 2L10 22l-2-7-6-2 6-2zM19 2v6m-3-3h6',
  Read:'M5 3h9l5 5v13H5zM13 3v6h6M9 13h6M9 17h4', Edit:'M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4',
  Tool:'M15 3a6 6 0 0 0-6 8L3 17a3 3 0 0 0 4 4l6-6a6 6 0 0 0 8-7l-4 4-4-4 4-5z',
  repeat:'M5 8q1-3 5-3h10l-3-3m3 3-3 3M19 16q-1 3-5 3H4l3 3m-3-3 3-3',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6', filter:'M3 6h18M6 12h12M9 18h6',
};
export const icon=(name:string,size=18)=>`<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${name==='play'?'currentColor':'none'}" stroke="currentColor" stroke-width="${name==='pause'?4:1.8}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
