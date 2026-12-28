import { Check, ChevronDown, X } from 'lucide-react';
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PendingQuestion, PendingQuestionData, TimelineItem } from '../../shared/protocol';
import { invoke } from '../bridge';
import { answerOnce, requestUnavailable, respondQuestion } from '../store';
import { useStoreSelector } from '../useStore';
import { pickQuestionOption, questionAnswer, questionOptionValue } from './composerMenus';

/* Which individual questions are answered in the composer (CS-B11-1). The timeline's own question card turns into a pointer
 * while a composer panel hosts it, so the same question is never answerable in two places at once. */
const hosts = new Map<string, number>();
const hostListeners = new Set<() => void>();
const hostChanged = () => { for (const listener of hostListeners) listener(); };
function claimHost(itemId: string): () => void {
  hosts.set(itemId, (hosts.get(itemId) ?? 0) + 1); hostChanged();
  return () => { const left = (hosts.get(itemId) ?? 1) - 1; if (left > 0) hosts.set(itemId, left); else hosts.delete(itemId); hostChanged(); };
}
const subscribeHosts = (listener: () => void) => { hostListeners.add(listener); return () => { hostListeners.delete(listener); }; };
/** True only for the item currently shown by a composer. */
export function useQuestionHosted(itemId: string): boolean {
  return useSyncExternalStore(subscribeHosts, () => hosts.has(itemId), () => false);
}

export interface QuestionFlow {
  item: TimelineItem; data: PendingQuestionData; question: PendingQuestion; index: number; total: number; last: boolean;
  answers: Record<string, string[]>; collapsed: boolean; responding: boolean; error: string;
  /** 1–9 (0-based `option`): single-select picks and auto-advances after 200 ms; multi-select toggles. */
  pick(option: number): void;
  /** Custom answers live only in this request, never in the message draft. */
  typed: string;
  type(value: string): void;
  advance(): Promise<void>;
  previous(): void;
  dismiss(): Promise<void>;
  setCollapsed(value: boolean): void;
}

/** State for the oldest pending question of a chat; null when nothing is waiting. */
export function useQuestionFlow(chatId: string, pending: { item: TimelineItem; data: PendingQuestionData } | null): QuestionFlow | null {
  const id = pending?.item.id ?? '';
  const empty = () => ({id, index: 0, answers: {} as Record<string, string[]>, custom: [] as string[], collapsed: false, responding: false, error: ''});
  const [state, setState] = useState(empty);
  const advanceTimer = useRef(0);
  const current = state.id === id ? state : empty();
  useEffect(() => { if (state.id !== id) setState(current); window.clearTimeout(advanceTimer.current); }, [id]);
  const unavailable = useStoreSelector(state => !!pending && requestUnavailable(state, pending.item));
  useEffect(() => { if (id) return claimHost(id); }, [chatId, id]);
  useEffect(() => () => window.clearTimeout(advanceTimer.current), []);
  if (!pending) return null;
  const { item, data } = pending, total = data.questions.length;
  const index = Math.min(current.index, total - 1), question = data.questions[index]!, last = index === total - 1;
  const typed = current.custom[index] ?? '';
  const responding = current.responding || unavailable;
  const patch = (next: Partial<typeof current>) => setState(value => value.id === id ? { ...value, ...next } : value);
  const withText = (text: string) => {
    const custom = current.custom.slice();
    custom[index] = text;
    return custom;
  };
  const submit = async (answers: Record<string, string[]>) => {
    const missing = data.questions.findIndex(entry => !(answers[entry.id]?.length));
    if (missing >= 0) { patch({ answers, index: missing, error: `Answer “${data.questions[missing]!.header || data.questions[missing]!.question}” first.` }); return; }
    patch({ answers, responding: true, error: '' });
    const accepted = await respondQuestion(item, Object.fromEntries(data.questions.map(entry => [entry.id, { answers: answers[entry.id]! }])));
    if (!accepted) patch({ responding: false, error: 'The answer was not accepted. Your selections are kept.' });
  };
  return {
    item, data, question, index, total, last, typed, answers: current.answers, collapsed: current.collapsed, responding, error: current.error,
    type(value) {
      if (responding) return;
      window.clearTimeout(advanceTimer.current);
      patch({custom: withText(value), error: ''});
    },
    pick(option) {
      if (responding) return;
      const answers = pickQuestionOption(current.answers, question, option);
      if (!answers) return;
      patch({ answers, custom: withText(''), error: '' });
      window.clearTimeout(advanceTimer.current);
      if (!question.multiSelect && !last) advanceTimer.current = window.setTimeout(() => setState(value => value.id === id && value.index === index ? { ...value, index: index + 1 } : value), 200);
    },
    async advance() {
      if (responding) return;
      const answer = questionAnswer(current.answers, question, typed);
      if (!answer.length) { patch({ error: question.options.length ? 'Pick an option (1–' + Math.min(9, question.options.length) + ') or type an answer.' : 'Type an answer first.' }); return; }
      const answers = { ...current.answers, [question.id]: answer };
      window.clearTimeout(advanceTimer.current);
      if (!last) { patch({ answers, index: index + 1, error: '' }); return; }
      await submit(answers);
    },
    previous() { if (index > 0) { window.clearTimeout(advanceTimer.current); patch({ index: index - 1, error: '' }); } },
    async dismiss() {
      patch({ responding: true, error: '' });
      try { await answerOnce(item, () => invoke('question.dismiss', { id: item.id })); }
      catch (cause) { patch({ responding: false, error: cause instanceof Error ? cause.message : 'The question could not be dismissed.' }); }
    },
    setCollapsed(collapsed) { patch({ collapsed }); },
  };
}

/** T3's pending-input panel in the goal-strip slot above the card: header, i/N, collapse, Dismiss, 1–9 options, Previous / Next·Submit. */
export function ComposerQuestionPanel({ flow, onNext, onFocusInput }: { flow: QuestionFlow; onNext(): void; onFocusInput(): void }): React.ReactElement {
  const { question, index, total, last, collapsed, typed } = flow;
  const chosen = flow.answers[question.id] ?? [];
  const custom = typed.trim() && (question.allowCustomAnswer || !question.options.length);
  return <section className={`composer-question${collapsed ? ' is-collapsed' : ''}`} data-testid="composer-question" aria-label="Question from the agent">
    <header className="composer-question-head">
      <span className="composer-question-title">{question.header || 'Input needed'}</span>
      {total > 1 && <span className="composer-question-count" aria-label={`Question ${index + 1} of ${total}`}>{index + 1}/{total}</span>}
      <button type="button" className="composer-question-icon" aria-label={collapsed ? 'Expand question' : 'Collapse question'} aria-expanded={!collapsed} onClick={() => flow.setCollapsed(!collapsed)}><ChevronDown size={13} /></button>
      <button type="button" className="composer-question-dismiss" disabled={flow.responding} onClick={() => void flow.dismiss()}><X size={12} aria-hidden="true" />Dismiss</button>
    </header>
    {!collapsed && <>
      <p className="composer-question-text">{question.question}</p>
      {question.options.length > 0 && <div className="composer-question-options" role={question.multiSelect ? 'group' : 'radiogroup'} aria-label={question.question}>
        {question.options.map((option, at) => { const selected = chosen.includes(questionOptionValue(option)) && !custom;
          return <button key={`${at}:${option.label}`} type="button" role={question.multiSelect ? 'checkbox' : 'radio'} aria-checked={selected} data-testid="composer-question-option"
            className={`composer-question-option${selected ? ' is-selected' : ''}`} disabled={flow.responding} onMouseDown={event => event.preventDefault()} onClick={() => { flow.pick(at); onFocusInput(); }}>
            <span className="composer-question-option-text"><span>{option.label}</span>{option.description && <small>{option.description}</small>}</span>
            {selected ? <Check size={13} className="composer-question-check" aria-hidden="true" /> : at < 9 ? <kbd>{at + 1}</kbd> : null}
          </button>; })}
      </div>}
      {custom && <p className="composer-question-note">Your typed answer will be sent for this question.</p>}
      <footer className="composer-question-actions">
        {flow.error && <span className="composer-question-error" role="alert">{flow.error}</span>}
        {index > 0 && <button type="button" className="composer-question-previous" disabled={flow.responding} onClick={() => flow.previous()}>Previous</button>}
        <button type="button" className="composer-question-next" data-testid="composer-question-next" disabled={flow.responding} onMouseDown={event => event.preventDefault()}
          onClick={onNext}>{flow.responding ? 'Sending…' : last ? 'Submit' : 'Next'}</button>
      </footer>
    </>}
  </section>;
}
