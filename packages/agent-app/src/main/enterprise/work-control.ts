import { device } from '../../shared/device-noun.ts';
import type {WorkComputer} from './work-computer.ts';
import type {ManagedSession} from './session.ts';

type Proposal = Awaited<ReturnType<ManagedSession['planComputer']>>;
type Job = {workspace:string; conversation:string; purpose:string; requestId:string; target:string; id?:string; state?:string; text?:string; step?:Proposal};
const invalid=()=>Error('Computer use expired. Start a new request.');

/** Model output is never an IPC command. Each step must belong to the last
 * explicitly reviewed observation, the same app and the same work chat. */
export class WorkControl {
  private job?:Job;
  constructor(private readonly computer:WorkComputer,private readonly session:ManagedSession){}
  clear(){this.job=undefined;this.computer.clear();}
  offer(workspace:string,conversation:string,requestId:string,target:string,purpose:string) {
    this.clear();
    this.job={workspace,conversation,requestId,target,purpose};
  }
  async run({workspace,conversation,action,request_id,state}:Record<string,string>){
    if(action==='stop'){
      if(this.job?.workspace===workspace && this.job.conversation===conversation && this.job.requestId===request_id)this.clear();
      return {stopped:true};
    }
    const scope={workspace,conversation};
    const job=this.job;
    if(!job||job.workspace!==workspace||job.conversation!==conversation||job.requestId!==request_id)throw invalid();
    if(action==='start'&&!job.id){
      try {
        const result=await this.computer.run({...scope,action:'list',purpose:job.purpose});
        if(job!==this.job||!('apps' in result))throw invalid();
        const normalize=(value:string)=>value.trim().toLowerCase().replace(/^microsoft /,'').replace(/\.app$/,'');
        const matches=result.apps.filter(a=>normalize(a.name)===normalize(job.target));
        if(matches.length!==1){this.clear();return {summary:'Open one supported '+job.target+' app on ' + device().lower + ', then ask again.'};}
        const app=matches[0];
        const view=await this.computer.run({...scope,action:'read',id:app.id});
        if(this.job!==job||!('text' in view)||view.id!==app.id)throw invalid();
        job.id=view.id;job.state=view.state;
        job.text=view.text.length>3000?view.text.slice(0,3000).replace(/\n[^\n]*$/,''):view.text;
        return {name:view.name,state:view.state,text:job.text};
      } catch(error){if(this.job===job)this.clear();throw error;}
    }
    if(!job.id||!state||job.state!==state)throw invalid();
    if(action==='plan'&&job.text){
      const text=job.text;
      job.text=undefined;
      const plan=await this.session.planComputer(workspace,job.purpose,text,job.requestId,conversation);
      if(this.job!==job||plan.action==='open_app')throw invalid();
      if(plan.action==='done')this.clear();
      else job.step=plan;
      return plan;
    }
    if(action==='apply'&&job.step){
      const step=job.step;
      job.step=undefined;
      if(step.action!=='click'&&step.action!=='set_value')throw invalid();
      try{
        return await this.computer.run({...scope,id:job.id,state,action:step.action,element:String(step.element),
          ...(step.action==='set_value'?{value:step.value!}:{})});
      }finally{if(this.job===job)this.clear();}
    }
    throw invalid();
  }
}
