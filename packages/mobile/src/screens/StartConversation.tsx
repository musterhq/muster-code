import {useEffect, useState} from 'react';
import {KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import type {MobileConnection, MobileMethods} from '../shared';
import {errorText, requestId, useAccess} from '../hooks';
import {MusterMark} from '../components/MusterMark';
import {Button} from '../components/Button';
import {Icon} from '../components/Icon';
import {ModelChooser,type ModelChoice} from '../components/ModelChooser';
import {radius, space, themed, type, useTheme} from '../theme';

type Options=MobileMethods['chat.options']['result'];
export function StartConversation({connection,onCreated,onOptions}:{connection:MobileConnection;onCreated(id:string):void;onOptions():void}){
  const c=useTheme(),s=useStyles(),access=useAccess(connection); const [options,setOptions]=useState<Options|null>(null),[prompt,setPrompt]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[selected,setSelected]=useState<ModelChoice>();
  useEffect(()=>{if(access!=='act')return;let live=true;connection.call('chat.options',{}).then(value=>{if(live)setOptions(value);},failure=>{if(live)setError(errorText(failure));});return()=>{live=false;};},[connection,access]);
  const choices:ModelChoice[]=(options?.providers??[]).flatMap(provider=>provider.models.map(model=>({providerId:provider.id,providerName:provider.name,modelId:model.id,modelName:model.name})));
  const first=choices[0];
  const fallback=first?.modelId.endsWith('gpt-5.6-terra')
    ?choices.find(choice=>choice.providerName.includes('ChatGPT'))??choices.find(choice=>choice.modelId==='executor'||choice.providerId==='executor')??first
    :first;
  const provider=options?.providers.find(item=>item.id===(selected?.providerId??fallback?.providerId)),model=provider?.models.find(item=>item.id===(selected?.modelId??fallback?.modelId));
  const start=async()=>{if(!prompt.trim()||!provider||!model||busy)return;setBusy(true);setError(null);try{const result=await connection.call('chat.create',{providerId:provider.id,model:model.id});await connection.call('chat.send',{id:result.chat.id,text:prompt.trim(),requestId:requestId()});onCreated(result.chat.id);}catch(failure){setError(errorText(failure));}finally{setBusy(false);}};
  if(access!=='act')return <View style={s.screen}><Text style={s.readOnly}>This phone needs Can act access to start a conversation.</Text></View>;
  return <KeyboardAvoidingView style={s.screen} behavior={Platform.OS==='ios'?'padding':undefined}>
    <View style={s.content}><MusterMark size={28}/><Text style={s.promptTitle}>What should we work on?</Text><Text style={s.promptHint}>No folder or project selected.</Text></View>
    <View style={s.bottom}><View style={s.composer}><TextInput accessibilityLabel="Message" style={s.input} placeholder="Ask anything…" placeholderTextColor={c.muted} value={prompt} onChangeText={setPrompt} multiline/><Pressable accessibilityRole="button" accessibilityLabel="Send" disabled={!prompt.trim()||!provider||!model||busy} onPress={()=>void start()} style={[s.send,{backgroundColor:prompt.trim()?c.accentFill:c.fill}]}><Icon name="up" size={19} color={prompt.trim()?c.onAccent:c.faint}/></Pressable></View><View style={s.modelRow}>{choices.length?<ModelChooser sourceLabel={connection.desktopName} choices={choices} selectedProviderId={provider?.id} selectedModelId={model?.id} onSelect={choice=>setSelected(choice)} disabled={busy}/>:<Text style={s.model}>No models available</Text>}<Pressable accessibilityRole="button" accessibilityLabel="Conversation options" onPress={onOptions} style={s.options}><Icon name="gear" size={16} color={c.muted}/><Text style={s.optionsText}>Options</Text></Pressable></View>{error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}</View>
  </KeyboardAvoidingView>;
}
const useStyles=themed(c=>StyleSheet.create({screen:{flex:1,backgroundColor:c.background},content:{flex:1,alignItems:'center',justifyContent:'center',padding:space.xl,gap:space.s},promptTitle:{color:c.strong,...type.title2,textAlign:'center'},promptHint:{color:c.muted,...type.body,textAlign:'center'},bottom:{padding:space.card,paddingBottom:space.xl,gap:space.s},composer:{minHeight:58,flexDirection:'row',alignItems:'flex-end',gap:space.s,padding:6,borderRadius:radius.card,backgroundColor:c.surface},input:{flex:1,minHeight:44,maxHeight:130,color:c.text,...type.body,paddingHorizontal:space.m,paddingTop:10,paddingBottom:10},send:{width:44,height:44,borderRadius:22,alignItems:'center',justifyContent:'center'},modelRow:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:space.xs,minWidth:0},model:{flex:1,minWidth:0,color:c.muted,...type.footnote},options:{flexShrink:0,flexDirection:'row',alignItems:'center',gap:space.xs,minHeight:44,paddingHorizontal:space.m,borderRadius:22,backgroundColor:c.fill},optionsText:{color:c.text,...type.footnote,fontWeight:'600'},error:{color:c.danger,...type.footnote,paddingHorizontal:space.s},readOnly:{color:c.muted,...type.body,textAlign:'center',padding:space.xl}}));
