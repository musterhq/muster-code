import {useMemo,useState} from 'react';
import {Modal,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Icon} from './Icon';
import {radius,space,themed,type,useTheme} from '../theme';
export interface ModelChoice{providerId:string;providerName:string;modelId:string;modelName:string}
export function ModelChooser({choices,selectedProviderId,selectedModelId,onSelect,disabled,readOnly,sourceLabel}:{choices:ModelChoice[];selectedProviderId?:string;selectedModelId?:string;onSelect(choice:ModelChoice):Promise<void>|void;disabled?:boolean;readOnly?:boolean;sourceLabel?:string}){
 const c=useTheme(),s=useStyles(),safe=useSafeAreaInsets();
 const [open,setOpen]=useState(false),[query,setQuery]=useState('');
 const [expanded,expand]=useState<string|null>(null);
 const [switching,setSwitching]=useState(false);
 const selected=choices.find(x=>x.providerId===selectedProviderId&&x.modelId===selectedModelId);
 const groups=useMemo(()=>{
   const map=new Map<string,ModelChoice[]>();
   for(const choice of choices){
     if(![choice.providerName,choice.modelName,choice.modelId].join(' ').toLowerCase().includes(query.trim().toLowerCase()))continue;
     if(!map.has(choice.providerId))map.set(choice.providerId,[]);
     map.get(choice.providerId)!.push(choice);
   }
   return Array.from(map);
 },[choices,query]);
 const label=selected?[selected.providerName,selected.modelName].join(' · '):'Choose model';
 // Keep the full provider identity in the sheet and accessibility label.
 const displayLabel=selected?label.replace(/\s+\([^()]+\)(?= · )/,''):label;
 const close=()=>{setOpen(false);setQuery('');expand(null);};
 const choose=async(item:ModelChoice)=>{
   if(disabled||readOnly||switching)return;
   setSwitching(true);
   try{await onSelect(item);close();}finally{setSwitching(false);}
 };
 return <>
  <Pressable accessibilityRole="button" accessibilityLabel={readOnly?'Model chooser, read only':'Model '+label}
    accessibilityState={{disabled:!!(disabled||readOnly||switching)}} disabled={disabled||readOnly||switching}
    onPress={()=>setOpen(true)} style={s.pill}>
    <Text style={s.pillText} numberOfLines={1} ellipsizeMode="middle">{displayLabel}</Text>
    <Icon name="chevD" size={14} color={c.muted}/>
  </Pressable>
  <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
   <View style={s.root}>
    <Pressable accessibilityRole="button" accessibilityLabel="Dismiss models" style={s.scrim} onPress={close}/>
    <View style={[s.sheet,{paddingBottom:safe.bottom+space.l}]}>
     <View style={s.head}>
      <View style={s.headBody}><Text style={s.title}>Choose a model</Text>
       {sourceLabel?<Text style={s.source}>{sourceLabel}</Text>:null}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Close model chooser" onPress={close} style={s.close}><Icon name="x" size={20} color={c.muted}/></Pressable>
     </View>
     <TextInput accessibilityLabel="Search models" style={s.search} placeholder="Find a provider or model" placeholderTextColor={c.muted} value={query} onChangeText={setQuery} autoCorrect={false}/>
     <ScrollView keyboardShouldPersistTaps="handled">
      {groups.length===0?<Text style={s.detail}>{choices.length?'No matching models':'No connected models on this computer.'}</Text>:null}
      {groups.map(([id,models])=>{
       const shown=expanded===id||Boolean(query.trim());
       return <View key={id}>
        <Pressable accessibilityRole="button" accessibilityState={{expanded:shown}} accessibilityLabel={models[0]!.providerName+', '+models.length+' models'}
          onPress={()=>expand(shown?null:id)} style={s.provider}>
          <Icon name={shown?'chevD':'chevR'} size={16} color={c.muted}/>
          <Text style={s.providerName} numberOfLines={2}>{models[0]!.providerName}</Text>
          {id===selectedProviderId?<Icon name="check" size={17} color={c.accent}/>:null}
          <Text style={s.count}>{models.length}</Text>
        </Pressable>
        {shown&&models.map(item=><Pressable key={item.modelId} accessibilityRole="button"
          accessibilityState={{selected:item===selected,disabled:switching}} disabled={switching}
          accessibilityLabel={item.providerName+' · '+item.modelName} onPress={()=>void choose(item)} style={s.row}>
          <Text style={[s.name,s.body]}>{item.modelName}</Text>
          {item===selected?<Icon name="check" size={19} color={c.accent}/>:null}
        </Pressable>)}
       </View>;
      })}
     </ScrollView>
    </View>
   </View>
  </Modal>
 </>;
}
const useStyles=themed(c=>StyleSheet.create({close:{width:44,height:44,alignItems:'center',justifyContent:'center'},pill:{flexShrink:1,maxWidth:'100%',minWidth:0,minHeight:44,flexDirection:'row',alignItems:'center',gap:space.xs,paddingHorizontal:space.s,borderRadius:21,backgroundColor:'transparent'},pillText:{flexShrink:1,color:c.text,...type.footnote},root:{flex:1,justifyContent:'flex-end'},scrim:{position:'absolute',top:0,bottom:0,left:0,right:0,backgroundColor:c.scrim},sheet:{maxHeight:'82%',backgroundColor:c.menu,borderTopLeftRadius:radius.sheet,borderTopRightRadius:radius.sheet,padding:space.card,gap:space.m},head:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},headBody:{flex:1,minWidth:0},title:{color:c.strong,...type.title2},source:{color:c.muted,...type.footnote},search:{height:44,borderRadius:22,paddingHorizontal:space.l,backgroundColor:c.fill,color:c.text,...type.body},provider:{flexDirection:'row',alignItems:'center',gap:space.s,minHeight:52,paddingHorizontal:space.s},providerName:{flex:1,color:c.text,...type.headline},count:{color:c.muted,...type.footnote},row:{flexDirection:'row',alignItems:'center',gap:space.m,minHeight:54,paddingHorizontal:space.l,borderBottomWidth:StyleSheet.hairlineWidth,borderBottomColor:c.border},body:{flex:1,minWidth:0},name:{color:c.text,...type.body},detail:{color:c.muted,...type.footnote}}));
