import React from 'react';
import {Bot,Code2,Compass,Feather,FlaskConical,Lightbulb,Orbit,PenTool,ScanSearch,ShieldCheck,Sparkles,Telescope,UserRound} from 'lucide-react';
import {messageClock,messageFullDate} from '../renderer/messageClock';
import './chat-bubble.css';

const portraits=[Compass,Code2,Feather,FlaskConical,ScanSearch,Orbit,PenTool,Telescope,ShieldCheck,Lightbulb,Bot,Sparkles];
const hues=[28,206,333,168,39,272,349,189,145,16,221,256];
function identity(name:string){
 let hash=0;
 for(const c of name.trim().toLowerCase())hash=(Math.imul(hash,31)+c.codePointAt(0)!)>>>0;
 const index=hash%portraits.length;
 return {Icon:portraits[index],hue:(hues[index]+(Math.floor(hash/12)%13)-6+360)%360};
}
export function mentionedAgent(text:string,agents:{id:string;name:string}[]){
 const lower=text.toLowerCase();
 return agents.find(a=>[a.id,a.name].some(v=>v&&new RegExp('(?:^|\\s)@'+v.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=$|[\\s,.!?:;])').test(lower)))?.name;
}
type Props={name:string;mine?:boolean;agent?:boolean;stamp?:string;children?:React.ReactNode;typing?:boolean};
export function ChatBubble({name,mine=false,agent=false,stamp,children,typing=false}:Props){
 const {Icon,hue}=identity(name);
 // #1265: an instant with a zone (a personal chat's ISO time) reads in local time like the chat view; a server stamp
 // without a zone is already in the workspace's time and keeps its own clock.
 const at=stamp&&/(?:Z|[+-]\d\d:?\d\d)$/.test(stamp)?new Date(stamp):null;
 const zoned=at&&!Number.isNaN(at.getTime())?at:null;
 const time=zoned?messageClock.format(zoned):stamp?.match(/(?:T| )(\d\d:\d\d)/)?.[1]||stamp;
 return <div className="group-bubble" data-side={mine?'right':'left'} data-agent={agent||undefined} style={{'--speaker-hue':hue} as React.CSSProperties}>
  {!mine&&<span className="gb-face" aria-hidden="true">{agent?<Icon size={17}/>:<UserRound size={17}/>}</span>}
  <div className="gb-stack">
    <div className="gb-meta"><strong>{mine?'You':name}</strong>{time&&<time title={zoned?messageFullDate.format(zoned):stamp} dateTime={zoned?zoned.toISOString():stamp?.replace(' ','T')}>{time}</time>}</div>
    {children&&<div className="gb-text">{children}</div>}
    {typing&&<div className="gb-typing" role="status" aria-label={name+' is typing'}><i/><i/><i/><span>Typing…</span></div>}
  </div>
 </div>;
}
