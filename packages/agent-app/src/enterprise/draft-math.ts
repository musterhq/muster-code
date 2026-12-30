export const address=(r:number,c:number)=>String.fromCharCode(65+c)+(r+1);
export function calculateGrid(rows:string[][]){
 const cache=new Map<string,number>(),stack=new Set<string>();
 function read(r:number,c:number):number{
  const id=address(r,c),raw=rows[r]?.[c]?.trim();
  if(cache.has(id))return cache.get(id)!;
  if(raw===undefined||stack.has(id)||stack.size>60)throw Error('Check reference '+id);
  if(!raw.startsWith('=')){
   if(raw&&!/^-?\d+(?:\.\d+)?%?$/.test(raw))throw Error('Number expected at '+id);
   return Number(raw.replace('%',''))/(raw.endsWith('%')?100:1);
  }
  stack.add(id);
  try{
   const expr=raw.slice(1).toUpperCase();
   if(expr.length>300)throw Error('Formula too long');
   let i=0;
   function atom():number{
    let m=/^(SUM|AVERAGE|MIN|MAX)\(([A-Z])([1-9]\d{0,2}):([A-Z])([1-9]\d{0,2})\)/.exec(expr.slice(i));
    if(m){
     i+=m[0].length;const values:number[]=[];
     for(let y=+m[3]-1;y<+m[5];y++)for(let x=m[2].charCodeAt(0)-65;x<=m[4].charCodeAt(0)-65;x++)values.push(read(y,x));
     if(!values.length)throw Error('Check range');
     const sum=values.reduce((a,b)=>a+b,0);
     return m[1]==='SUM'?sum:m[1]==='MIN'?Math.min(...values):m[1]==='MAX'?Math.max(...values):sum/values.length;
    }
    m=/^([A-Z])([1-9]\d{0,2})/.exec(expr.slice(i));
    if(m){i+=m[0].length;return read(+m[2]-1,m[1].charCodeAt(0)-65)}
    m=/^\d+(?:\.\d+)?%?/.exec(expr.slice(i));
    if(!m)throw Error('Unsupported formula');
    i+=m[0].length;return Number(m[0].replace('%',''))/(m[0].endsWith('%')?100:1);
   }
   function term(){let n=atom();while(expr[i]==='*'||expr[i]==='/'){const op=expr[i++],v=atom();n=op==='*'?n*v:n/v}return n}
   let n=term();while(expr[i]==='+'||expr[i]==='-'){const op=expr[i++],v=term();n=op==='+'?n+v:n-v}
   if(i!==expr.length||!Number.isFinite(n))throw Error('Invalid formula');
   cache.set(id,n);return n;
  }finally{stack.delete(id)}
 }
 return rows.map((row,r)=>row.map((cell,c)=>{try{return cell.trim().startsWith('=')?read(r,c):cell}catch{return '#CHECK!'}}))
}
export async function workbook(rows:string[][],title:string){
 const {default:Excel}=await import('exceljs');
 const book=new Excel.Workbook(),ws=book.addWorksheet('Forecast'),out=calculateGrid(rows);
 ws.views=[{state:'frozen',ySplit:1,xSplit:1}];
 rows.forEach((row,r)=>row.forEach((text,c)=>{
  const cell=ws.getCell(r+1,c+1),v=out[r][c];
  if(typeof v==='number')cell.value={formula:text.trim().slice(1).toUpperCase(),result:v};
  else if(/^-?\d+(?:\.\d+)?%?$/.test(text.trim())){
   const percent=text.trim().endsWith('%');cell.value=Number(text.replace('%',''))/(percent?100:1);
   if(percent)cell.numFmt='0.00%';
  }else cell.value=text;
  ws.getColumn(c+1).width=Math.max(ws.getColumn(c+1).width||15,Math.min(48,text.length+4));
  if(!r){cell.font={bold:true,color:{argb:'FFFFFFFF'}};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF193A37'}}}
 }));
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));a.download=title+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
