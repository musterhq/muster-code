/**
 * #1357: a new chat opens on the model and reasoning effort the user last picked, in any chat's composer or in the
 * New chat draft. Settings › General › Default model applies until the first pick, and again after it is changed: a pick
 * remembers the Settings default it was made under and stops applying once that default changes.
 *
 * Only the New chat draft reads this. Chats the runtime creates by itself (sub-agents, automations, Project runs) keep
 * their own defaults, and a Project or folder default still wins in its Project or folder.
 */
import {REASONING_EFFORTS, type ProviderInfo, type ReasoningEffort} from '../shared/protocol.ts';

export interface ModelPick {providerId: string; model: string; effort?: ReasoningEffort; /** JSON of the Settings default when picked. */ basis: string}

const KEY = 'muster.lastModelPick.v1';

/** The Settings default in the form a pick remembers it. */
export const settingsBasis = (settingsDefault: unknown): string => JSON.stringify(settingsDefault ?? null);

function isPick(value: unknown): value is ModelPick {
  if (!value || typeof value !== 'object') return false;
  const pick = value as Record<string, unknown>;
  return typeof pick.providerId === 'string' && !!pick.providerId && typeof pick.model === 'string' && !!pick.model.trim() && typeof pick.basis === 'string'
    && (pick.effort === undefined || (typeof pick.effort === 'string' && (REASONING_EFFORTS as readonly string[]).includes(pick.effort)));
}

export function readModelPick(): ModelPick | null {
  try { const value = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return isPick(value) ? value : null; } catch { return null; }
}

/** Records a model or effort the user picked. `settingsDefault` is the current Settings › General default model. */
export function rememberModelPick(pick: {providerId?: string; model?: string; effort?: ReasoningEffort | null}, settingsDefault: unknown): void {
  const value = {providerId: pick.providerId ?? '', model: pick.model?.trim() ?? '', ...(pick.effort ? {effort: pick.effort} : {}), basis: settingsBasis(settingsDefault)};
  if (!isPick(value)) return;
  try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* storage full or unavailable: the Settings default applies */ }
}

/**
 * The pick as a new chat's model, when it still applies: made under the current Settings default, on a provider that is
 * ready and still offers the model. An effort the model does not offer is dropped (the model's own default applies).
 */
export function usableModelPick(pick: ModelPick | null, providers: readonly ProviderInfo[], settingsDefault: unknown): {providerId: string; id: string; effort?: ReasoningEffort} | null {
  if (!pick || pick.basis !== settingsBasis(settingsDefault)) return null;
  const model = providers.find(provider => provider.available && provider.id === pick.providerId)?.models.find(entry => entry.id === pick.model);
  if (!model) return null;
  const effort = pick.effort && (!model.efforts || model.efforts.includes(pick.effort)) ? pick.effort : undefined;
  return {providerId: pick.providerId, id: pick.model, ...(effort ? {effort} : {})};
}

/** What a new chat starts on: a Project or folder default in its place, else the last pick, else the resolved default. */
export function newChatDefault<T extends {providerId: string; id: string; effort?: ReasoningEffort; source?: string}>(resolved: T | null, pick: {providerId: string; id: string; effort?: ReasoningEffort} | null): T | {providerId: string; id: string; effort?: ReasoningEffort} | null {
  if (resolved && (resolved.source === 'project' || resolved.source === 'folder')) return resolved;
  return pick ?? resolved;
}
