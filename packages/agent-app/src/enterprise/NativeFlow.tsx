import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Check, CircleAlert, KeyRound, Monitor, Plus, Square, Workflow, X } from 'lucide-react';
import type { NativeRun } from '../main/enterprise/native-flow';
import './NativeFlow.css';

type Send = (fields: Record<string, string>) => Promise<void>;

// Only rendered text in the current work area. Exclude the composer, navigation, controls and other panes.
export function visibleText(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const lines: string[] = [];
  while (walker.nextNode() && lines.length < 500) {
    const node = walker.currentNode,
      el = node.parentElement,
      text = node.textContent?.trim();
    if (
      !el ||
      !text ||
      el.closest(
        'input,textarea,select,form,button,script,style,nav,[hidden],[aria-hidden=true],[contenteditable],[data-private],.flow-approvals,.conversation-tools'
      )
    )
      continue;
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    if (!r.width || !r.height || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) continue;
    const top = document.elementFromPoint(r.left + Math.min(5, r.width / 2), r.top + Math.min(5, r.height / 2));
    if (!top || !(el.contains(top) || top.contains(el))) continue;
    if (/\b(password|passcode|secret|token|api[ _-]?key|authorization|bearer|otp)\b/i.test(text)) continue;
    lines.push(text);
  }
  return lines.join('\n').slice(0, 6000);
}

function Share({ challenge, busy, send }: { challenge: string; busy: boolean; send: Send }) {
  const [preview, setPreview] = useState('');
  const [edited, mark] = useState(false);
  const capture = () => {
    const article = document.querySelector<HTMLElement>('.shell > article');
    setPreview(article ? visibleText(article) : '');
    mark(true);
  };
  return (
    <section className="nf-card">
      <strong>
        <Monitor size={17} /> Share this view?
      </strong>
      <p>Review visible text from Muster before sharing. Remove anything private.</p>
      {edited && (
        <textarea
          aria-label="Screen text to share"
          rows={6}
          value={preview}
          maxLength={6000}
          onChange={(e) => setPreview(e.target.value)}
        />
      )}
      <div className="nf-actions">
        {edited ? (
          <button
            className="nf-go"
            disabled={busy || !preview.trim()}
            onClick={() => void send({ action: 'screen', challenge, screen: preview, decision: 'approve' })}
          >
            Share text
          </button>
        ) : (
          <button className="nf-go" onClick={capture} disabled={busy}>
            Preview text
          </button>
        )}
        {edited && (
          <button disabled={busy} onClick={capture}>
            Refresh
          </button>
        )}
        <button disabled={busy} onClick={() => void send({ action: 'screen', challenge, decision: 'deny' })}>
          Decline
        </button>
      </div>
    </section>
  );
}

const toolLabels: Record<string, string> = {
  read: 'Read a file',
  grep: 'Search project files',
  subagent: 'Delegate to a specialist',
  web_search: 'Search the web',
  web_fetch: 'Open a website',
  request_secret: 'Password request',
  read_screen: 'Screen request',
};
function ToolFields({ detail }: { detail: string }) {
  try {
    const obj = JSON.parse(detail);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return <pre>{detail}</pre>;
    return (
      <dl>
        {Object.entries(obj).map(([key, value]) => (
          <div key={key}>
            <dt>{key.replaceAll('_', ' ')}</dt>
            <dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
          </div>
        ))}
      </dl>
    );
  } catch {
    return <pre>{detail}</pre>;
  }
}

function Decision({ card, busy, send }: { card: NativeRun['cards'][number]; busy: boolean; send: Send }) {
  const secret = card.name === 'request_secret';
  const password = useRef<HTMLInputElement>(null);
  const [filled, setFilled] = useState(false);
  async function decide(approve: boolean) {
    const fields: Record<string, string> = {
      action: 'decide',
      challenge: card.id,
      decision: approve ? 'approve' : 'deny',
    };
    if (password.current) {
      if (approve) fields.password = password.current.value;
      password.current.value = '';
      setFilled(false);
    }
    await send(fields);
  }
  return (
    <section className="nf-card">
      <strong>
        {secret ? <KeyRound size={17} /> : <Workflow size={17} />}
        {secret ? 'Save a password in Frappe' : toolLabels[card.name] || card.name.replaceAll('_', ' ')}
      </strong>
      {card.reason && <p>{card.reason}</p>}
      {secret ? <pre>{card.detail}</pre> : <ToolFields detail={card.detail} />}
      {secret && (
        <>
          <p>Sent directly to the specified Password field. The model receives only the outcome.</p>
          <input
            type="password"
            ref={password}
            aria-label="Secret value"
            placeholder="Enter the value"
            autoComplete="new-password"
            maxLength={4096}
            onInput={(e) => setFilled(!!e.currentTarget.value.trim())}
          />
        </>
      )}
      <div className="nf-actions">
        <button className="nf-go" disabled={busy || (secret && !filled)} onClick={() => void decide(true)}>
          {secret ? 'Save in Frappe' : 'Allow once'}
        </button>
        <button disabled={busy} onClick={() => void decide(false)}>
          Decline
        </button>
      </div>
    </section>
  );
}

export function NativeFlow({ workspace, account, close }: { workspace: string; account: string; close: () => void }) {
  const storage = 'muster.flow.' + JSON.stringify([account, workspace]);
  const [sid, setSid] = useState(() => sessionStorage.getItem(storage) || '');
  const [run, setRun] = useState<NativeRun>();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const serial = useRef(0);
  const request = useRef({ text: '', id: '' });
  const log = useRef<HTMLDivElement>(null);
  const send: Send = async (fields) => {
    const turn = ++serial.current;
    const active = fields.action !== 'poll';
    if (active) setBusy(true);
    try {
      const response = (await window.entry.run('nativeFlow', { workspace, sid, ...fields })) as NativeRun;
      if (turn !== serial.current) return;
      if (response.state === 'budget') {
        setProblem('This workspace has too little allowance left for a Flow run. Your message is still here.');
        return;
      }
      sessionStorage.setItem(storage, response.sid);
      setSid(response.sid);
      setRun(response);
      setProblem('');
      if (fields.action === 'start') {
        setDraft('');
        request.current = { text: '', id: '' };
      }
    } catch {
      if (turn === serial.current) {
        setProblem('Flow couldn’t verify this request. Check access and refresh before trying again.');
        setRun(undefined);
      }
    } finally {
      if (turn === serial.current) setBusy(false);
    }
  };
  useEffect(() => {
    if (sid) void send({ action: 'poll' });
    return () => {
      serial.current++;
    };
  }, []);
  const running = run?.state === 'running' || run?.state === 'paused';
  useEffect(() => {
    if (!running || busy) return;
    const timer = setTimeout(() => {
      void send({ action: 'poll' });
    }, 1200);
    return () => clearTimeout(timer);
  }, [run, busy]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [run?.events.length, run?.cards.length, run?.screen]);
  function start() {
    if (busy || !draft.trim()) return;
    if (request.current.text !== draft) request.current = { text: draft, id: crypto.randomUUID() };
    void send({ action: 'start', prompt: draft.trim(), request_id: request.current.id });
  }
  return (
    <section className="native-flow" aria-label="Frappe Flow">
      <header>
        <Workflow size={18} />
        <strong>Frappe Flow</strong>
        {run && <span>{run.model}</span>}
        {sid && !running && !busy && (
          <button
            title="New Flow task"
            aria-label="New Flow task"
            onClick={() => {
              serial.current++;
              sessionStorage.removeItem(storage);
              setSid('');
              setRun(undefined);
              setProblem('');
            }}
          >
            <Plus />
          </button>
        )}
        <button title="Close Flow" aria-label="Close Flow" onClick={close}>
          <X />
        </button>
      </header>
      <div className="nf-scroll" ref={log}>
        {!run && !problem && !busy && !sid && (
          <div className="nf-start">
            <Workflow size={30} />
            <h2>Work with Flow</h2>
            <p>Ask about the view beside you or give your workspace agent a task.</p>
            <button onClick={() => setDraft('Review this screen and tell me what needs attention.')}>
              Review this screen
            </button>
          </div>
        )}
        {run?.events.map((event, i) => (
          <div key={i} className={'nf-event nf-' + event.kind}>
            {event.name && (
              <strong>
                {event.kind === 'error' ? <CircleAlert size={15} /> : <Check size={15} />}
                {toolLabels[event.name] || event.name.replaceAll('_', ' ')}
              </strong>
            )}
            {event.body}
          </div>
        ))}
        {run?.screen && <Share key={run.screen} challenge={run.screen} busy={busy} send={send} />}
        {run?.cards
          .filter((card) => !card.saved)
          .map((card) => (
            <Decision key={card.id} card={card} busy={busy} send={send} />
          ))}
        {problem && (
          <div className="nf-card" role="alert">
            {problem}
            {sid && <button onClick={() => void send({ action: 'poll' })}>Refresh</button>}
          </div>
        )}
      </div>
      {running ? (
        <footer>
          <span role="status">{run?.screen || run?.cards.length ? 'Waiting for you' : 'Working…'}</span>
          <button disabled={busy} onClick={() => void send({ action: 'stop' })}>
            <Square size={14} /> Stop
          </button>
        </footer>
      ) : !sid ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <textarea
            aria-label="Message Flow"
            maxLength={4000}
            value={draft}
            rows={2}
            placeholder="Ask Flow…"
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                start();
              }
            }}
          />
          <button type="submit" className="nf-go" aria-label="Send to Flow" disabled={busy || !draft.trim()}>
            <ArrowUp size={18} />
          </button>
        </form>
      ) : run ? (
        <footer>
          <span>Run ended</span>
          <button
            onClick={() => {
              sessionStorage.removeItem(storage);
              setRun(undefined);
              setSid('');
            }}
          >
            <Plus size={16} /> New task
          </button>
        </footer>
      ) : null}
    </section>
  );
}
