import {Pressable,StyleSheet,Text,View} from 'react-native';
import {Icon,type IconName} from './Icon';
import {themed,useTheme} from '../theme';

export type ThreadDestination='/git'|'/files'|'/terminal'|'/changes';

export function ThreadTools({changes,onOpen}:{changes:number;onOpen(path:ThreadDestination):void}){
  const c=useTheme(),s=styles();
  function tool(icon:IconName,label:string,path:ThreadDestination){
    return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={()=>onOpen(path)}
      style={({pressed})=>[s.hit,pressed&&{backgroundColor:c.fill}]}>
      <Icon name={icon} size={21} color={c.text} stroke={1.8}/>
      {path==='/changes'?<Text style={s.count}>{changes>99?'99+':changes}</Text>:null}
    </Pressable>;
  }
  return <View style={s.row}>
    {tool('folder','Files','/files')}
    {tool('branch','Source control','/git')}
    {tool('term','Terminal','/terminal')}
    {changes>0?tool('diff','Review '+changes+' changed '+(changes===1?'file':'files'),'/changes'):null}
  </View>;
}
const styles=themed(c=>StyleSheet.create({
 row:{flexDirection:'row',alignItems:'center'},
 hit:{height:44,width:44,borderRadius:22,alignItems:'center',justifyContent:'center'},
 count:{position:'absolute',right:0,top:0,minWidth:16,lineHeight:16,paddingHorizontal:3,backgroundColor:c.accentFill,color:c.onAccent,textAlign:'center',fontSize:11,fontWeight:'700',borderRadius:8,overflow:'hidden'},
}));
