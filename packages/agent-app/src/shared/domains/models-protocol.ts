/** Models domain contract. Add commands here; the allowlist and service dispatch pick them up. */
import type { ModelPolicy, PricingInput, UsageReport } from '../model-catalog.ts';
import type { ChatUsageBreakdown, UsageSummary } from '../usage-summary.ts';

export interface ModelsCommands {
  /** The user's visibility policy and price overrides (PRO-04). */
  'models.policy.get': { input: Record<string, never>; output: ModelPolicy };
  /** Hide or show one model (key = modelKey(providerId, model)) in the model picker. Hidden models stay runnable. */
  'models.policy.setHidden': { input: { key: string; hidden: boolean }; output: ModelPolicy };
  /** Set (or clear with null) the user's price for a model, in dollars per million tokens. Overrides a catalog price. */
  'models.policy.setPricing': { input: { key: string; pricing: PricingInput | null }; output: ModelPolicy };
  /** #668: set (or clear with null) the user's context window for a model, in tokens. Beats the catalog, the router's listing and the provider's report. */
  'models.policy.setContextWindow': { input: { key: string; tokens: number | null }; output: ModelPolicy };
  /** Clears every hidden model and price override. */
  'models.policy.reset': { input: Record<string, never>; output: ModelPolicy };
  /** Tokens this chat's runs reported, per provider/model, with estimated cost where a price is known (PRO-06). */
  'models.usage.chat': { input: { chatId: string }; output: UsageReport };
  /** The same for every chat in a Project, with per-task cost for Project task runs (PRJ-14). */
  'models.usage.project': { input: { projectId: string }; output: UsageReport };
  /** The Usage screen: the last `days` local days of turns from the turn ledger, by provider, served model, day and chat. */
  'models.usage.summary': { input: { days?: number; utcOffsetMinutes?: number }; output: UsageSummary };
  /** One chat's usage per served model (a router chat shows one line per real model), its running turn included. */
  'models.usage.chatModels': { input: { chatId: string }; output: ChatUsageBreakdown };
}
export type ModelsEvent =
  | { type: 'modelPolicyChanged'; policy: ModelPolicy }
  | { type: 'modelUsageChanged'; chatId: string; projectId?: string };
export const MODELS_COMMANDS = {
  'models.policy.get': true, 'models.policy.setHidden': true, 'models.policy.setPricing': true, 'models.policy.setContextWindow': true, 'models.policy.reset': true,
  'models.usage.chat': true, 'models.usage.project': true, 'models.usage.summary': true, 'models.usage.chatModels': true,
} as const satisfies Record<keyof ModelsCommands, true>;
