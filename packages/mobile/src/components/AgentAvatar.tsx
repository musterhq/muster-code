import {Image,View} from 'react-native';
import {agentAvatarKey} from '../../../agent-app/src/shared/agent-avatars';
import {agentAvatarImages} from './agentAvatarImages';

export function agentIdentity(name:string){return {shape:agentAvatarKey(name)};}
export function AgentAvatar({name,size=34,avatar}:{name:string;size?:number;avatar?:string}){
  const key=agentAvatarKey(name,avatar);
  return <View testID={'agent-avatar-'+name} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{width:size,height:size}}>
    <Image testID={'portrait-'+key} source={agentAvatarImages[key]} style={{width:size,height:size}} resizeMode="contain"/>
  </View>;
}
