export interface Step {id:string; label:string; decision:boolean}
interface Edge {from:number; to:number; label:string}
export interface Workflow {steps:Step[]; edges:Edge[]; fork:number; vertical:boolean}

/** Only restyle an unambiguous chain, optionally ending in a two-way fork and a return.
 * Styles, subgraphs, arbitrary shapes and links stay with the original source renderer. */
export function inlineWorkflow(source:string):Workflow | null {
  if(source.length>1800) return null;
  const header=/^\s*(?:graph|flowchart)\s+(LR|TD|TB)\s*(?:;|\n)/.exec(source);
  if(!header) return null;
  const steps:Step[]=[], edges:Edge[]=[];
  for(const line of source.slice(header[0].length).split(/[;\n]/)) {
    if(!line.trim()) continue;
    let previous=-1;
    for(const part of line.split('-->')) {
      const match=/^\s*(?:\|([\w -]{1,8})\|\s*)?([A-Za-z][\w]*)(?:\[([\p{L}\p{N} ?._-]{1,16})\]|\{([\p{L}\p{N} ?._-]{1,16})\})?\s*$/u.exec(part);
      if(!match || (match[1] && previous<0)) return null;
      const [,edgeLabel,id,box,diamond]=match;
      const label=(box??diamond??id).trim();
      if(!label || label.length>16 || (diamond && label.length>14)) return null;
      let index=steps.findIndex(step=>step.id===id);
      if(index<0) {index=steps.length;steps.push({id,label,decision:!!diamond});}
      else if(box || diamond) return null;
      if(previous>=0) edges.push({from:previous,to:index,label:edgeLabel??''});
      previous=index;
    }
  }
  if(steps.length<3 || steps.length>6) return null;
  const fork=steps.findIndex(step=>step.decision);
  if(fork>=0 && (fork!==steps.length-3 || steps.slice(fork+1).some(step=>step.decision))) return null;
  if(fork>=0 && steps.slice(fork+1).some(step=>step.label.length>12)) return null;
  const forward=edges.filter(e=>e.to>e.from);
  if(forward.length!==steps.length-1 || forward.some((e,i)=>e.to!==i+1 || e.from!==(fork>=0?Math.min(i,fork):i) || (e.label && e.from!==fork))) return null;
  const rest=edges.filter(e=>e.to<=e.from);
  if(rest.length>1 || rest.some(e=>fork<1 || e.from!==steps.length-1 || e.to>=fork || e.label)) return null;
  return {steps,edges,fork,vertical:header[1]!=='LR'};
}
