/** Stable stored keys. Display names and order can change independently. */
export const AGENT_AVATARS=[
  {id:'frog',label:'Frog in a bow tie'}, {id:'cat',label:'Ginger cat'},
  {id:'monster',label:'Lilac monster'}, {id:'penguin',label:'Penguin'},
  {id:'sun',label:'Sunny'}, {id:'panda',label:'Red panda'},
  {id:'axolotl',label:'Axolotl'}, {id:'robot',label:'Mint robot'},
  {id:'bear',label:'Bear in a beanie'}, {id:'dog',label:'Puppy'},
  {id:'whale',label:'Blue whale'}, {id:'mushroom',label:'Mushroom'},
] as const;
export type AgentAvatarKey=typeof AGENT_AVATARS[number]['id'];
export function isAgentAvatar(value:unknown):value is AgentAvatarKey{
  return AGENT_AVATARS.some(avatar=>avatar.id===value);
}
export function agentAvatarKey(name:string,chosen?:string):AgentAvatarKey{
  if(isAgentAvatar(chosen))return chosen;
  let seed=2166136261;
  for(const ch of name.normalize('NFC').trim().toLowerCase())seed=Math.imul(seed^ch.codePointAt(0)!,16777619)>>>0;
  return AGENT_AVATARS[seed%AGENT_AVATARS.length]!.id;
}
