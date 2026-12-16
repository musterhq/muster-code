import * as React from 'react';
import {AgentProfileContext} from '../components/AgentBubble';
import {AgentAvatar} from '../components/AgentAvatar';
import {AgentProfileSheet,type AgentProfile} from '../components/AgentProfileSheet';
import {ReviewScope} from '../components/ReviewScope';
import {ModelChooser, type ModelChoice} from '../components/ModelChooser';
import {useAdaptiveFrame} from '../adaptiveFrame';
/** One chat: its timeline streaming live in a virtualized list, approval and question cards in place, and the composer. The
 *  composer rides the keyboard. With the computer offline it shows the cached chat under a banner; messages go to the
 *  outbox and approvals wait.
 *
 *  The composer keeps routing and send together. Attach toggles the file controls
 *  (MUS-SPEC-23-24E). While a turn runs, Send turns into Stop wrapped in a moving ring; with text typed it is Steer, and a
 *  hint says the message goes to the running turn (24D). When a turn ends while the chat is open, its live line resolves into
 *  the run's summary with a success haptic (24C). */
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {KeyboardStickyView} from 'react-native-keyboard-controller';
import {sha256} from '@noble/hashes/sha2.js';
import {uploadAttachment, type MobileChange, type MobileAgent, type MobileAttachment, type MobileChat, type MobileConnection} from '../shared';
import type {AttachSource, PickAttachment} from '../attachments';
import {errorText, READ_ONLY_NOTE, requestId, useAccess, useChat, useOutbox} from '../hooks';
import {cacheScopeOf, offlineOf} from '../offline/connection';
import {ConnectionBanner} from '../components/ConnectionBanner';
import type {LinkPath} from '../connection/link';
import {haptics} from '../haptics';
import {Button} from '../components/Button';
import {Icon} from '../components/Icon';
import {ChatTimeline, lastWorkSpan} from '../components/ChatTimeline';
import {took} from '../components/WorkCapsule';
import {Glass, Spinner} from '../components/v3';
import {fileName,folderOf,Stat} from './ChangesScreen';
import {RunFinished} from './Moments';
import {space, themed, type, useTheme} from '../theme';

const BUSY = new Set(['running', 'stopping', 'waiting']);
const RUNNING = new Set(['running', 'stopping']);

/** A file in the composer: uploading (with how much has arrived) or ready to send. */
interface Draft { key: string; name: string; size: number; sent: number; attachment: MobileAttachment | null }
const SOURCES: Array<[AttachSource, string, 'image' | 'camera' | 'file']> = [['photo', 'Photo', 'image'], ['camera', 'Camera', 'camera'], ['file', 'File', 'file']];

function useEditedFiles(connection:MobileConnection,chatId:string,stamp:string|undefined){
  const [files,setFiles]=useState<MobileChange[]>([]);
  useEffect(()=>{
    let live=true;
    setFiles([]);
    if(!stamp||offlineOf(connection))return;
    void connection.call('changes.list',{chatId}).then(result=>{
      if(live)setFiles((result.files??[]).filter(file=>file.state!=='undone'));
    },()=>undefined);
    return ()=>{live=false;};
  },[connection,chatId,stamp]);
  return files;
}

function EditedFiles({files,review,diff}:{files:MobileChange[];review():void;diff(path:string):void}){
  const styles=useStyles(),c=useTheme();
  const count=files.length;
  return <View style={styles.edits}>
    <Pressable accessibilityRole="button" accessibilityLabel={'Review all '+count+' files'} onPress={review} style={styles.editRow}>
      <Icon name="diff" size={18} color={c.muted}/><Text style={[styles.fileName,{flex:1,fontWeight:'600'}]}>{count} {count===1?'file':'files'} changed</Text>
      <Text style={{color:c.accent}}>Review</Text><Icon name="chevR" size={14} color={c.accent}/>
    </Pressable>
    {files.slice(0,3).map(file=><Pressable key={file.path} accessibilityRole="button" accessibilityLabel={'Review '+file.path} onPress={()=>diff(file.path)} style={[styles.editRow,styles.editFile]}>
      <Icon name="file" size={16} color={c.muted}/><View style={{flex:1}}><Text style={styles.fileName} numberOfLines={1}>{fileName(file.path)}</Text>
      {folderOf(file.path)?<Text numberOfLines={1} ellipsizeMode="middle" style={styles.muted}>{folderOf(file.path)}</Text>:null}</View>
      <Stat adds={file.adds} dels={file.dels}/>
    </Pressable>)}
  </View>;
}

/** `header`: how the chat's title is shown. A stack route passes one that sets its native header (one bar, no second header
 *  in the body); a tablet pane or a test leaves it out and the title shows at the top of the screen. `onReview` opens the
 *  turn's changes. */
export function ChatScreen({connection, chatId, pickAttachment, header, path, onReview, onDiff, initialDraft}: {connection: MobileConnection; chatId: string; pickAttachment?: PickAttachment; header?: (chat: MobileChat | null, changes: number) => ReactNode; path?: LinkPath; onReview?(): void; onDiff?(path:string):void; /** Text the composer starts with (Ask about this from a file). */ initialDraft?: string}) {
  const pane=useAdaptiveFrame();
  const {chat, store, error} = useChat(connection, chatId);
  const styles = useStyles(), c = useTheme();
  const access = useAccess(connection);
  const canAct = access === 'act';
  const offline = offlineOf(connection);
  const queued = useOutbox(connection, chatId);
  const [draft, setDraft] = useState(initialDraft ?? '');
  useEffect(() => { if (initialDraft) setDraft(initialDraft); }, [initialDraft]);
  const [sendError, setSendError] = useState<string | null>(null);
  const [modelChoices,setModelChoices]=useState<ModelChoice[]>([]);
  const [modelChoice,setModelChoice]=useState<ModelChoice|undefined>();
  const [files, setFiles] = useState<Draft[]>([]);
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const running = Boolean(chat && RUNNING.has(chat.status)) && !offline;
  const steering = Boolean(chat && BUSY.has(chat.status)) && !offline;
  const [agents,setAgents]=useState<MobileAgent[]>([]);
  const [selected,setSelected]=useState<MobileAgent[]>([]);
  const [groupBusy,setGroupBusy]=useState(false);
  const [groupMode,setGroupMode]=useState(false),[lead,setLead]=useState<MobileAgent|undefined>(),[groupReason,setGroupReason]=useState<string|undefined>();
  useEffect(()=>{if(access!=='act'||offline)return;let live=true;void connection.call('chat.options',{}).then(result=>{if(!live)return;const choices=(result.providers??[]).flatMap(provider=>(provider.models??[]).map(model=>({providerId:provider.id,providerName:provider.name,modelId:model.id,modelName:model.name})));setModelChoices(choices);const current=choices.find(choice=>choice.providerId===(chat as (MobileChat&{providerId?:string})|null)?.providerId&&choice.modelId===(chat as (MobileChat&{model?:string})|null)?.model);setModelChoice(current??choices[0]);},()=>undefined);return()=>{live=false;};},[connection,access,offline,chat?.id,chat?.providerId,chat?.model]);
  const retry=useRef({key:'',id:''});
  const input=useRef<React.ComponentRef<typeof TextInput>>(null);
  const query=canAct&&!steering&&chat?.projectId?draft.match(/(?:^|\s)@([^@\s]*)$/)?.[1]:undefined;
  const showAgents=query!==undefined;
  useEffect(()=>{
    if(!chat?.projectId)return;
    let current=true;
    setAgents([]);
    void connection.call('chat.agents',{id:chatId}).then(result=>{
      const enriched=result as typeof result & {group?:boolean;lead?:MobileAgent;reason?:string};
      if(current){setAgents(enriched.agents??[]);setGroupMode(enriched.group===true);setLead(enriched.lead);setGroupReason(enriched.reason);}
    },()=>{if(current){setAgents([]);setGroupMode(false);setLead(undefined);}});
    return ()=>{current=false;};
  },[showAgents,chatId,connection,chat?.projectId,offline]);
  const matches=showAgents?agents.filter(a=>a.name.toLowerCase().includes(query.toLowerCase())&&!selected.some(s=>s.id===a.id)):[];
  const edit=(value:string)=>{
    setDraft(value);
    if(!selected.length)return;
    setSelected(old=>old.filter(a=>value.split('@'+a.name).some((rest,i)=>i>0&&(!rest||/^[\s.,:!?]/.test(rest)))));
  };
  const tag=(agent:MobileAgent)=>{
    setDraft(draft.slice(0,draft.lastIndexOf('@'))+'@'+agent.name+' ');
    setSelected(old=>[...old,agent]);
    input.current?.focus();
  };
  const edits = useEditedFiles(connection, chatId, chat ? `${chat.status}:${RUNNING.has(chat.status)}` : undefined);
  const changes=edits.length;
  // A turn that ends while the chat is open resolves into its summary, once, with a success haptic.
  const [finished, setFinished] = useState<{took: string | null} | null>(null);
  const was = useRef<string | null>(null);
  useEffect(() => {
    if (!chat) return;
    const before = was.current;
    was.current = chat.status;
    if (RUNNING.has(chat.status)) { setFinished(null); setStopping(false); return; }
    if (before && RUNNING.has(before) && (chat.status === 'completed' || chat.status === 'failed' || chat.status === 'interrupted')) {
      const span = lastWorkSpan(store);
      setFinished({took: span && span >= 1000 ? took(span) : null});
      if (chat.status === 'completed') haptics.success(); else haptics.warning();
    }
  }, [chat?.status]);
  const uploading = files.some(file => !file.attachment);
  const update = (key: string, change: Partial<Draft>) => setFiles(current => current.map(file => file.key === key ? {...file, ...change} : file));
  const attach = async (source: AttachSource) => {
    haptics.select(); setSendError(null);
    if (!pickAttachment) return;
    const key = requestId();
    try {
      const picked = await pickAttachment(source);
      if (!picked) return;
      setFiles(current => [...current, {key, name: picked.name, size: picked.bytes.length, sent: 0, attachment: null}]);
      const attachment = await uploadAttachment(connection, {chatId, name: picked.name, mime: picked.mime, bytes: picked.bytes, sha256, onProgress: sent => update(key, {sent})});
      update(key, {attachment, sent: attachment.size});
    } catch (failure) { setFiles(current => current.filter(file => file.key !== key)); setSendError(errorText(failure)); }
  };
  const remove = (file: Draft) => {
    setFiles(current => current.filter(entry => entry.key !== file.key));
    if (file.attachment) void connection.call('upload.discard', {chatId, attachmentId: file.attachment.id}).catch(() => undefined);
  };
  const stop = async () => {
    if (stopping) return;
    haptics.light(); setStopping(true); setSendError(null);
    try { await connection.call('chat.stop', {id: chatId}); } catch (failure) { setStopping(false); setSendError(errorText(failure)); }
  };
  const selectModel=async(choice:ModelChoice)=>{if(running||offline||!canAct)return;setSendError(null);try{await connection.call('chat.selectProvider',{id:chatId,providerId:choice.providerId,model:choice.modelId});setModelChoice(choice); }catch(failure){setSendError(`Could not switch model. ${errorText(failure)}`);}};
  const submit = async () => {
    const text = draft.trim();
    if (!text || !canAct || uploading) return;
    // Files go with a new message; a running turn can't take them (the desktop's rule), so Steer waits for the turn to end.
    if (steering && files.length) return;
    const automatic=groupMode&&!selected.length&&!files.length&&!steering;
    if(automatic&&!lead){
      setSendError(groupReason??'Choose a project lead or tag a teammate.');
      return;
    }
    if(automatic||selected.length){
      if(groupBusy)return;
      // An empty recipient list asks the host to resolve the active lead at delivery.
      const memberIds=automatic?[]:selected.map(agent=>agent.id);
      if(offline&&!files.length){
        offline.cache.enqueue(offline.computerId,chatId,text,memberIds);
        setDraft('');setSelected([]);setSendError(null);haptics.light();return;
      }
      if(offline||steering||files.length){
        setSendError('Send agent messages as text when the computer is connected and the chat is idle.');
        return;
      }
      const key=JSON.stringify([chatId,text,memberIds]);
      if(retry.current.key!==key)retry.current={key,id:requestId()};
      setGroupBusy(true);setSendError(null);
      try{
        await connection.call('chat.group',{id:chatId,text,memberIds,requestId:retry.current.id});
        setDraft('');setSelected([]);retry.current={key:'',id:''};haptics.light();
      }catch(failure){setSendError(errorText(failure));}
      finally{setGroupBusy(false);}
      return;
    }
    if (offline) {
      // Offline: the message waits in the outbox and goes out, once, when the computer is back.
      const scope = cacheScopeOf(connection)!;
      setDraft(''); setSendError(null); haptics.light();
      scope.cache.enqueue(scope.computerId, chatId, text);
      return;
    }
    const attached = files;
    setDraft(''); setFiles([]); setSendError(null);
    haptics.light();
    try {
      if (steering) {
        const result = await connection.call('chat.steer', {id: chatId, text, requestId: requestId()});
        if (!result.steered) setSendError(result.reason ?? 'The turn ended first; send it again to start a new one.');
      } else await connection.call('chat.send', {id: chatId, text, requestId: requestId(), ...(attached.length ? {attachmentIds: attached.map(file => file.attachment!.id)} : {})});
    } catch (failure) { setDraft(text); setFiles(attached); setSendError(errorText(failure)); }
  };
  const typed = Boolean(draft.trim());
  const [profile,setProfile]=useState<AgentProfile|null>(null);
  const openProfile=React.useCallback((name:string,memberId?:string)=>{
    void connection.call('chat.agentProfile',{id:chatId,name,...(memberId?{memberId}:{})}).then(setProfile,()=>setSendError('Unable to open this agent. Check the connection.'));
  },[connection,chatId]);
  const showStop = running && !typed && canAct;
  const chips = Boolean(pickAttachment) && !offline && canAct && attachmentsOpen;
  return (
    <ReviewScope key={chatId} chatId={chatId} connection={connection}>
    <View ref={pane.ref} onLayout={pane.onLayout} style={[styles.screen,{paddingLeft:pane.singleStyle.paddingLeft,paddingRight:pane.singleStyle.paddingRight}]}>
      <View style={pane.top?{height:pane.top,marginBottom:pane.gap}:{flex:1}}>
      {header ? header(chat, changes) : (
        <View style={styles.header}>
          <Text style={styles.title} numberOfLines={1}>{chat?.title ?? ''}</Text>
          {chat?.place ? <Text style={styles.muted}>{chat.place}</Text> : null}
        </View>
      )}
      {offline ? <ConnectionBanner name={offline.name} path={path ?? 'offline'} lastSync={offline.cache.lastSync(offline.computerId)} onRetry={offline.retry} /> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <AgentProfileContext.Provider value={{open:openProfile,agents}}>
      <ChatTimeline store={store} connection={connection} canAct={canAct} running={running} {...(offline ? {offline: offline.name} : {})}
        footer={changes>0&&onDiff&&onReview&&!running&&!offline?<EditedFiles files={edits} review={onReview} diff={onDiff}/>:finished && chat ? <RunFinished took={finished.took} files={changes} {...(onReview ? {onReview} : {})} /> : null} />
      </AgentProfileContext.Provider>
      </View>
      {profile?<AgentProfileSheet profile={profile} onClose={()=>setProfile(null)} onSave={canAct&&!offline?async instructions=>{
        await connection.call('chat.agentPrompt',{id:chatId,memberId:profile.id,instructions});setProfile(null);
      }:undefined}/>:null}
      <KeyboardStickyView style={pane.top?{marginTop:'auto'}:undefined} offset={{closed: 0, opened: 0}}>
        {queued.length ? <View style={styles.queue}>
          {queued.map(entry => <View key={entry.id} style={styles.queued} accessibilityLabel={`${entry.text}, ${entry.error ? 'not sent' : 'waiting to send'}`}>
            <Text style={styles.queuedText}>{entry.text}</Text>
            <View style={styles.queuedNote}><Icon name="clock" size={13} color={entry.error ? c.danger : c.muted} /><Text style={entry.error ? styles.queuedError : styles.queuedWait}>{entry.error ? `Not sent: ${entry.error}` : 'Waiting to send'}</Text></View>
          </View>)}
        </View> : null}
        {sendError ? <Text style={styles.error}>{sendError}</Text> : null}
        {files.length ? <View style={styles.files}>
          {files.map(file => <View key={file.key} style={styles.file}>
            <Text style={styles.fileName} numberOfLines={1}>{file.name}</Text>
            {file.attachment ? null : <Text style={styles.muted}>{`${Math.floor(file.sent * 100 / Math.max(1, file.size))}%`}</Text>}
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${file.name}`} hitSlop={12} onPress={() => remove(file)}><Icon name="x" size={16} color={c.muted} /></Pressable>
          </View>)}
        </View> : null}
        {steering && files.length ? <Text style={styles.note}>Photos and files go with your next message, once this turn ends.</Text> : null}
        {steering && typed && canAct ? <Text style={styles.note}>Steer: this goes to the running turn.</Text> : null}
        {groupMode&&!selected.length?<View style={styles.lead}><AgentAvatar name={lead?.name??'Lead agent'} avatar={lead?.avatar} size={24}/><Text style={styles.note}>{lead?`Lead · ${lead.name}`:(groupReason??'No lead agent available')}</Text></View>:null}
        {canAct&&selected.length>0?<Text style={styles.note}>Read only · {selected.map(a=>a.name).join(', ')}</Text>:null}
        {matches.length>0&&selected.length<8?<ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.roster}>
          {matches.map(agent=><Pressable key={agent.id} style={styles.agent} accessibilityRole="button" accessibilityLabel={'Mention '+agent.name} onPress={()=>tag(agent)}>
            <Text style={styles.initial}>{agent.name.slice(0,1)}</Text>
            <View><Text style={styles.fileName}>{agent.name}</Text>{agent.title?<Text style={styles.muted}>{agent.title}</Text>:null}</View>
          </Pressable>)}
        </ScrollView>:null}
        {chips ? <View style={styles.chips}>{SOURCES.map(([source, label, icon]) => <Button key={source} label={label} icon={icon} kind="tint" small onPress={() => {setAttachmentsOpen(false);void attach(source);}} />)}</View> : null}
        {!canAct ? (
          <Glass radius={26} style={styles.readOnly}><Icon name="eye" size={20} color={c.muted} stroke={1.9} /><Text style={styles.readOnlyText}>{READ_ONLY_NOTE}</Text></Glass>
        ) : (
          <View style={[styles.composer,{marginBottom:Math.max(10,pane.safe.bottom+6)}]}>
            <TextInput ref={input} editable={!groupBusy} testID="composer-input" style={styles.input} placeholder={offline ? `Queued until ${offline.name} is back…` : steering ? 'Steer the agent' : chat?.projectId ? 'Message the team' : 'Message'} placeholderTextColor={c.muted}
              value={draft} onChangeText={edit} onFocus={() => setAttachmentsOpen(false)} multiline />
            <View style={styles.controls} testID="composer-controls">
            {pickAttachment && !offline ? <Pressable accessibilityRole="button" accessibilityLabel="Attach" onPress={() => setAttachmentsOpen(on => !on)} style={styles.add}>
              <Icon name="plus" size={20} color={c.text} stroke={2.2} />
            </Pressable> : null}
            {chat?.projectId&&canAct&&!offline?<Pressable accessibilityRole="button" accessibilityLabel="Mention agent" onPress={()=>{setDraft(value=>value.endsWith('@')?value:value+(value.trim()?' @':'@'));input.current?.focus();}} style={styles.mention}><Text style={styles.mentionText}>@</Text></Pressable>:null}
              <View style={styles.route}>{canAct&&!offline?<ModelChooser sourceLabel={connection.desktopName} choices={modelChoices} selectedProviderId={modelChoice?.providerId} selectedModelId={modelChoice?.modelId} onSelect={selectModel} disabled={running||groupBusy} />:null}</View>
            {showStop ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Stop" accessibilityState={{busy: stopping}} onPress={() => void stop()} style={styles.stop}>
                <View style={StyleSheet.absoluteFill} pointerEvents="none"><Spinner size={48} color={c.accent} stroke={2} /></View>
                <View style={[styles.circle, {backgroundColor: c.text}]}><Icon name="stop" size={16} color={c.background} /></View>
              </Pressable>
            ) : (
              <Pressable accessibilityRole="button" accessibilityLabel={steering ? 'Steer' : 'Send'} accessibilityState={{disabled: !typed || uploading || groupBusy}} disabled={!typed || uploading || groupBusy || (steering && files.length > 0)} onPress={() => void submit()}
                style={[styles.circle, {backgroundColor: typed ? c.accentFill : c.fill}]}>
                <Icon name="up" size={20} color={typed ? c.onAccent : c.faint} stroke={2.4} />
              </Pressable>
            )}
            </View>
          </View>
        )}

      </KeyboardStickyView>
    </View>
    </ReviewScope>
  );
}
const useStyles = themed(c => StyleSheet.create({
  screen: {flex: 1, backgroundColor: c.background},
  header: {paddingHorizontal: space.margin, paddingVertical: space.m},
  title: {color: c.text, ...type.headline},
  muted: {color: c.muted, ...type.footnote},
  error: {color: c.danger, ...type.footnote, paddingHorizontal: space.margin, paddingTop: space.xs},
  note: {color: c.muted, ...type.footnote, paddingHorizontal: space.margin + 4, paddingTop: space.s},
  lead:{flexDirection:'row',alignItems:'center',gap:space.s,paddingHorizontal:space.card,paddingTop:space.s},
  composer: {marginHorizontal:space.m,marginTop:space.s,padding:7,borderRadius:24,backgroundColor:c.raised},
  controls:{flexDirection:'row',alignItems:'center',gap:2,minHeight:44},
  route:{flex:1,minWidth:0,alignItems:'flex-start',justifyContent:'center'},
  readOnly: {flexDirection: 'row', alignItems: 'center', gap: space.m, marginHorizontal: space.card, marginTop: space.s, marginBottom: space.m, paddingHorizontal: space.l, paddingVertical: 14},
  readOnlyText: {flex: 1, color: c.muted, ...type.subhead},
  add: {width: 42, height: 44, alignItems: 'center', justifyContent: 'center'},
  mention:{width:42,height:44,alignItems:'center',justifyContent:'center'},
  mentionText:{color:c.accent,...type.headline,fontWeight:'700'},
  circle: {width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center'},
  stop: {width: 48, height: 48, margin: -4, alignItems: 'center', justifyContent: 'center'},
  input: {minHeight:44,maxHeight:136,color:c.text,paddingHorizontal:10,paddingVertical:9,textAlignVertical:'center',...type.body},
  edits:{marginHorizontal:space.card,marginVertical:space.m,backgroundColor:c.surface,borderRadius:18,paddingHorizontal:space.l},
  editRow:{flexDirection:'row',alignItems:'center',gap:space.s,minHeight:46,paddingVertical:space.s},
  editFile:{borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:c.border},
  roster: {flexGrow:0,maxHeight:68},
  agent: {minHeight:46,flexDirection:'row',alignItems:'center',gap:space.s,paddingHorizontal:space.m,borderRadius:18,backgroundColor:c.surface},
  initial: {color:c.accent,...type.body,fontWeight:'600'},
  chips: {flexDirection: 'row', gap: space.s, paddingHorizontal: space.card, paddingTop: space.s},
  files: {flexDirection: 'row', flexWrap: 'wrap', gap: space.s, paddingHorizontal: space.card, paddingTop: space.s},
  file: {flexDirection: 'row', alignItems: 'center', gap: space.s, maxWidth: '100%', borderRadius: 18, backgroundColor: c.surface, paddingHorizontal: space.m, height: 36},
  fileName: {color: c.text, ...type.subhead, flexShrink: 1},
  queue: {alignItems: 'flex-end', gap: space.s, paddingHorizontal: space.margin, paddingTop: space.s},
  queued: {maxWidth: '84%', borderRadius: 22, backgroundColor: c.bubble, opacity: 0.6, paddingVertical: 11, paddingHorizontal: space.l, gap: 4},
  queuedText: {color: c.text, fontSize: 17, lineHeight: 23},
  queuedNote: {flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-end'},
  queuedWait: {color: c.muted, ...type.caption},
  queuedError: {color: c.danger, ...type.caption},
}));
