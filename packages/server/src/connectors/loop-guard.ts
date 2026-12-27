/**
 * Stops two bots (or a bot and this agent) from answering each other forever. A bot-authored message reaches an agent only through a route
 * that explicitly allows bots; even then the guard counts consecutive bot-woken turns in a conversation (any human message resets the count),
 * limits how often one bot can wake one conversation, and puts a noisy pair into a cool-down. A blocked message is never silent: the registry
 * records a connector event with the reason, and never replies to a bot.
 */
import type { Clock } from '../abuse-guard.ts';

export type BotVerdict = { ok: true } | { ok: false; reason: 'hop-cap' | 'pair-rate' | 'cooldown'; detail: string };

export class LoopGuard {
  private readonly hops = new Map<string, number>();
  private readonly pairs = new Map<string, { times: number[]; coolUntil: number }>();
  private readonly o: { hopCap: number; pairMax: number; pairWindowMs: number; cooldownMs: number; maxKeys: number };
  private readonly clock: Clock;
  constructor(options: Partial<{ hopCap: number; pairMax: number; pairWindowMs: number; cooldownMs: number; maxKeys: number; clock: Clock }> = {}) {
    this.o = { hopCap: 4, pairMax: 6, pairWindowMs: 60_000, cooldownMs: 5 * 60_000, maxKeys: 2_000, ...options };
    this.clock = options.clock ?? { now: () => Date.now() };
  }
  /** A person wrote in the conversation: the chain of bot turns starts again. */
  human(conversation: string): void { this.hops.delete(conversation); }
  /** A bot message that a route allows is about to wake an agent. */
  bot(conversation: string, botId: string): BotVerdict {
    const now = this.clock.now();
    const pairKey = `${conversation}|${botId}`;
    const pair = this.pairs.get(pairKey) ?? { times: [], coolUntil: 0 };
    this.pairs.delete(pairKey);
    this.pairs.set(pairKey, pair);
    this.trim(this.pairs);
    if (pair.coolUntil > now) return { ok: false, reason: 'cooldown', detail: `this bot is cooling down for another ${Math.ceil((pair.coolUntil - now) / 1000)} s after it woke the agent too fast` };
    pair.times = pair.times.filter(t => now - t < this.o.pairWindowMs);
    if (pair.times.length >= this.o.pairMax) { pair.coolUntil = now + this.o.cooldownMs; pair.times = []; return { ok: false, reason: 'pair-rate', detail: `more than ${this.o.pairMax} bot messages in ${Math.round(this.o.pairWindowMs / 1000)} s` }; }
    const hops = (this.hops.get(conversation) ?? 0) + 1;
    this.hops.delete(conversation);
    this.hops.set(conversation, hops);
    this.trim(this.hops);
    if (hops > this.o.hopCap) return { ok: false, reason: 'hop-cap', detail: `${this.o.hopCap} bot-woken turns in a row with no person writing; a person's message resets this` };
    pair.times.push(now);
    return { ok: true };
  }
  private trim(map: Map<string, unknown>) { while (map.size > this.o.maxKeys) map.delete(map.keys().next().value as string); }
  get size(): number { return this.hops.size + this.pairs.size; }
}
