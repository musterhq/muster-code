import {AgentAvatar} from './AgentAvatar';
import {createContext, useContext, type ReactNode} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {space,themed,type,useTheme} from '../theme';

import type {MobileAgent} from '../shared';
export const AgentProfileContext=createContext<{open(name:string,memberId?:string):void;agents:MobileAgent[]}|null>(null);
export function AgentBubble({name,memberId,children}:{name:string;memberId?:string;children:ReactNode}){
  const c=useTheme(),s=useStyles(),onProfile=useContext(AgentProfileContext);
  const matches=onProfile?.agents.filter(a=>memberId?a.id===memberId:a.name===name)??[];
  const member=matches.length===1?matches[0]:undefined;
  const display=member?.name??name;
  return <View style={s.wrap}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Open ${display} profile`} onPress={()=>onProfile?.open(name,memberId)} style={s.identity}>
      <AgentAvatar name={display} avatar={member?.avatar}/>
      <Text style={s.name} numberOfLines={1}>{display}</Text>
    </Pressable>
    <View style={[s.bubble,{backgroundColor:c.surface}]}>{children}</View>
  </View>;
}
const useStyles=themed(c=>StyleSheet.create({wrap:{alignSelf:'flex-start',maxWidth:'92%',marginVertical:space.xs},identity:{flexDirection:'row',alignItems:'center',gap:space.s,minHeight:44,marginBottom:space.xs},avatar:{width:28,height:28,borderRadius:10,alignItems:'center',justifyContent:'center'},avatarText:{color:'#fff',fontSize:14,fontWeight:'800'},name:{color:c.text,...type.subhead,fontWeight:'600',flexShrink:1},bubble:{borderRadius:18,borderTopLeftRadius:6,paddingHorizontal:space.l,paddingVertical:space.m}}));
