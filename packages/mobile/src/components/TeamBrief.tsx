import {useCallback,useEffect,useRef,useState} from 'react';
import {Pressable,StyleSheet,Text,TextInput,View} from 'react-native';
import type {MobileBrief,MobileBriefUpdate,MobileConnection,MobileItem} from '../shared';
import {requestId} from '../hooks';
import {radius,space,themed,touch,type,useTheme} from '../theme';
import {AgentAvatar} from './AgentAvatar';
import {Markdown} from './Markdown';

const delivery={reviewed:'Reviewed',live:'Working',next:'On start',earlier:'Earlier result',delegated:'Delegated',
  sent:'Sent',included:'Included at start',missed:'Not received',uncertain:'Check delivery'};
const verification={matched:'Text checks passed',mismatch:'Text mismatch',unconfirmed:'Text unchecked'};
const phrases=(value:string)=>[...new Set(value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean))];
const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/gu,' ').trim().toLowerCase();
const checksOf=(brief:MobileBrief)=>brief.checks??{include:[],exclude:[]};
type Draft={version:number;text:string;include:string;exclude:string};

function Action({label,onPress,disabled=false,primary=false}:{label:string;onPress:()=>void;disabled?:boolean;primary?:boolean}){
  const s=useStyles();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} accessibilityState={{disabled}}
    onPress={onPress} style={({pressed})=>[s.action,primary&&s.primary,(pressed||disabled)&&s.dim]}>
    <Text style={[s.link,primary&&s.onPrimary]}>{label}</Text>
  </Pressable>;
}

export function TeamBrief({rootId,connection,canAct,events}:{
  rootId:string;connection:MobileConnection;canAct:boolean;events:readonly MobileItem[];
}){
  const c=useTheme(),s=useStyles();
  const [brief,setBrief]=useState<MobileBrief>(),[draft,edit]=useState<Draft|null>(null);
  const [showChecks,toggleChecks]=useState(false),[history,toggleHistory]=useState(false);
  const [review,openReview]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const attempt=useRef<{key:string;id:string}|null>(null),lock=useRef(false),sequence=useRef(0);
  const refresh=useCallback(async()=>{
    if(lock.current)return;
    const token=++sequence.current;
    try{
      const result=await connection.call('chat.brief',{rootId});
      if(token===sequence.current){setBrief(result);setError('');}
    }catch{
      if(token===sequence.current)setError('Couldn’t load team instructions. Refresh to try again.');
    }
  },[connection,rootId]);
  // The thread mounts only while visible. A new reply or update can change a receipt.
  const latest=events.at(-1)?.id;
  useEffect(()=>{void refresh();return ()=>{sequence.current++;};},[refresh,latest]);
  async function update(input:MobileBriefUpdate){
    if(!canAct||lock.current)return;
    lock.current=true;sequence.current++;setBusy(true);setError('');
    try{
      const next=await connection.call('chat.updateBrief',input);
      setBrief(next);edit(null);attempt.current=null;
    }catch{
      const current=await connection.call('chat.brief',{rootId}).catch(()=>null);
      if(current)setBrief(current);
      if(input.action==='revise'&&current&&current.version>input.version){
        if(current.text===input.text&&JSON.stringify(checksOf(current))===JSON.stringify(input.checks)){
          edit(null);attempt.current=null;
        }
      }else setError(input.action==='keep'?'Reopen the latest result before reviewing it.':'Couldn’t confirm delivery. Check the team’s status before retrying.');
      if(input.action==='keep')openReview('');
    }finally{lock.current=false;setBusy(false);}
  }
  const refreshButton=<Action label="Refresh" disabled={busy} onPress={refresh}/>;
  const alert=error?<Text accessibilityRole="alert" style={s.warning}>{error}</Text>:null;
  if(!brief)return <View style={s.card}>{error?<>{alert}{refreshButton}</>:<Text style={s.note}>Loading team instructions…</Text>}</View>;
  const {version,targets}=brief,checks=checksOf(brief);
  const queued=targets.filter(t=>t.status==='next').length,live=targets.filter(t=>t.live).length;
  const canChange=canAct&&!brief.redacted&&live+queued>0;
  const past=events.filter(item=>item.briefVersion&&item.briefVersion<version);
  const proposed={include:phrases(draft?.include??''),exclude:phrases(draft?.exclude??'')};
  const contradictory=proposed.include.some(i=>proposed.exclude.some(e=>normalize(i).includes(normalize(e))));
  const invalid=contradictory||Object.values(proposed).some(list=>list.length>6||list.some(value=>value.length>120||/[\x00-\x1f\x7f]/.test(value)));
  const conflict=draft&&draft.version!==version;
  const text=draft?.text.trim()??'';
  const disabled=busy||!canChange||!!conflict||!text||invalid||(text===brief.text&&JSON.stringify(proposed)===JSON.stringify(checks));
  function submit(){
    if(disabled)return;
    const key=JSON.stringify([version,text,proposed]);
    if(attempt.current?.key!==key)attempt.current={key,id:requestId()};
    void update({rootId,action:'revise',version,changeId:attempt.current.id,text,checks:proposed});
  }
  function start(){
    toggleChecks(!!(checks.include.length||checks.exclude.length));
    openReview('');toggleHistory(false);setError('');
    edit({version,text:brief!.text,include:checks.include.join('\n'),exclude:checks.exclude.join('\n')});
  }
  return <View style={s.card}>
    <View style={s.row}>
      <Text accessibilityRole="header" style={s.title}>{version?'Update '+version:'Team instructions'}</Text>
      {refreshButton}
    </View>
    {version>0?<Text style={s.body} selectable>{brief.text}</Text>:null}
    {checks.include.length?<Text style={s.note}>Must include · {checks.include.join(' · ')}</Text>:null}
    {checks.exclude.length?<Text style={s.note}>Must exclude · {checks.exclude.join(' · ')}</Text>:null}
    {brief.redacted?<Text style={s.note}>Some details are hidden. Review this update on your computer.</Text>:null}
    {!draft&&past.length?<Action label={history?'Hide history':'Earlier updates'} onPress={()=>toggleHistory(!history)}/>:null}
    {history&&past.map(item=><Text key={item.id} selectable style={s.note}>Update {item.briefVersion} · {item.text}</Text>)}
    {draft?<View style={s.stack}>
      {conflict?<View accessibilityRole="alert" style={s.stack}>
        <Text style={s.warning}>The brief changed. Compare your draft with the latest update above.</Text>
        {canChange?<Action label="Revise this version" onPress={()=>edit({...draft,version})}/>:null}
      </View>:null}
      <TextInput accessibilityLabel="Updated instructions" multiline autoFocus maxLength={2000} editable={!busy&&canChange}
        style={s.input} value={draft.text} onChangeText={value=>edit({...draft,text:value})}
        placeholder="What should the team do differently?" placeholderTextColor={c.muted}/>
      <Action label={showChecks?'Hide answer checks':'Answer checks'} onPress={()=>toggleChecks(!showChecks)}/>
      {invalid?<Text accessibilityRole="alert" style={s.warning}>{contradictory?'A required phrase contains an excluded phrase.':'Use up to 6 single-line phrases of 120 characters each.'}</Text>:null}
      {showChecks?<View style={s.stack}>
        <Text style={s.note}>One phrase per line, up to 6 per field and 120 characters each. Checks apply to reply text only.</Text>
        {(['include','exclude'] as const).map(key=><View key={key} style={s.stack}>
          <Text style={s.note}>Must {key}</Text>
          <TextInput accessibilityLabel={'Must '+key} multiline editable={!busy&&canChange} style={[s.input,s.short]}
            value={draft[key]} onChangeText={value=>edit({...draft,[key]:value})}/>
        </View>)}
      </View>:null}
      <Text style={s.note}>{!canAct?'This phone is read only.':!canChange?'Copy your draft into a new request.':
        [live?'Send now to '+live:'',queued?queued+' on start':''].filter(Boolean).join(' · ')+'. Completed actions won’t be undone.'}</Text>
      <View style={s.row}>
        <Action label="Cancel" disabled={busy} onPress={()=>{edit(null);setError('');}}/>
        <Action primary label={busy?'Updating…':'Update team'} disabled={disabled} onPress={submit}/>
      </View>
    </View>:canChange?<Action label={version?'Edit instructions':'Change brief'} onPress={start} disabled={busy}/>:null}
    {alert}
    {targets.map(t=>{
      const evidence=t.reviewable?events.findLast(row=>row.kind==='assistant'&&row.taskId===t.taskId&&row.text.trim()&&row.text.length<=65536):undefined;
      const key=JSON.stringify([version,t.taskId,t.revision,evidence?.id]);
      const warning=t.status==='missed'||t.status==='uncertain';
      return <View key={t.taskId} style={s.receipt}>
        <View style={s.row}>
          <View style={s.person}><AgentAvatar name={t.name} size={24}/><Text style={s.name}>{t.name}{t.summary?' · Summary':''}</Text></View>
          <Text style={[s.note,warning&&s.warning]}>{delivery[t.status]}</Text>
        </View>
        {t.verification?<Text style={t.verification==='mismatch'?s.warning:s.note}>{verification[t.verification]}</Text>:null}
        {t.verificationNote?<Text style={s.note}>{t.verificationNote}</Text>:null}
        {evidence?<Action label={review===key?'Hide result':'Review '+t.name+'’s result'} onPress={()=>openReview(review===key?'':key)}/>:null}
        {t.reviewable&&!evidence?<Text style={s.note}>Open the complete result on your computer to review it.</Text>:null}
        {evidence&&review===key?<View style={s.stack}>
          <Markdown text={evidence.text}/>
          <Text style={s.note}>Compare this answer with update {version}. Keeping it records your review without verifying the task.</Text>
          {canAct&&!draft&&!brief.redacted?<Action label="Keep earlier result" disabled={busy} onPress={()=>update({rootId,action:'keep',version,taskId:t.taskId,taskRevision:t.revision})}/>:null}
        </View>:null}
      </View>;
    })}
    {!draft&&canAct&&!brief.redacted&&targets.some(t=>t.live&&t.status==='missed')?
      <Action label="Retry missed updates" disabled={busy} onPress={()=>update({rootId,action:'retry',version})}/>:null}
  </View>;
}
const useStyles=themed(c=>StyleSheet.create({
  card:{gap:space.s,padding:space.m,borderRadius:radius.well,backgroundColor:c.raised},
  row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:space.s},
  stack:{gap:space.s},title:{...type.headline,color:c.strong,flexShrink:1},body:{...type.body,color:c.text},
  person:{flexDirection:'row',alignItems:'center',gap:space.s,maxWidth:'100%'},
  name:{flexShrink:1,...type.subhead,color:c.text,fontWeight:'600'},
  receipt:{paddingTop:space.m,borderTopColor:c.border,borderTopWidth:StyleSheet.hairlineWidth,gap:space.xs},
  note:{...type.footnote,color:c.muted},warning:{...type.footnote,color:c.danger},
  action:{minHeight:touch,justifyContent:'center',alignSelf:'flex-start',maxWidth:'100%'},
  link:{...type.subhead,fontWeight:'600',color:c.accent},primary:{backgroundColor:c.accentFill,paddingHorizontal:space.l,borderRadius:radius.capsule},
  onPrimary:{color:c.onAccent},dim:{opacity:0.5},
  input:{...type.body,color:c.text,backgroundColor:c.surface,borderRadius:radius.m,padding:space.m,minHeight:104,maxHeight:210,textAlignVertical:'top'},
  short:{minHeight:64},
}));
