/** Join a team workspace from its invitation (#1078), inside the app, through the server's existing invite endpoints.
 *  The link is a secret: it stays in this component's memory, is never logged or stored, and is not shown back. */
import {useEffect,useRef,useState} from 'react';
import {Pressable,StyleSheet,Text,TextInput,View} from 'react-native';
import {Button} from '../components/Button';
import {Icon} from '../components/Icon';
import {acceptInvite,inspectInvite,sessionOrigin,type InvitePreview} from '../hostedClient';
import {hostedInvite,loadHostedWorkspace,saveHostedWorkspace} from '../hosted-workspace';
import {radius,space,themed,type,useTheme} from '../theme';

export function InviteJoin({link,onJoined,onCancel}:{link:string;onJoined():void;onCancel():void}){
  const s=useStyles(),c=useTheme();
  const found=hostedInvite(link);
  const host=found?new URL(found.origin).host:'';
  const [preview,setPreview]=useState<InvitePreview|null>(null),[problem,setProblem]=useState('');
  const [current,setCurrent]=useState<string|null>(null),[consent,setConsent]=useState(false);
  const [name,setName]=useState(''),[user,setUser]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false);
  const joining=useRef(false);
  useEffect(()=>{
    let live=true;
    if(!found||!found.invite){setProblem('This is not an invitation link.');return;}
    inspectInvite(link).then(v=>{if(live)setPreview(v);},()=>{if(live)setProblem('This invitation is not valid any more. Ask your team for a new one.');});
    void Promise.all([sessionOrigin(),loadHostedWorkspace()]).then(([active,saved])=>{if(live)setCurrent(active??saved);}).catch(()=>undefined);
    return()=>{live=false;};
  },[link]);
  // Joining a different server than the one this phone already uses needs a clear yes first.
  const switching=!!found&&!!current&&current!==found.origin;
  const ready=!!preview&&user.trim().length>=3&&password.length>=8&&(!switching||consent)&&!busy;
  async function join(){
    if(!ready||joining.current)return;
    joining.current=true;setBusy(true);setProblem('');
    try{
      await acceptInvite(link,{username:user.trim(),password,displayName:name.trim()||undefined});
      await saveHostedWorkspace(found!.origin).catch(()=>undefined);
      setPassword('');onJoined();
    }catch(failure){
      setPassword('');
      const status=(failure as {status?:number}).status;
      setProblem(status===409?'That username is taken. Choose another.':status===400||status===410||status===404?'This invitation is not valid any more, or the details were not accepted.':'Could not join. Check your connection and try again.');
    }finally{joining.current=false;setBusy(false);}
  }
  return <View style={s.card}>
    <Icon name="cloud" size={26} color={c.accent} stroke={1.8}/>
    {preview?<Text style={s.text}>You’ve been invited to {preview.project?`the ${preview.project} workspace`:'a team workspace'} on {host}.</Text>
      :problem?null:<Text style={s.muted}>Checking your invitation…</Text>}
    {problem?<Text accessibilityRole="alert" style={s.error}>{problem}</Text>:null}
    {preview?<>
      {switching?<Pressable accessibilityRole="checkbox" accessibilityState={{checked:consent}} accessibilityLabel={`Switch from ${new URL(current!).host} to ${host}`} onPress={()=>setConsent(v=>!v)} style={s.consent}>
        <Icon name={consent?'check':'shield'} size={18} color={consent?c.success:c.warning}/>
        <Text style={[s.muted,{flex:1}]}>This phone is signed in to {new URL(current!).host}. Joining {host} signs you out there.</Text>
      </Pressable>:null}
      <TextInput accessibilityLabel="Your name" placeholder="Your name" placeholderTextColor={c.muted} value={name} onChangeText={setName} autoComplete="name" maxLength={80} style={s.input}/>
      <TextInput accessibilityLabel="Choose a username" placeholder="Choose a username" placeholderTextColor={c.muted} value={user} onChangeText={setUser} autoCapitalize="none" autoCorrect={false} autoComplete="username-new" maxLength={64} style={s.input}/>
      <TextInput accessibilityLabel="Choose a password" placeholder="Choose a password (8+ characters)" placeholderTextColor={c.muted} value={password} onChangeText={setPassword} secureTextEntry autoComplete="password-new" textContentType="newPassword" style={s.input}/>
      <Button label="Join workspace" kind="primary" busy={busy} disabled={!ready} onPress={()=>void join()}/>
    </>:null}
    <Button label="Back" kind="plain" disabled={busy} onPress={onCancel}/>
  </View>;
}
const useStyles=themed(c=>StyleSheet.create({
  card:{backgroundColor:c.surface,borderRadius:radius.card,padding:space.l,gap:space.s},
  text:{...type.subhead,color:c.text},muted:{...type.footnote,color:c.muted},error:{...type.subhead,color:c.danger},
  input:{borderWidth:1,borderColor:c.control,borderRadius:radius.well,color:c.text,paddingHorizontal:space.l,height:50,...type.body},
  consent:{flexDirection:'row',gap:space.s,alignItems:'center',minHeight:44},
}));
