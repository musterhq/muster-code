export type FrontendData = {
  mode:'personal'|'enterprise'; name:string;workspace:string;
  chats:{id:string;title:string;updated:string}[];
  tasks:{id:string;title:string;status:string}[];
  agents:{id:string;name:string}[];
};
export interface FrontendHost {
  mode: FrontendData['mode'];
  authorization():Promise<{identity:string;digest?:string;name?:string}>;
  snapshot():Promise<FrontendData>;
  openChat(id:string):Promise<void>;
  newChat():Promise<void>;
}
const denied=()=>Error('This frontend is not approved for the active account and version.');
const text=(v:unknown,n=250)=>typeof v==='string'?v.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,' ').slice(0,n):'';
export class FrontendAccess {
  private closed=false;
  private constructor(private readonly host:FrontendHost, private readonly identity:string, private readonly digest:string){}
  static async start(host:FrontendHost,digest:string){
    const {identity,digest:approved}=await host.authorization();
    if(!identity||!/^[a-f0-9]{64}$/.test(digest)||(host.mode==='enterprise'&&approved!==digest))throw denied();
    return new FrontendAccess(host,identity,digest);
  }
  close(){this.closed=true;}
  async check(){
    if(this.closed)throw denied();
    const grant=await this.host.authorization();
    if(this.closed||grant.identity!==this.identity||(this.host.mode==='enterprise'&&grant.digest!==this.digest))throw denied();
  }
  async snapshot():Promise<FrontendData>{
    await this.check();
    const data=await this.host.snapshot();
    if(this.closed||data.mode!==this.host.mode)throw denied();
    await this.check();
    return {mode:data.mode,name:text(data.name,80),workspace:text(data.workspace,140),
      chats:data.chats.slice(0,300).map(c=>({id:text(c.id,140),title:text(c.title),updated:text(c.updated,50)})),
      tasks:data.tasks.slice(0,200).map(t=>({id:text(t.id,140),title:text(t.title),status:text(t.status,64)})),
      agents:data.agents.slice(0,100).map(a=>({id:text(a.id,140),name:text(a.name,140)}))};
  }
  async visible(id:string){return (await this.snapshot()).chats.some(c=>c.id===id);}
}
