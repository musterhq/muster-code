import {DEFAULT_AGENT_ID,type ProjectMember} from '../shared/domains/project-team-protocol.ts';
export interface ProjectLead {id:string;name:string;avatar?:string}
export function selectProjectLead(members:ProjectMember[],preferred?:string|null):{lead?:ProjectLead;reason?:string}{
  const byId=new Map(members.map(m=>[m.id,m]));
  const eligible=(m:ProjectMember)=>m.kind==='agent'&&m.id!==DEFAULT_AGENT_ID&&m.role!=='viewer'&&!m.pendingAt&&!m.revokedAt&&!m.pausedAt;
  let cycle=false;
  const available=members.filter(member=>{
    if(!eligible(member))return false;
    const seen=new Set([member.id]);
    let parent=member.reportsTo;
    while(parent){
      if(seen.has(parent)){cycle=true;return false;}
      seen.add(parent);
      const boss=byId.get(parent);
      if(!boss||boss.pausedAt||boss.revokedAt||boss.pendingAt)return false;
      if(boss.kind!=='agent'||boss.id===DEFAULT_AGENT_ID)break;
      if(!eligible(boss))return false;
      parent=boss.reportsTo;
    }
    return true;
  });
  const lead=(m:ProjectMember)=>({lead:{id:m.id,name:m.name,...(m.avatar?{avatar:m.avatar}:{})}});
  if(preferred){
    const member=available.find(m=>m.id===preferred);
    return member?lead(member):{reason:'The selected lead is unavailable. Choose another project lead.'};
  }
  if(!available.length){
    if(cycle)return {reason:'The reporting line contains a cycle. Fix who reports to whom in Project team, or choose a lead.'};
    // Name who is holding the work up and what to do about it, instead of only saying nobody can lead.
    const held=members.filter(m=>m.kind==='agent'&&m.id!==DEFAULT_AGENT_ID&&m.role!=='viewer'&&(m.pausedAt||m.revokedAt||m.pendingAt)).slice(0,3)
      .map(m=>`${m.name} ${m.revokedAt?'was revoked':m.pendingAt?'is waiting for approval':'is paused'}`);
    return {reason:`No active project agent can lead this work.${held.length?` ${held.join('; ')}.`:''} Resume, restore or approve them in Project team, or add an agent.`};
  }
  const roots=available.filter(m=>!m.reportsTo||!available.some(parent=>parent.id===m.reportsTo));
  const managers=roots.filter(root=>available.some(m=>m.reportsTo===root.id));
  if(roots.length===1)return lead(roots[0]!);
  if(managers.length===1)return lead(managers[0]!);
  return {reason:'More than one agent can lead. Choose a lead from Project team or tag a teammate.'};
}
