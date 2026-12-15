import {createContext} from 'react';
import {Alert,Linking} from 'react-native';
import * as Clipboard from 'expo-clipboard';

export type PullTarget={repo:string;number:number;url:string};
export const PullLinkContext=createContext<((target:PullTarget)=>void)|null>(null);
export function openWebLink(url:string,review?:((target:PullTarget)=>void)|null){
  let target:URL;
  try{target=new URL(url);}catch{return;}
  if(!['https:','http:'].includes(target.protocol)||target.username||target.password)return;
  const match=target.origin==='https://github.com'&&target.pathname.match(/^\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d{0,8})(?:\/(?:files|checks|commits))?\/?$/i);
  if(match&&review){
    review({repo:match[1]!,number:Number(match[2]),url:target.href});
    return;
  }
  void Linking.openURL(target.href).catch(()=>Alert.alert('Could not open this link',target.hostname,[
    {text:'Cancel',style:'cancel'},
    {text:'Copy link',onPress:()=>{void Clipboard.setStringAsync(target.href);}},
  ]));
}
