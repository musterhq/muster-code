/** Safe, content-free health data shown in an assistant's profile. */
export type AssistantSource = 'gmail'|'whatsapp'|'x'|'chrome';
export type AssistantSourceState = 'connected'|'stale'|'error'|'disconnected';
export interface AssistantSourceHealth {
  source: AssistantSource; account: string; state: AssistantSourceState;
  lastSuccessAt?: string; lastFailureAt?: string; queueDepth: number; error?: string;
}
export interface AssistantMonitoringHealth { checkedAt: string; sources: AssistantSourceHealth[] }
/** Remove provider messages, tokens and unbounded error text before crossing into UI. */
export function safeAssistantHealth(input: AssistantMonitoringHealth|undefined): AssistantMonitoringHealth|undefined {
  if (!input || !Array.isArray(input.sources)) return undefined;
  return {checkedAt: input.checkedAt, sources: input.sources.slice(0,16).map(item => ({
    source:item.source, account:String(item.account).slice(0,80), state:item.state,
    ...(item.lastSuccessAt?{lastSuccessAt:item.lastSuccessAt}:{}), ...(item.lastFailureAt?{lastFailureAt:item.lastFailureAt}:{}),
    queueDepth:Math.max(0,Math.min(9999,Math.floor(item.queueDepth))), ...(item.state==='error'?{error:'Check connection'}:{}),
  }))};
}
