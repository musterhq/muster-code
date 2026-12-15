import {AgentAvatar} from './AgentAvatar';
import {useState} from 'react';
import {Modal,ActivityIndicator,KeyboardAvoidingView,Platform,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Icon} from './Icon';
import {radius,space,themed,type,useTheme,touch} from '../theme';

export interface AgentProfile {id:string;avatar?:string;name:string;instructions:string;model?:string;role?:string;readOnly?:boolean}
export function AgentProfileSheet({profile,onClose,onSave}: {profile:AgentProfile;onClose():void;onSave?:(instructions:string)=>Promise<void>} ){
 const c=useTheme(),s=useStyles(),insets=useSafeAreaInsets();const [text,setText]=useState(profile.instructions),[busy,setBusy]=useState(false),[error,setError]=useState('');const editable=Boolean(onSave)&&!profile.readOnly;
 const save=async()=>{if(!onSave)return;setBusy(true);setError('');try{await onSave(text.trim());onClose();}catch{setError('Could not save the agent instructions. Try again.');}finally{setBusy(false);}};
 return <Modal visible transparent animationType="slide" onRequestClose={onClose}><KeyboardAvoidingView style={s.backdrop} behavior={Platform.OS==='ios'?'padding':undefined}>
  <Pressable style={s.scrim} onPress={onClose} accessibilityLabel="Close agent profile"/>
  <View style={[s.sheet,{paddingBottom:Math.max(insets.bottom,space.m)}]}>
   <View style={s.grabber}/><View style={s.header}><View style={s.identity}><AgentAvatar name={profile.name} avatar={profile.avatar} size={48}/><View style={s.copy}><Text style={s.title} numberOfLines={1}>{profile.name}</Text><Text style={s.subtitle}>{profile.role||'Project agent'}</Text></View></View><Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={s.close}><Icon name="x" size={20} color={c.muted}/></Pressable></View>
   <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
    <View style={s.meta}>{profile.model?<Text style={s.pill}>{profile.model}</Text>:null}<Text style={s.pill}>Agent profile</Text></View>
    <Text style={s.label}>System prompt</Text><Text style={s.hint}>{editable?'Shape how this agent works in the project. Changes apply to its next turn.':'This agent’s instructions are read-only from this phone.'}</Text>
    <TextInput accessibilityLabel="System prompt" editable={editable&&!busy} multiline value={text} onChangeText={setText} placeholder="What should this agent focus on?" placeholderTextColor={c.muted} style={[s.input,!editable&&s.readonly]} textAlignVertical="top"/>
    {error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}
    <View style={s.actions}><Pressable accessibilityRole="button" accessibilityLabel="Close" disabled={busy} onPress={onClose} style={s.secondary}><Text style={s.secondaryText}>Close</Text></Pressable>{editable?<Pressable accessibilityRole="button" accessibilityLabel="Save instructions" disabled={busy} onPress={()=>void save()} style={s.primary}>{busy?<ActivityIndicator color={c.background}/>:<Text style={s.primaryText}>Save</Text>}</Pressable>:null}</View>
   </ScrollView>
  </View>
 </KeyboardAvoidingView></Modal>;
}
const useStyles=themed(c=>StyleSheet.create({backdrop:{...StyleSheet.absoluteFill,justifyContent:'flex-end'},scrim:{...StyleSheet.absoluteFill,backgroundColor:'rgba(0,0,0,.42)'},sheet:{maxHeight:'88%',backgroundColor:c.background,borderTopLeftRadius:28,borderTopRightRadius:28},grabber:{width:42,height:4,borderRadius:2,backgroundColor:c.control,alignSelf:'center',marginTop:space.s},header:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',padding:space.l,borderBottomWidth:StyleSheet.hairlineWidth,borderBottomColor:c.border},identity:{flexDirection:'row',alignItems:'center',gap:space.m,flex:1,minWidth:0},avatar:{width:44,height:44,borderRadius:22,backgroundColor:c.accentTint,alignItems:'center',justifyContent:'center'},avatarText:{color:c.accent,fontSize:20,fontWeight:'700'},copy:{flex:1,minWidth:0},title:{...type.title2,color:c.text},subtitle:{...type.footnote,color:c.muted,marginTop:2},close:{width:touch,height:touch,borderRadius:touch/2,alignItems:'center',justifyContent:'center'},content:{padding:space.l,gap:space.s},meta:{flexDirection:'row',gap:space.xs},pill:{...type.caption,color:c.muted,backgroundColor:c.fill,borderRadius:12,paddingHorizontal:10,paddingVertical:5},label:{...type.headline,color:c.text,marginTop:space.s},hint:{...type.footnote,color:c.muted},input:{minHeight:180,maxHeight:360,borderRadius:radius.card,backgroundColor:c.surface,color:c.text,padding:space.m,...type.body},readonly:{opacity:.72},error:{...type.footnote,color:c.danger},actions:{flexDirection:'row',justifyContent:'flex-end',gap:space.s,marginTop:space.s},secondary:{minHeight:touch,paddingHorizontal:space.l,alignItems:'center',justifyContent:'center',borderRadius:touch/2},secondaryText:{...type.subhead,color:c.muted,fontWeight:'600'},primary:{minHeight:touch,minWidth:92,paddingHorizontal:space.l,alignItems:'center',justifyContent:'center',borderRadius:touch/2,backgroundColor:c.text},primaryText:{...type.subhead,color:c.background,fontWeight:'700'}}));
