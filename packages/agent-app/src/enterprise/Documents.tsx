import {FileFeedback} from '../renderer/components/FileFeedback';
import { PlanModel, type OpenDrawing } from './PlanModel';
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
  Presentation,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  X,
} from 'lucide-react';
import {FileTypeIcon} from '../renderer/components/FileTypeIcon';
import { Annotations } from './Annotations';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { Result, Space } from '../main/enterprise/session';

type Row = Result['rows'][number];
const formats = { pdf: 'PDF', xlsx: 'Excel', docx: 'Word', pptx: 'PowerPoint' };
type Format = keyof typeof formats;
export type Preview = { id: string; title: string } & (
  | { kind: 'document'; format: Format }
  | { kind: 'record'; doctype: string }
);

export function canReadRecord(space: Space, doctype: string) {
  return space.records && space.record_types.includes(doctype);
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
      format: format === 'xlsx' || format === 'docx' || format === 'pptx' ? format : 'pdf',
    };
  }
  if (row.record_id && canReadRecord(space, row.record_type)) {
    return {
      kind: 'record',
      id: row.record_id,
      doctype: row.record_type,
      title: row.record_type === 'Daily brief' ? 'What needs attention' : row.record_id,
    };
  }
}

export function FileCard({ item, open }: { item: Preview; open: (value: Preview) => void }) {
  return (
    <button className="file-card" onClick={() => open(item)} aria-label={'Open ' + item.title}>
      {item.kind==='document'?<FileTypeIcon path={'file.'+item.format} size={20}/>:<FileText/>}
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
  if (!strings(columns) || !Array.isArray(values) || !values.every(strings)) throw new Error('Invalid preview');
  if (info.kind === 'order') {
    const decimal = (v: string) => typeof v === 'string' && v.length <= 128 && /^-?\d+(?:\.\d+)?$/.test(v);
    if (
      columns.length !== 5 ||
      values.some((line) => line.length !== 5 || ![line[1], line[3], line[4]].every(decimal)) ||
      (info.grand_total && !decimal(info.grand_total))
    )
      throw new Error('Invalid amounts');
  }
  return { info, columns, values };
}

type PaneProps = {
  item: Preview;
  expanded: boolean;
  toggle: () => void;
  close: () => void;
  space: Space;
  ask?: (item: Preview & { kind: 'record' }) => void;
  /** Opens a DXF or DWG attached to the record in the CAD pane. */
  openDrawing?: OpenDrawing;
};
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
  ask,
  openDrawing,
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
  const [draft, setDraft] = useState<{ revision: string; edits: Edits }>();
  const edits = sheet && draft?.revision === sheet.info.updated ? draft.edits : {};
  const changed = Object.keys(edits).length > 0;
  const invalid = format === 'xlsx' && Object.values(edits).some((value) => !validQuantity(value));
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
          setDraft(undefined);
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
      const saved = await window.entry.run('saveDocument', {
        workspace,
        document: item.id,
        format,
        ...(format === 'xlsx' && changed ? { edits: JSON.stringify(edits) } : {}),
      });
      if (saved)
        setNotice(
          format === 'xlsx' && changed
            ? 'Excel copy saved. The source is unchanged.'
            : formats[format] + ' saved.'
        );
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
        const target = await window.entry.run('openRecord', {
          workspace,
          record: item.id,
          doctype: item.doctype,
        });
        if (typeof target === 'string' && currentPane.current) {
          if (!space.browser || !space.browser_hosts.includes(new URL(target).host)) {
            setNotice('Your organisation has not enabled this site in the work pane.');
            return;
          }
          window.dispatchEvent(new CustomEvent('muster:work-link', { detail: { url: target, workspace } }));
        }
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
        if (showNotes && (e.metaKey||e.ctrlKey) && e.key==='.') {e.preventDefault();closeNotes();}
      }}
    >
      <div className="document-top">
        {back && (
          <button aria-label="Back to original preview" title="Back" onClick={back}>
            <ChevronLeft />
          </button>
        )}
        {item.kind==='document'&&<FileTypeIcon path={'file.'+format} size={17}/>}
        <div>
          <small>{item.kind === 'record' ? item.doctype : 'Document'}</small>
          <h2 title={item.title}>{item.title}</h2>
        </div>
        {canAnnotate&&sheet&&!showNotes&&<FileFeedback key={sheet.info.updated} identity={sheet} name={item.title} remote={{kind:'document',workspace,reference:item.id}} view={format} insertLabel="Save to annotations" insert={async value=>{
          if(value.length>1000)return 'Save fewer comments at once. The limit is 1,000 characters.';
          try{
            await window.entry.run('annotate',{workspace,document:item.id,format,anchor:'Document',body:value});
            setAnnotating(true);return true;
          }catch{return 'Could not save. Check document access and try again.'}
        }}/>}
        {canAnnotate && (
          <button
            className="annotation-toggle"
            ref={notesButton}
            title="Saved annotations"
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
                data-edited={value === 'xlsx' && changed}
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
            disabled={!sheet || saving || invalid}
            onClick={() => void save()}
            title={'Download ' + formats[format]}
            aria-label={'Download ' + formats[format]}
          >
            <Download />
            <span>{saving ? 'Saving…' : 'Download'}</span>
          </button>
        </div>
      )}
      {notice && (
        <small className="save-notice" role="status">
          {notice}
        </small>
      )}
      <div
        className="document-surface"
        key={format}
        data-format={item.kind === 'document' ? format : undefined}
      >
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
        {item.kind === 'record' && item.doctype !== 'Daily brief' && sheet && space.drawings && (
          <PlanModel
            key={JSON.stringify(['plan', space.id, item.doctype, item.id])}
            workspace={space.id}
            doctype={item.doctype}
            record={item.id}
            openDrawing={openDrawing}
          />
        )}
        {item.kind === 'record' && item.doctype !== 'Daily brief' && sheet && (
          <div className="record-actions">
            <button disabled={saving} onClick={() => void recordAction('desk')}>
              Open in Frappe
              <ExternalLink />
            </button>
            {ask && space.agent && canReadRecord(space, item.doctype) && (
              <button disabled={saving} onClick={() => ask(item)}>
                Ask in chat
              </button>
            )}
            {space.documents && item.doctype === 'Purchase Order' && (
              <button disabled={saving} onClick={() => void recordAction('handover')}>
                Prepare handover
              </button>
            )}
          </div>
        )}
        {item.kind === 'record' && sheet && sheet.info.editor && (
          <RecordEditor
            key={JSON.stringify(['editor', workspace, item.doctype, item.id])}
            item={item}
            workspace={workspace}
            info={sheet.info}
            reload={setSheet}
          />
        )}
        {failed ? (
          <p role="alert">This preview isn’t available. Refresh to check your access.</p>
        ) : !sheet ? (
          <p role="status">Opening preview…</p>
        ) : sheet.info.kind === 'brief' ? (
          <section className="brief-list">
            <small>
              {sheet.info.subtitle} · {sheet.info.status}
            </small>
            <h2>{sheet.values.length ? 'Needs attention' : 'Nothing to follow up'}</h2>
            {sheet.values.map(([type, id, title, date, status]) => (
              <button
                key={type + id}
                disabled={!canReadRecord(space, type)}
                onClick={() => open({ kind: 'record', doctype: type, id, title: id })}
              >
                <span>
                  <small>
                    {type} · {id}
                  </small>
                  <strong>{title}</strong>
                  <small>
                    {status} · {type === 'Issue' ? 'Opened' : 'Due'} {date.slice(0, 10)}
                  </small>
                </span>
                <ChevronRight />
              </button>
            ))}
            <small>{sheet.info.footer}</small>
          </section>
        ) : item.kind === 'document' && format === 'xlsx' ? (
          <Worksheet
            key={sheet.info.updated}
            sheet={sheet}
            edits={edits}
            saving={saving}
            onEdit={(next) => {
              setDraft({ revision: sheet.info.updated, edits: next });
              setNotice('');
            }}
            anchor={showNotes ? anchor : undefined}
            choose={setAnchor}
          />
        ) : item.kind === 'document' &&
          (format === 'pdf' || format === 'pptx' || (format === 'docx' && !showNotes)) ? (
          <PdfPages
            format={format}
            key={sheet.info.updated}
            workspace={workspace}
            id={item.id}
            sheet={sheet}
            onPage={setPage}
          />
        ) : (
          <Page sheet={sheet} anchor={showNotes ? anchor : undefined} choose={setAnchor} />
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
          columns={format === 'xlsx' ? headings(sheet) : sheet.columns}
          close={closeNotes}
          anchor={
            /^(Page|Slide) /.test(anchor)
              ? page
                ? (format === 'pptx' ? 'Slide ' : 'Page ') + page
                : 'Document'
              : anchor
          }
          choose={setAnchor}
        />
      )}
    </section>
  );
}

function Page({ sheet, anchor, choose }: { sheet: Sheet; anchor?: string; choose?: (value: string) => void }) {
  const { info, columns, values } = sheet;
  const record = info.kind === 'record';
  return (
    <div className={'document-page ' + (record ? 'record-page' : 'report')}>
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
                {anchor && <th aria-label="Row">#</th>}
                {columns.map((value, i) => (
                  <th scope="col" key={i}>
                    {value}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {values.map((row, i) => {
                const label = 'Row ' + (i + 1);
                return (
                  <tr key={i} data-marked={anchor === label}>
                    {anchor && (
                      <th scope="row">
                        <button
                          aria-label={'Annotate ' + label}
                          aria-pressed={anchor === label}
                          onClick={() => choose?.(label)}
                        >
                          {i + 1}
                        </button>
                      </th>
                    )}
                    {row.map((value, j) => (
                      <td key={j}>{value}</td>
                    ))}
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
  format,
}: {
  format: 'pdf' | 'docx' | 'pptx';
  workspace: string;
  id: string;
  sheet: Sheet;
  onPage: (page: number) => void;
}) {
  const slides = format === 'pptx';
  const [zoom, setZoom] = useState(100);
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
      window.entry.run('document', {
        workspace,
        document: id,
        format: slides ? 'slides' : format === 'docx' ? 'word_preview' : 'pdf',
      }),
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
  }, [workspace, id, format]);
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
        <small role="status">The {formats[format]} preview couldn’t open. Showing the document contents.</small>
        <Page sheet={sheet} />
      </>
    );
  if (!pdf) return <p role="status">Opening {formats[format]}…</p>;
  const unit = slides ? 'slide' : 'page';
  return (
    <section
      className={slides ? 'print-preview deck' : 'print-preview'}
      aria-label={formats[format] + ' preview'}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          setPage((previous) =>
            Math.max(1, Math.min(pdf.numPages, previous + (e.key === 'ArrowRight' ? 1 : -1)))
          );
        }
      }}
    >
      <div className="pdf-nav">
        <button aria-label={'Previous ' + unit} disabled={page === 1} onClick={() => setPage(page - 1)}>
          <ChevronLeft />
        </button>
        <span aria-live="polite">
          {slides ? 'Slide' : 'Page'} {page} of {pdf.numPages}
        </span>
        <button aria-label={'Next ' + unit} disabled={page === pdf.numPages} onClick={() => setPage(page + 1)}>
          <ChevronRight />
        </button>
        <button aria-label="Zoom out" disabled={zoom === 100} onClick={() => setZoom(zoom - 50)}>
          <ZoomOut />
        </button>
        <button aria-label="Fit to width" title="Fit to width" onClick={() => setZoom(100)}>
          {zoom === 100 ? 'Fit' : zoom + '%'}
        </button>
        <button aria-label="Zoom in" disabled={zoom === 250} onClick={() => setZoom(zoom + 50)}>
          <ZoomIn />
        </button>
      </div>
      <div className="print-scroll" key={page} data-zoom={zoom}>
        <canvas ref={canvas} aria-label={sheet.info.title + ', ' + unit + ' ' + page} />
      </div>
      {slides && pdf.numPages > 1 && (
        <div className="slide-strip" role="group" aria-label="Slides">
          {Array.from({ length: pdf.numPages }, (_, i) => (
            <SlideThumbnail
              key={i}
              pdf={pdf}
              index={i + 1}
              selected={page === i + 1}
              open={() => setPage(i + 1)}
            />
          ))}
        </div>
      )}
      <details>
        <summary>Read document as text</summary>
        <Page sheet={sheet} />
      </details>
    </section>
  );
}

function SlideThumbnail({
  pdf,
  index,
  selected,
  open,
}: {
  pdf: PDFDocumentProxy;
  index: number;
  selected: boolean;
  open: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let current = true,
      task: RenderTask | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        void pdf
          .getPage(index)
          .then(async (slide) => {
            if (!current) return;
            const viewport = slide.getViewport({ scale: 192 / slide.getViewport({ scale: 1 }).width });
            node.width = 192;
            node.height = Math.ceil(viewport.height);
            task = slide.render({ canvas: node, viewport });
            await task.promise;
          })
          .catch(() => {
            if (current) node.hidden = true;
          });
      },
      { root: node.closest('.slide-strip') }
    );
    observer.observe(node);
    return () => {
      current = false;
      observer.disconnect();
      task?.cancel();
    };
  }, [pdf, index]);
  useEffect(() => {
    const button = ref.current?.parentElement;
    const rail = button?.parentElement;
    if (selected && button && rail) {
      const delta = button.getBoundingClientRect().left - rail.getBoundingClientRect().left;
      if (delta < 0 || delta + button.offsetWidth > rail.clientWidth)
        rail.scrollLeft += delta - (rail.clientWidth - button.offsetWidth) / 2;
    }
  }, [selected]);
  return (
    <button aria-label={'Go to slide ' + index} aria-pressed={selected} onClick={open}>
      <canvas ref={ref} />
      <span>{index}</span>
    </button>
  );
}

type Edits = Record<string, string>;
const validQuantity = (value: string) => /^\d{1,9}(?:\.\d{1,3})?$/.test(value) && Number(value) > 0;
const cellName = (row: number, col: number) => String.fromCharCode(65 + col) + row;
function headings(sheet: Sheet) {
  if (sheet.info.kind !== 'order') return sheet.columns;
  const currency = sheet.info.currency || sheet.columns[4].match(/\(([^)]+)\)/)?.[1];
  const suffix = currency ? ' (' + currency + ')' : '';
  return [...sheet.columns, 'ERP qty', 'Revised' + suffix, 'Change' + suffix];
}

// Match the exported workbook's decimal arithmetic, including half-cent ties.
// Source amounts may carry more precision than the two-place revised amount.
function calculate(sheet: Sheet, edits: Edits) {
  const { info, values } = sheet;
  if (info.kind !== 'order')
    return { lines: values.map((cells) => ({ cells, editable: false })), totals: [], currency: '' };
  const grand = info.grand_total || info.footer.match(/Grand total\s+\S+\s+(-?\d+(?:\.\d+)?)/)?.[1];
  const currency = info.currency || sheet.columns[4].match(/\(([^)]+)\)/)?.[1] || '';
  const precision = (v: string) => v.split('.')[1]?.length || 0;
  const places = Math.max(
    3,
    precision(grand || ''),
    ...values.flatMap((line) => [1, 3, 4].map((i) => precision(line[i])))
  );
  const unit = 10n ** BigInt(places);
  const decimal = (value: string) => {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole + fraction.padEnd(places, '0'));
  };
  const money = (value: bigint) => {
    const abs = value < 0n ? -value : value;
    const fraction = String(abs % unit)
      .padStart(places, '0')
      .replace(/0+$/, '')
      .padEnd(2, '0');
    return (value < 0n ? '-' : '') + String(abs / unit) + '.' + fraction;
  };
  const extended = (qty: string, rate: string) => {
    const product = decimal(qty) * decimal(rate);
    const divisor = (unit * unit) / 100n;
    return ((product + ((product < 0n ? -1n : 1n) * divisor) / 2n) / divisor) * (unit / 100n);
  };
  let original = 0n,
    revised = 0n;
  const lines = values.map((source, i) => {
    const [, quantity, , rate, amount] = source;
    const base = decimal(amount);
    const editable = extended(quantity, rate) === base;
    const changed = edits[String(i + 5)];
    const valid = changed === undefined || validQuantity(changed);
    const updated = editable && changed !== undefined && valid ? extended(changed, rate) : base;
    original += base;
    revised += updated;
    const cells = [...source, quantity, valid ? money(updated) : '—', valid ? money(updated - base) : '—'];
    cells[1] = changed ?? quantity;
    return { cells, editable };
  });
  const invalid = Object.values(edits).some((value) => !validQuantity(value));
  const total = (title: string, a: bigint, b: bigint) => [
    title,
    money(a),
    invalid ? '—' : money(b),
    invalid ? '—' : money(b - a),
  ];
  const totals = [total('Items subtotal', original, revised)];
  if (grand) {
    const adjustment = decimal(grand) - original;
    totals.push(
      total('Other charges and adjustments', adjustment, adjustment),
      total('Grand total', decimal(grand), revised + adjustment)
    );
  }
  return { lines, totals, currency };
}

function Worksheet({
  sheet,
  edits,
  saving,
  onEdit,
  anchor,
  choose,
}: {
  sheet: Sheet;
  edits: Edits;
  saving: boolean;
  onEdit: (next: Edits) => void;
  anchor?: string;
  choose: (value: string) => void;
}) {
  const [cursor, setCursor] = useState({ row: 5, column: 0 });
  const { row, column } = cursor;
  const names = headings(sheet);
  const { lines, totals, currency } = React.useMemo(() => calculate(sheet, edits), [sheet, edits]);
  const current = lines[row - 5];
  const isOrder = sheet.info.kind === 'order';
  const formula =
    isOrder && column === 6
      ? current?.editable
        ? '=ROUND(B' + row + '*D' + row + ',2)'
        : '=E' + row
      : isOrder && column === 7
        ? '=G' + row + '-E' + row
        : (current?.cells[column] ?? '');
  const changed = Object.keys(edits).length > 0;
  const invalid = Object.values(edits).some((value) => !validQuantity(value));
  const grand = totals.at(-1);
  const table = useRef<HTMLTableElement>(null);
  function modify(index: number, value: string) {
    const next = { ...edits };
    if (value === sheet.values[index - 5][1]) delete next[index];
    else next[index] = value;
    onEdit(next);
  }
  function navigate(e: React.KeyboardEvent, r: number, c: number) {
    if (e.key === 'Escape' && c === 1 && edits[r] !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      modify(r, sheet.values[r - 5][1]);
      return;
    }
    if (e.target instanceof HTMLInputElement && ['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const delta: Record<string, number[]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
      Enter: [1, 0],
    };
    if (!delta[e.key] || (e.key === 'Enter' && !(e.target instanceof HTMLInputElement))) return;
    e.preventDefault();
    const [dr, dc] = delta[e.key];
    table.current?.querySelector<HTMLElement>('[data-address="' + cellName(r + dr, c + dc) + '"]')?.focus();
  }
  return (
    <section className="worksheet" aria-label="Worksheet">
      <div className="worksheet-title">
        <div>
          <small>
            {sheet.info.status} · {sheet.info.source_id || sheet.info.title}
          </small>
          <strong>{changed ? 'Working copy' : sheet.info.title.split(' · ')[0]}</strong>
        </div>
        {grand && (
          <div>
            <small>
              {grand[0]} {currency}
            </small>
            <strong aria-live="polite">{grand[2]}</strong>
          </div>
        )}
      </div>
      <div className="sheet-note">
        <span>
          {invalid
            ? 'Use a positive quantity with up to 9 digits and 3 decimal places.'
            : changed
              ? 'Local edits apply to the Excel download only. Closing clears them.'
              : anchor
                ? 'Select a row or cell for your note.'
                : isOrder
                  ? 'Edit a teal quantity to compare totals. Source charges stay fixed.'
                  : sheet.info.subtitle}
        </span>
        {changed && (
          <button onClick={() => onEdit({})} disabled={saving} aria-label="Reset edits">
            <RotateCcw />
            Reset
          </button>
        )}
      </div>
      <div className="formula-bar">
        <strong>{cellName(row, column)}</strong>
        <span aria-hidden="true">ƒx</span>
        <input
          aria-label="Formula or value"
          value={formula}
          readOnly={saving || !!anchor || column !== 1 || !current?.editable}
          onChange={(e) => modify(row, e.target.value)}
        />
      </div>
      <div className="worksheet-scroll" tabIndex={0} role="region" aria-label="Worksheet cells">
        <table ref={table}>
          <thead>
            <tr>
              <th scope="col">4</th>
              {names.map((name, i) => (
                <th key={i} scope="col" data-selected={i === column}>
                  <span>{String.fromCharCode(65 + i)}</span>
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map(({ cells, editable }, i) => {
              const index = i + 5;
              const label = 'Row ' + index;
              return (
                <tr key={index} data-marked={anchor === label}>
                  <th scope="row">
                    {anchor ? (
                      <button aria-label={'Annotate ' + label} onClick={() => choose(label)}>
                        {index}
                      </button>
                    ) : (
                      index
                    )}
                  </th>
                  {cells.map((value, j) => {
                    const address = cellName(index, j),
                      target = 'Cell ' + address;
                    const selected = row === index && column === j;
                    const edit = j === 1 && editable && !anchor;
                    const focus = () => setCursor({ row: index, column: j });
                    return (
                      <td
                        key={j}
                        data-selected={selected}
                        data-marked={anchor === target}
                        data-number={isOrder && j !== 0 && j !== 2}
                        onKeyDown={(e) => navigate(e, index, j)}
                      >
                        {edit ? (
                          <input
                            data-address={address}
                            aria-label={'Quantity ' + address}
                            inputMode="decimal"
                            readOnly={saving}
                            value={value}
                            aria-invalid={edits[index] !== undefined && !validQuantity(value)}
                            onFocus={(e) => {
                              focus();
                              e.currentTarget.select();
                            }}
                            onChange={(e) => modify(index, e.target.value)}
                          />
                        ) : (
                          <button
                            data-address={address}
                            tabIndex={selected ? 0 : -1}
                            aria-label={(anchor ? 'Annotate ' : '') + target + ' · ' + value}
                            onFocus={focus}
                            onClick={() => {
                              focus();
                              if (anchor) choose(target);
                            }}
                          >
                            {value || '–'}
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
          {grand && (
            <tfoot>
              {totals.map(([title, base, total, delta], i) => (
                <tr key={title}>
                  <th scope="row">{lines.length + 5 + i}</th>
                  <td colSpan={4}>{title}</td>
                  <td>{base}</td>
                  <td />
                  <td>{total}</td>
                  <td>{delta}</td>
                </tr>
              ))}
            </tfoot>
          )}
        </table>
      </div>
      <div className="worksheet-status">
        <span>
          {lines.length} {lines.length === 1 ? 'line' : 'lines'}
        </span>
        {grand && (
          <strong>
            Change {currency} {grand[3]}
          </strong>
        )}
      </div>
    </section>
  );
}

type SiteField = {
  key: string;
  label: string;
  type: string;
  value: string;
  required: boolean;
  limit: number;
  options: string[];
};
function RecordEditor({
  item,
  workspace,
  info,
  reload,
}: {
  item: Extract<Preview, { kind: 'record' }>;
  workspace: string;
  info: Row;
  reload: (sheet: Sheet) => void;
}) {
  const fields: SiteField[] = JSON.parse(info.editor);
  const [draft, setDraft] = useState<{ base: string; changes: Row }>();
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const current = useRef(true);
  useEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);
  if (!fields.length) return null;
  const params = { workspace, record: item.id, doctype: item.doctype };
  async function save() {
    if (!draft || saving) return;
    setSaving(true);
    setNotice('');
    let saved = false;
    try {
      const result = (await window.entry.run('update_record', {
        ...params,
        base: draft.base,
        edits: JSON.stringify(draft.changes),
      })) as Result;
      if (!current.current) return;
      const row = result.rows[0];
      setNotice(row.notice);
      if (row.outcome !== 'saved') return;
      saved = true;
      setDraft(undefined);
      const fresh = (await window.entry.run('record', params)) as Result;
      if (current.current) reload(parseSheet(fresh.rows[0]));
    } catch {
      if (current.current)
        setNotice(
          saved
            ? 'Saved. Reopen the record to see the latest version.'
            : 'Couldn’t confirm the change. Check your access and reopen the record before trying again.'
        );
    } finally {
      if (current.current) setSaving(false);
    }
  }
  return (
    <section className="site-editor">
      {draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {fields.map((f) => {
            const control = {
              value: draft.changes[f.key] ?? f.value,
              required: f.required,
              disabled: saving,
              onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
                setDraft({ ...draft, changes: { ...draft.changes, [f.key]: e.target.value } }),
            };
            return (
              <label key={f.key}>
                {f.label}
                {f.required ? ' *' : ''}
                {f.type === 'Select' ? (
                  <select {...control}>
                    {!f.options.includes('') && <option value="">Choose…</option>}
                    {f.options.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input {...control} maxLength={f.limit} type={f.type === 'Date' ? 'date' : 'text'} />
                )}
              </label>
            );
          })}
          <div>
            <button className="primary" disabled={saving || !Object.keys(draft.changes).length}>
              {saving ? 'Saving…' : 'Save changes'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setDraft(undefined);
                setNotice('');
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          disabled={saving}
          onClick={() => {
            setNotice('');
            setDraft({ base: info.updated, changes: {} });
          }}
        >
          Edit details
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
