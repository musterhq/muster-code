import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Maximize2,
  Minimize2,
  NotebookPen,
  X,
} from 'lucide-react';
import { Annotations } from './Annotations';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { Result, Space } from '../main/enterprise/session';

type Row = Result['rows'][number];
const formats = { pdf: 'PDF', xlsx: 'Excel', docx: 'Word' };
type Format = keyof typeof formats;
export type Preview = { id: string; title: string } & (
  { kind: 'document'; format: Format } | { kind: 'record'; doctype: string }
);

export function canReadRecord(space: Space, doctype: string) {
  return (
    space.records && space.record_types.includes(doctype)
  );
}

export async function prepareDocument(workspace: string, order: string, kind: string): Promise<Preview> {
  const result = (await window.entry.run('prepare', { workspace, order, kind })) as Result;
  const row = result.rows[0];
  if (!row?.document_id) throw new Error('Document unavailable');
  return { kind: 'document', id: row.document_id, title: row.document_title || order, format: 'pdf' };
}

export function attachment(row: Row, space: Space): Preview | undefined {
  if (space.documents && row.document_id) {
    const format = row.document_format;
    return {
      kind: 'document',
      id: row.document_id,
      title: row.document_title || 'Document',
      format: format === 'xlsx' || format === 'docx' ? format : 'pdf',
    };
  }
  if (row.record_id && canReadRecord(space, row.record_type)) {
    return { kind: 'record', id: row.record_id, doctype: row.record_type, title: row.record_type==='Daily brief'?'What needs attention':row.record_id };
  }
}

export function FileCard({ item, open }: { item: Preview; open: (value: Preview) => void }) {
  return (
    <button className="file-card" onClick={() => open(item)} aria-label={'Open ' + item.title}>
      {item.kind === 'document' && item.format === 'xlsx' ? <FileSpreadsheet /> : <FileText />}
      <span>
        {item.title}
        <small>{item.kind === 'record' ? item.doctype : formats[item.format]}</small>
      </span>
      <ChevronRight />
    </button>
  );
}

type Sheet = { info: Row; columns: string[]; values: string[][] };
function parseSheet(info: Row): Sheet {
  const columns = JSON.parse(info.columns),
    values = JSON.parse(info.values);
  const strings = (arr: unknown) => Array.isArray(arr) && arr.every((value) => typeof value === 'string');
  if (!strings(columns) || !Array.isArray(values) || !values.every(strings))
    throw new Error('Invalid preview');
  return { info, columns, values };
}

type PaneProps = { item: Preview; expanded: boolean; toggle: () => void; close: () => void; space: Space };
export function DocumentPane(props: PaneProps) {
  const [linked, setLinked] = useState<Preview>();
  const { space, item } = props;
  const permitted =
    linked && (linked.kind === 'document' ? space.documents : canReadRecord(space, linked.doctype));
  const active = linked && permitted ? linked : item;
  return (
    <PaneContents
      {...props}
      key={JSON.stringify(active)}
      item={active}
      back={active === item ? undefined : () => setLinked(undefined)}
      open={(value) => setLinked(value.id === item.id && item.kind === value.kind ? undefined : value)}
    />
  );
}

function PaneContents({
  item,
  expanded,
  toggle,
  close,
  space,
  back,
  open,
}: PaneProps & { back?: () => void; open: (value: Preview) => void }) {
  const workspace = space.id;
  const currentPane = useRef(true);
  useEffect(() => {
    currentPane.current = true;
    return () => {
      currentPane.current = false;
    };
  }, []);
  const [format, setFormat] = useState<Format>(item.kind === 'document' ? item.format : 'docx');
  const [sheet, setSheet] = useState<Sheet>();
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [annotating, setAnnotating] = useState(false);
  const [anchor, setAnchor] = useState('Document');
  const [page, setPage] = useState(0);
  const notesButton = useRef<HTMLButtonElement>(null);
  const canAnnotate = !!space.annotations && item.kind === 'document' && !!sheet;
  const showNotes = canAnnotate && annotating;
  useEffect(() => {
    if (!canAnnotate) setAnnotating(false);
    setAnchor('Document');
  }, [canAnnotate, format, sheet?.info.updated]);
  function closeNotes() {
    setAnnotating(false);
    notesButton.current?.focus();
  }
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    let current = true;
    const pending =
      item.kind === 'record'
        ? window.entry.run('record', { workspace, record: item.id, doctype: item.doctype })
        : window.entry.run('document', { workspace, document: item.id, format: 'preview' });
    void pending
      .then((value) => {
        if (!current) return;
        setSheet(parseSheet((value as Result).rows[0]));
        setFailed(false);
      })
      .catch(() => {
        if (current) {
          setSheet(undefined);
          setFailed(true);
        }
      });
    return () => {
      current = false;
    };
  }, [item, workspace, space]);
  async function save() {
    setSaving(true);
    setNotice('');
    try {
      const saved = await window.entry.run('saveDocument', { workspace, document: item.id, format });
      if (saved) setNotice(formats[format] + ' saved.');
    } catch {
      setNotice('Couldn’t save this file. Check your access and try again.');
    } finally {
      setSaving(false);
    }
  }
  async function recordAction(action: 'handover' | 'desk') {
    if (item.kind !== 'record') return;
    setSaving(true);
    setNotice('');
    try {
      if (action === 'handover') {
        const doc = await prepareDocument(workspace, item.id, 'handover');
        if (currentPane.current) open(doc);
      } else {
        await window.entry.run('openRecord', { workspace, record: item.id, doctype: item.doctype });
      }
    } catch {
      setNotice(
        action === 'desk'
          ? 'Couldn’t open this record in Frappe.'
          : 'Couldn’t prepare a handover. Check your access and try again.'
      );
    } finally {
      setSaving(false);
    }
  }
  const source = sheet?.info;
  const sizeLabel = expanded ? 'Restore split view' : 'Open full width';
  return (
    <section
      className="document-pane"
      tabIndex={-1}
      ref={panel}
      aria-label="Preview"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
      }}
    >
      <div className="document-top">
        {back && (
          <button aria-label="Back to original preview" title="Back" onClick={back}>
            <ChevronLeft />
          </button>
        )}
        <div>
          <small>{item.kind === 'record' ? item.doctype : 'Document'}</small>
          <h2 title={item.title}>{item.title}</h2>
        </div>
        {canAnnotate && (
          <button
            className="annotation-toggle"
            ref={notesButton}
            title="Annotations"
            aria-label="Annotations"
            aria-expanded={showNotes}
            onClick={() => setAnnotating((value) => !value)}
          >
            <NotebookPen />
          </button>
        )}
        <button className="expand-preview" title={sizeLabel} aria-label={sizeLabel} onClick={toggle}>
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button title="Close preview" aria-label="Close preview" onClick={close}>
          <X />
        </button>
      </div>
      {item.kind === 'document' && (
        <div className="document-tools">
          <div role="group" aria-label="File format">
            {(Object.keys(formats) as Format[]).map((value) => (
              <button
                key={value}
                disabled={saving}
                aria-pressed={value === format}
                onClick={() => {
                  if (value !== format) setPage(0);
                  setFormat(value);
                  setNotice('');
                }}
              >
                {formats[value]}
              </button>
            ))}
          </div>
          <button
            className="primary"
            disabled={!sheet || saving}
            onClick={() => void save()}
            aria-label={'Download ' + formats[format]}
          >
            <Download />
            {saving ? 'Saving…' : 'Download'}
          </button>
        </div>
      )}
      {notice && (
        <small className="save-notice" role="status">
          {notice}
        </small>
      )}
      <div className="document-surface" key={format}>
        {item.kind === 'document' && source?.source_id && canReadRecord(space, source.source_type) && (
          <div className="document-source">
            <span>
              {source.source_id}
              {source.supplier && <small>{source.supplier}</small>}
            </span>
            <button
              onClick={() =>
                open({
                  kind: 'record',
                  id: source.source_id,
                  doctype: source.source_type,
                  title: source.source_id,
                })
              }
            >
              View source
              <ChevronRight />
            </button>
          </div>
        )}
        {item.kind === 'record' && item.doctype !== 'Daily brief' && sheet && (
          <div className="record-actions">
            <button disabled={saving} onClick={() => void recordAction('desk')}>
              Open in Frappe
              <ExternalLink />
            </button>
            {space.documents && item.doctype === 'Purchase Order' && (
              <button disabled={saving} onClick={() => void recordAction('handover')}>
                Prepare handover
              </button>
            )}
          </div>
        )}
        {failed ? (
          <p role="alert">This preview isn’t available. Refresh to check your access.</p>
        ) : !sheet ? (
          <p role="status">Opening preview…</p>
        ) : sheet.info.kind==='brief' ? (
          <section className="brief-list">
            <small>{sheet.info.subtitle} · {sheet.info.status}</small>
            <h2>{sheet.values.length?'Needs attention':'Nothing to follow up'}</h2>
            {sheet.values.map(([type,id,title,date,status])=>(
              <button key={type+id} disabled={!canReadRecord(space,type)}
                onClick={()=>open({kind:'record',doctype:type,id,title:id})}>
                <span><small>{type} · {id}</small><strong>{title}</strong>
                  <small>{status} · {type==='Issue'?'Opened':'Due'} {date.slice(0,10)}</small></span>
                <ChevronRight />
              </button>
            ))}
            <small>{sheet.info.footer}</small>
          </section>
        ) : format === 'pdf' ? (
          <PdfPages
            key={sheet.info.updated}
            workspace={workspace}
            id={item.id}
            sheet={sheet}
            onPage={setPage}
          />
        ) : (
          <Page
            sheet={sheet}
            spreadsheet={format === 'xlsx'}
            anchor={showNotes ? anchor : undefined}
            choose={setAnchor}
          />
        )}
      </div>
      {showNotes && sheet && (
        <Annotations
          key={JSON.stringify([item.id, sheet.info.updated])}
          workspace={workspace}
          id={item.id}
          format={format}
          page={page}
          count={sheet.values.length}
          columns={sheet.columns}
          close={closeNotes}
          anchor={anchor.startsWith('Page ') ? (page ? 'Page ' + page : 'Document') : anchor}
          choose={setAnchor}
        />
      )}
    </section>
  );
}

function Page({
  sheet,
  spreadsheet = false,
  anchor,
  choose,
}: {
  sheet: Sheet;
  spreadsheet?: boolean;
  anchor?: string;
  choose?: (value: string) => void;
}) {
  const { info, columns, values } = sheet;
  const record = info.kind === 'record';
  return (
    <div className={'document-page ' + (record ? 'record-page' : spreadsheet ? 'workbook' : 'report')}>
      <div className="document-heading">
        <div>
          <small>{info.subtitle}</small>
          <h2>{info.title}</h2>
        </div>
        {info.status && <strong>{info.status}</strong>}
      </div>
      {record && columns.length === 2 ? (
        <dl>
          {values.map(([label, value], index) => (
            <div key={index}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <div className="table-scroll" tabIndex={0} role="region" aria-label={info.title}>
          <table>
            <thead>
              <tr>
                {(spreadsheet || anchor) && <th aria-label="Row">{spreadsheet ? '4' : '#'}</th>}
                {columns.map((value, i) => (
                  <th scope="col" key={i}>
                    {spreadsheet && <small className="column-letter">{String.fromCharCode(65 + i)}</small>}
                    {value}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {values.map((row, i) => {
                const index = i + (spreadsheet ? 5 : 1);
                const label = 'Row ' + index;
                return (
                  <tr key={i} data-marked={anchor === label}>
                    {(spreadsheet || anchor) && (
                      <th scope="row">
                        {anchor ? (
                          <button
                            aria-label={'Annotate ' + label}
                            aria-pressed={anchor === label}
                            onClick={() => choose?.(label)}
                          >
                            {index}
                          </button>
                        ) : (
                          index
                        )}
                      </th>
                    )}
                    {row.map((value, j) => {
                      const cell = 'Cell ' + String.fromCharCode(65 + j) + index;
                      return (
                        <td key={j} data-marked={anchor === cell}>
                          {spreadsheet && anchor ? (
                            <button
                              aria-label={'Annotate ' + cell + ' · ' + value}
                              aria-pressed={anchor === cell}
                              onClick={() => choose?.(cell)}
                            >
                              {value || '–'}
                            </button>
                          ) : (
                            value
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <footer>
        {info.footer}
        {info.updated && <small>Updated {info.updated.slice(0, 16)}</small>}
      </footer>
    </div>
  );
}

// Only the visible page owns a canvas. PDF bytes never leave this renderer.
function PdfPages({
  workspace,
  id,
  sheet,
  onPage,
}: {
  workspace: string;
  id: string;
  sheet: Sheet;
  onPage: (page: number) => void;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [failed, setFailed] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    onPage(pdf && !failed ? page : 0);
  }, [pdf, failed, page, onPage]);
  useEffect(() => {
    let current = true,
      task: PDFDocumentLoadingTask | undefined;
    void Promise.all([
      import('pdfjs-dist'),
      window.entry.run('document', { workspace, document: id, format: 'pdf' }),
    ])
      .then(async ([lib, value]) => {
        if (!current) return;
        lib.GlobalWorkerOptions.workerSrc = new URL('../renderer/pdf.worker.mjs', window.location.href).href;
        const data = Uint8Array.from(atob((value as Result).rows[0].data), (char) => char.charCodeAt(0));
        task = lib.getDocument({
          data,
          useSystemFonts: true,
          disableAutoFetch: true,
          maxImageSize: 16777216,
        });
        const result = await task.promise;
        if (current) setPdf(result);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
      void task?.destroy();
    };
  }, [workspace, id]);
  useEffect(() => {
    const node = canvas.current;
    if (!pdf || !node) return;
    let current = true,
      task: RenderTask | undefined;
    void pdf
      .getPage(page)
      .then(async (value) => {
        if (!current) return;
        const base = value.getViewport({ scale: 1 });
        const viewport = value.getViewport({
          scale: Math.min(1800 / base.width, Math.sqrt(4000000 / (base.width * base.height))),
        });
        node.width = Math.ceil(viewport.width);
        node.height = Math.ceil(viewport.height);
        task = value.render({ canvas: node, viewport });
        await task.promise;
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
      task?.cancel();
    };
  }, [pdf, page]);
  if (failed)
    return (
      <>
        <small role="status">The PDF couldn’t be displayed. Showing the document contents.</small>
        <Page sheet={sheet} />
      </>
    );
  if (!pdf) return <p role="status">Opening PDF…</p>;
  return (
    <>
      {pdf.numPages > 1 && (
        <div className="pdf-nav">
          <button aria-label="Previous page" disabled={page === 1} onClick={() => setPage(page - 1)}>
            <ChevronLeft />
          </button>
          <span>
            Page {page} of {pdf.numPages}
          </span>
          <button aria-label="Next page" disabled={page === pdf.numPages} onClick={() => setPage(page + 1)}>
            <ChevronRight />
          </button>
        </div>
      )}
      <canvas key={page} ref={canvas} aria-label={sheet.info.title + ', page ' + page} />
      <details>
        <summary>Read document as text</summary>
        <Page sheet={sheet} />
      </details>
    </>
  );
}
