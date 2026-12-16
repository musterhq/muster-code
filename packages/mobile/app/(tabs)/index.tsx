import {PhoneHome} from '../../src/screens/PhoneHome';
import {useEffect,useState} from 'react';
import {sessionOrigin} from '../../src/hostedClient';
import {Redirect, useLocalSearchParams, useRouter} from 'expo-router';
import {View} from 'react-native';
import {useLink} from '../../src/connection/ConnectionProvider';
import {useTheme} from '../../src/theme';

function WithoutDesktop(){
  const [hosted,setHosted]=useState<boolean|null>(null);
  useEffect(()=>{
    let mounted=true;
    void sessionOrigin().then(origin=>{if(mounted)setHosted(Boolean(origin));},()=>{if(mounted)setHosted(false);});
    return ()=>{mounted=false;};
  },[]);
  if(hosted===null)return null;
  return <Redirect href={hosted?'/hosted':'/pair'}/>;
}

export default function Index() {
  const link = useLink();
  const router = useRouter();
  const c = useTheme();
  const {mode,visit} = useLocalSearchParams<{mode?:string;visit?:string}>();
  if (link.phase === 'loading') return <View style={{flex: 1, backgroundColor: c.background}} />;
  if (!link.computers.length) return <WithoutDesktop />;
  const host=link.selected??link.computers[0];
  if(host){
    return <PhoneHome key={host.id+':'+(visit??'')} view={host} fresh={mode==='new'} onRetry={()=>link.retry(host.id)}
      onOptions={()=>router.push({pathname:'/new-chat',params:{computer:host.id}})}
      onOpen={(path,chat,file)=>router.push({pathname:file?'/diff':path,params:{chat,computer:host.id,...(file?{path:file}:{})}})}/>;
  }
  return null;
}
