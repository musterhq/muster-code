import {CircleHelp,Check,ArrowUp} from 'lucide-react';
import React, { useState } from 'react';
import type { PendingQuestionData, TimelineItem } from '../../shared/protocol';
import { answerOnce, requestUnavailable, respondQuestion } from '../store';
import { useStoreSelector } from '../useStore';
import { invoke } from '../bridge';
import './pending-question.css';
import { useQuestionHosted } from './ComposerQuestionPanel';
import { SecretPrompt } from './SecretPrompt';
import { DelegatedAsk } from './DelegationRows';

function questionData(item: TimelineItem): PendingQuestionData | null {
  const value = item.data;
  if (!value || value.method !== 'item/tool/requestUserInput' || !Array.isArray(value.questions)) return null;
  return value as unknown as PendingQuestionData;
}

function storedAnswers(item: TimelineItem): Record<string, string[]> {
  const answers = item.data && typeof item.data.answers === 'object' && item.data.answers !== null ? item.data.answers as Record<string, unknown> : {};
  return Object.fromEntries(Object.entries(answers).flatMap(([id, value]) => {
    const values = value && typeof value === 'object' && Array.isArray((value as Record<string, unknown>).answers) ? (value as Record<string, unknown>).answers : [];
    return [[id, (values as unknown[]).filter((answer): answer is string => typeof answer === 'string')]];
  }));
}
/** Readable end state; a question closed without answers told the provider it was cancelled. */
export function questionOutcome(item: TimelineItem): {label: string; detail?: string} {
  if (item.status === 'unavailable' || (item.data?.expiredReason === 'restart' && item.status !== 'expired')) return {label: 'Lost when Muster restarted', detail: 'Muster restarted while this question was open. The provider stopped waiting for it; use Ask again, or send your answer as a new message.'};
  if (item.data?.nonBlocking === true) {
    // ask_user: the run never waited, so nothing was cancelled at the provider.
    if (item.status === 'answered') return item.data.delivered === 'queued'
      ? {label: 'Answer saved', detail: 'This answer was queued. Check the conversation for delivery.'}
      : {label: 'Answer sent'};
    if (item.status === 'dismissed') return {label: 'Dismissed', detail: `The agent kept its default${typeof item.data.defaultAnswer === 'string' ? `: ${item.data.defaultAnswer}` : ''}.`};
  }
  switch (item.status) {
    case 'answered': return {label: 'Answer sent'};
    case 'dismissed': return {label: 'Dismissed', detail: 'The provider was told the question was declined.'};
    case 'expired': return {label: 'Expired', detail: 'No answer before the deadline; the provider was told the question was cancelled. Use Ask again to have it re-ask.'};
    case 'interrupted': return {label: 'Closed · the run stopped before an answer'};
    default: return {label: 'Closed'};
  }
}
function answerValues(answers: Record<string, string[]>, id: string): string[] {
  return Object.hasOwn(answers, id) ? answers[id]! : [];
}

export function PendingQuestion({ item }: { item: TimelineItem }): React.ReactElement {
  // #842: an agent's private secret or sudo request has its own card (a masked field; the value never reaches the timeline).
  if (item.data?.method === 'muster/secretRequest') return <SecretPrompt item={item}/>;
  return <ProviderQuestion item={item}/>;
}

function ProviderQuestion({ item }: { item: TimelineItem }): React.ReactElement {
  const data = questionData(item);
  const [answers, setAnswers] = useState<Record<string, string[]>>(() => storedAnswers(item));
  const [custom, setCustom] = useState<Record<string,string>>(() => {
    if (!data?.nonBlocking || !data.answerDeliveryError) return {};
    const saved: Record<string,string> = {};
    for (const q of data.questions) {
      const value = answers[q.id]?.[0];
      if (value && !q.isSecret && !q.options.some(o => (o.value ?? o.label) === value)) saved[q.id] = value;
    }
    return saved;
  });
  const [error, setError] = useState('');
  const [responding, setResponding] = useState(false);
  const hosted = useQuestionHosted(item.id);
  const unavailable = useStoreSelector(state => requestUnavailable(state, item));
  if (!data) return <div className="pending-question" role="alert">This question could not be displayed.</div>;
  // CS-B11-1: while the composer's panel hosts this question it is answered there (1–9, typed answer), not here too.
  if (hosted && item.status === 'pending') return <section className="pending-question is-hosted" data-testid="pending-question-hosted" aria-label="Provider question">
    <h3>Input needed</h3>
    <DelegatedAsk data={item.data}/>
    {data.questions.map(question => <p key={question.id}>{question.question}</p>)}
    <p className="pending-question-outcome"><span>Answer in the panel above the message box.</span></p>
  </section>;
  const pending = item.status === 'pending' && !responding && !unavailable;
  const incomplete = data.questions.some(question => {
    const values=answerValues(answers,question.id);
    return !values.length || values.some(value=>!value.trim());
  });
  const submit = async () => {
    if (!pending || incomplete) return;
    setError(''); setResponding(true);
    const accepted = await respondQuestion(item, Object.fromEntries(data.questions.map(question => [question.id, { answers: answers[question.id] }])));
    if (!accepted) { setResponding(false); setError('The answer was not accepted. Your selections are retained.'); }
  };
  const dismiss = async () => {
    if (!pending) return;
    setError(''); setResponding(true);
    try { await answerOnce(item, () => invoke('question.dismiss', { id: item.id })); }
    catch (cause) { setResponding(false); setError(cause instanceof Error ? cause.message : 'The question could not be dismissed.'); }
  };
  const reask = async () => {
    setError(''); setResponding(true);
    try { await invoke('approval.reask', { id: item.id }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not ask again.'); }
    finally { setResponding(false); }
  };
  const outcome = item.status === 'pending' ? null : questionOutcome(item);
  return <section className={`pending-question${item.status === 'pending' ? '' : ' is-settled'}`} aria-label="Provider question">
    <h3><CircleHelp size={15} aria-hidden/>{outcome?.label??(data.nonBlocking?'Quick question':'Your input is needed')}</h3>
    <DelegatedAsk data={item.data}/>
    {data.questions.map(question => {
      const values=answerValues(answers,question.id);
      const typed=custom[question.id]??'';
      const choose=(answer:string,selected:boolean)=>{
        setError('');
        setCustom(old=>({...old,[question.id]:''}));
        setAnswers(current=>{
          const previous=answerValues(current,question.id).filter(v=>v!==typed);
          return {...current,[question.id]:question.multiSelect
            ? selected?previous.filter(v=>v!==answer):[...previous,answer]
            : [answer]};
        });
      };
      return <fieldset key={question.id} disabled={!pending}>
        {question.header&&question.header.toLowerCase()!=='question'&&<legend>{question.header}</legend>}
        <p>{question.question}</p>
        {outcome?item.status==='answered'&&<div className="question-saved"><Check size={14} aria-hidden/>
          {question.isSecret?'Private answer sent':values.map(v=>question.options.find(o=>(o.value??o.label)===v)?.label??v).join(', ')}
        </div>:<>
          {question.options.map((option,i)=>{
            const answer=option.value??option.label,selected=!typed&&values.includes(answer);
            return <label key={i} className={'pending-question-option'+(selected?' is-chosen':'')}>
              <input type={question.multiSelect?'checkbox':'radio'} name={item.id+':'+question.id} checked={selected} onChange={()=>choose(answer,selected)}/>
              <span>{option.label}{option.description&&<small>{option.description}</small>}</span>
            </label>;
          })}
          {question.allowCustomAnswer&&<label className="pending-question-custom">
            <input type={question.isSecret?'password':'text'} autoComplete={question.isSecret?'off':undefined}
              aria-label={question.options.length?'Other answer':'Your answer'} maxLength={4096} value={typed}
              onChange={event=>{
                const value=event.currentTarget.value;
                setError('');setCustom(old=>({...old,[question.id]:value}));
                setAnswers(old=>({...old,[question.id]:value?[value]:[]}));
              }} placeholder={question.options.length?'Or write your own answer…':'Type your answer…'}/>
          </label>}
        </>}
      </fieldset>;
    })}
    {pending && <div className="pending-question-actions">
      {data.nonBlocking&&data.defaultAnswer&&<span className="pending-question-default">Default · {data.defaultAnswer}</span>}
      <button type="button" className="pending-question-dismiss" onClick={()=>void dismiss()}>Dismiss</button>
      <button type="button" className="pending-question-submit" disabled={incomplete} onClick={()=>void submit()}>Send answer <ArrowUp size={14} aria-hidden/></button>
    </div>}
    {responding && item.status === 'pending' && <span className="pending-question-status" role="status">Sending…</span>}
    {outcome?.detail && <p className="pending-question-outcome" role="status">{outcome.detail}</p>}
    {(item.status === 'expired' || item.status === 'unavailable' || (item.status === 'interrupted' && item.data?.expiredReason === 'stale')) && !item.data?.reaskedAt && <div className="pending-question-actions"><button type="button" className="pending-question-submit" disabled={responding} onClick={() => void reask()}>Ask again</button></div>}
    {pending && data.answerDeliveryError ? <p className="pending-question-outcome" role="alert">
      {data.answerDeliveryError === 'refused' ? 'The agent couldn’t take your answer. Nothing was queued. Try again.' : 'Delivery unconfirmed. Check the chat before sending again.'}
    </p> : error && <p className="pending-question-error" role="alert">{error}</p>}
  </section>;
}
