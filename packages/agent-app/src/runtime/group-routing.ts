export interface GroupMember{id:string;name:string;title?:string|null}
export interface HandoffAssignment{id:string;name:string;text:string;next?:Array<{id:string;name:string}>}
const clean=(v:string)=>v.trim().replace(/\s+/g,' ');
export function groupInstructions(members:GroupMember[]):string{
 const eligible=members.map(m=>`@${m.name}${m.title?` (${m.title})`:''}`).join(', ');
 return `You are coordinating a group. Delegate only to these eligible agents: ${eligible||'none'}. To hand off work, put a contiguous final block at the end of your answer with one line per assignment, using @Name: task. For a sequential route, use @Name → @Next: task. Do not treat prose, quotes, email addresses or code blocks as handoffs.`;
}
export function parseHandoffs(answer:string,members:GroupMember[]):{assignments:HandoffAssignment[];error?:string}{
 if(typeof answer!=='string'||answer.length>200_000)return {assignments:[],error:'The answer is too long.'};
 const eligible=members,byName=new Map<string,GroupMember[]>();for(const m of eligible){const k=clean(m.name).toLocaleLowerCase();byName.set(k,[...(byName.get(k)??[]),m]);}
 const lines=answer.trimEnd().split(/\r?\n/),blocked=new Set<number>();let fence=false;lines.forEach((line,i)=>{if(/^\s*```/.test(line)){fence=!fence;blocked.add(i);}else if(fence||/^\s*>/.test(line))blocked.add(i);});
 const re=/^\s*@([^:→]{1,120}?)(?:\s*(?:→|->)\s*@([^:]{1,120}))?\s*:\s*(\S[\s\S]{0,4000}?)\s*$/u;const found:Array<{line:number;raw:string;first:string;next?:string;text:string}>=[];
 for(let i=lines.length-1;i>=0;i--){if(blocked.has(i))break;const m=lines[i]!.match(re);if(!m)break;found.unshift({line:i,raw:lines[i]!,first:clean(m[1]!),...(m[2]?{next:clean(m[2]!)}:{}),text:clean(m[3]!)});}
 if(!found.length)return {assignments:[]};if(found.length>8)return {assignments:[],error:'Too many handoffs.'};
 // Only collapse an identical route. A different recipient, reviewer or instruction is distinct.
 const routes=new Set<string>();
 for(let i=0;i<found.length;){
   const {first,next,text}=found[i]!;
   const key=JSON.stringify([first,next,text]);
   if(routes.has(key))found.splice(i,1);
   else{routes.add(key);i++;}
 }
 const assignments:HandoffAssignment[]=[];const used=new Set<string>();
 for(const item of found){const candidates=byName.get(item.first.toLocaleLowerCase())??[];if(candidates.length!==1)return {assignments:[],error:'A handoff names an unavailable or ambiguous agent.'};const target=candidates[0]!;if(used.has(target.id))return {assignments:[],error:'A handoff names the same agent twice.'};used.add(target.id);if(item.text.length>4000)return {assignments:[],error:'A handoff is too long.'};let next: HandoffAssignment['next'];if(item.next){const n=byName.get(item.next.toLocaleLowerCase())??[];if(n.length!==1||n[0]!.id===target.id)return {assignments:[],error:'A sequential handoff route is invalid.'};next=[{id:n[0]!.id,name:n[0]!.name}];}assignments.push({id:target.id,name:target.name,text:item.text,...(next?{next}:{})});}
 const edges=new Map(assignments.map(a=>[a.id,a.next?.[0]?.id]));for(const start of edges.keys()){const seen=new Set<string>();let at:string|undefined=start;while(at){if(seen.has(at))return {assignments:[],error:'A sequential handoff route contains a cycle.'};seen.add(at);at=edges.get(at);}}
 return {assignments};
}
