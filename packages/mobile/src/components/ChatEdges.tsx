import {useRef,useState,type ReactNode} from 'react';
import {useWindowDimensions,Keyboard,Pressable,Text,View} from 'react-native';
import {useWorkspaceMenu} from './WorkspaceMenu';
import {WorkspaceDrawer} from './WorkspaceDrawer';
import {Icon} from './Icon';
import {useTheme} from '../theme';
import type {ThreadDestination} from './ThreadTools';

export function chatEdge(width:number,start:number,dx:number,dy:number){
  if(width<=0||start<0||start>width||Math.abs(dx)<32||Math.abs(dx)<2*Math.abs(dy))return null;
  if(start<=44&&dx>0)return 'navigation';
  if(start>=width-44&&dx<0)return 'tools';
  return null;
}
const tools=[['folder','Files','/files'],['diff','Changes','/changes'],['branch','Source control','/git'],['term','Terminal','/terminal']] as const;
export function ChatEdges({children,onOpen,onTools}:{children:ReactNode;onOpen?:(path:ThreadDestination)=>void;onTools?:()=>void}){
  const menu=useWorkspaceMenu(),c=useTheme();
  const [toolsOpen,show]=useState(false);
  const {width}=useWindowDimensions();
  const start=useRef<{x:number;y:number}|null>(null);
  return <View testID="chat-edges" style={{flex:1}}
    onTouchStart={({nativeEvent:e})=>{
      start.current=e.touches.length===1?{x:e.pageX,y:e.pageY}:null;
    }}
    onTouchCancel={()=>{start.current=null;}}
    onTouchMove={({nativeEvent:e})=>{
      const origin=start.current;
      if(!origin)return;
      const dx=e.pageX-origin.x,dy=e.pageY-origin.y;
      if(e.touches.length!==1||Math.abs(dy)>Math.max(12,Math.abs(dx)))start.current=null;
    }}
    onTouchEnd={({nativeEvent:e})=>{
      const origin=start.current;
      start.current=null;
      if(!origin)return;
      const side=chatEdge(width,origin.x,e.pageX-origin.x,e.pageY-origin.y);
      if(side==='navigation'&&menu&&!menu.docked){Keyboard.dismiss();menu.open();}
      if(side==='tools'){Keyboard.dismiss();if(onTools)onTools();else if(onOpen)show(true);}
    }}>
    {children}
    <WorkspaceDrawer side="right" open={toolsOpen} onClose={()=>show(false)}>
      <View style={{flexDirection:'row',alignItems:'center',paddingLeft:12,marginBottom:14}}>
        <Text style={{flex:1,fontSize:20,fontWeight:'600',color:c.text}}>Workspace</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close workspace" onPress={()=>show(false)} style={{padding:13}}><Icon name="x" color={c.muted} size={19}/></Pressable>
      </View>
      {tools.map(([icon,label,path])=><Pressable key={path} accessibilityRole="button" accessibilityLabel={label}
        onPress={()=>{show(false);onOpen?.(path);}}
        style={({pressed})=>({flexDirection:'row',alignItems:'center',minHeight:52,paddingHorizontal:12,gap:14,borderRadius:14,backgroundColor:pressed?c.fill:'transparent'})}>
        <Icon name={icon} color={c.text} size={20}/><Text style={{flex:1,fontSize:16,color:c.text}}>{label}</Text><Icon name="chevR" size={15} color={c.muted}/>
      </Pressable>)}
    </WorkspaceDrawer>
  </View>;
}
