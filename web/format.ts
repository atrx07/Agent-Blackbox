export const clock = (ms: number) => {
  const s = Math.floor(ms/1000);
  return [Math.floor(s/60), s%60].map(x=>String(x).padStart(2,'0')).join(':');
};
export const money = (n:number) => n > 0 && n < .01 ? '<$0.01' : `$${n.toFixed(2)}`;
export const format = (n:number) => n.toLocaleString('en-US');
