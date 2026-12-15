import type {MobilePullReview} from './shared';

const API='https://api.github.com';
const REPO=/^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,99})\/[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,99})$/;
function safeRepo(repo:string): string {
  if (!REPO.test(repo)||repo.includes('..')||repo.includes('\\')) throw new Error('Invalid GitHub repository.');
  return repo;
}
function endpoint(repo:string,path:string):string { return `${API}/repos/${repo}/${path}`; }
async function getJson(url:string):Promise<any> {
  if (!url.startsWith(API+'/')) throw new Error('Invalid GitHub API host.');
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),12000);
  try{
    const response=await fetch(url,{method:'GET',redirect:'error',credentials:'omit',signal:controller.signal,headers:{accept:'application/vnd.github+json'}});
    if(!response.ok)throw Error('Public pull request unavailable.');
    return await response.json();
  }finally{clearTimeout(timer);}
}

/** Fetches public pull-request metadata without using a GitHub token or hosted account session. */
export async function publicPull(repo:string, number:number):Promise<MobilePullReview> {
  const clean=safeRepo(repo);
  if (!Number.isSafeInteger(number)||number<1) throw new Error('Invalid pull request number.');
  const root=await getJson(endpoint(clean,`pulls/${number}`));
  if(root.number!==number||!/^([a-f0-9]{40}|[a-f0-9]{64})$/i.test(root.head?.sha))throw Error('Unexpected pull request.');
  const [files,checks]=await Promise.all([
    getJson(endpoint(clean,`pulls/${number}/files?per_page=100`)).catch(()=>null),
    getJson(endpoint(clean,`commits/${root.head.sha}/check-runs?per_page=100`)).catch(()=>null),
  ]);
  return {
    number: Number(root.number??number), title:String(root.title??''), body:String(root.body??''),
    state:root.merged_at?'merged':root.state==='closed'?'closed':'open', draft:Boolean(root.draft),
    author:String(root.user?.login??''), headRef:String(root.head?.ref??''), baseRef:String(root.base?.ref??''),
    additions:Number(root.additions??0), deletions:Number(root.deletions??0), changedFiles:Number(root.changed_files??files?.length??0),
    checks:checks?.check_runs?.map((item:any)=>({name:String(item.name??''),status:String(item.status??''),conclusion:item.conclusion==null?null:String(item.conclusion)}))??null,
    files:files?.map((item:any)=>({path:String(item.filename??''),additions:Number(item.additions??0),deletions:Number(item.deletions??0)}))??null,
    truncated:Boolean(files&&root.changed_files>files.length),
  };
}
