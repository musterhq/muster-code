import React from 'react';
type Cell=number|string;
function num(v:Cell){return typeof v==='number'?v:/^-?\d+(?:\.\d+)?$/.test(v.trim())?Number(v):NaN}
export function SheetChart({values}:{values:Cell[][]}){
 const labels=values[0]?.slice(1)??[];
 if(/^(total|q[1-4]|year|annual|grand total)$/i.test(String(labels.at(-1)).trim()))labels.pop();
 if(labels.length<2||labels.length>12||!labels.every(v=>String(v).trim()))return null;
 const series=values.slice(1).filter(row=>String(row[0]??'').trim()&&!/margin|%|rate/i.test(String(row[0]))&&labels.every((_,j)=>Number.isFinite(num(row[j+1]))));
 if(series.length<2)return null;
 const first=series[0],last=series.at(-1)!;
 const bars=labels.map((_,i)=>num(first[i+1])),line=labels.map((_,i)=>num(last[i+1]));
 const max=Math.max(0,...bars,...line),min=Math.min(0,...bars,...line);
 if(max===min)return null;
 const y=(n:number)=>173-145*(n-min)/(max-min),step=454/labels.length,x=(i:number)=>58+step*(i+.5);
 return <figure className="sheet-chart"><div><strong>Overview</strong><small>{first[0]}</small><small>{last[0]}</small></div>
 <svg viewBox="0 0 530 207" role="img" aria-label={String(first[0])+' and '+last[0]}>
 {[0,1,2,3].map(k=><g key={k}><path d={'M54 '+(28+145*k/3)+'h462'} stroke="#e4e9ee"/><text fontSize="11" textAnchor="end" x="48" y={32+145*k/3} fill="#63778a">{Number((max-(max-min)*k/3).toPrecision(3))}</text></g>)}
 {bars.map((n,i)=><g key={i}><rect x={x(i)-step*.205} y={Math.min(y(n),y(0))} width={step*.41} height={Math.abs(y(n)-y(0))} rx="3" fill="#82cdb7"/><text x={x(i)} y="196" textAnchor="middle" fontSize="12" fill="#596d7c">{String(labels[i]).slice(0,Math.max(3,Math.floor(step/8)))}</text></g>)}
 <polyline points={line.map((n,i)=>x(i)+','+y(n)).join(' ')} stroke="#7357bc" strokeWidth="3" fill="none"/>
 {line.map((n,i)=><circle key={i} cx={x(i)} cy={y(n)} r="5" fill="#7357bc" stroke="white" strokeWidth="2"/>)}
 </svg></figure>
}
