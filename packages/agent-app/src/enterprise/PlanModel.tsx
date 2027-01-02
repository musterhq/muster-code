import {FileFeedback} from '../renderer/components/FileFeedback';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Box,
  ChevronLeft,
  ChevronRight,
  Download,
  Maximize,
  Expand,
  Shrink,
  Scan,
  Plus,
  Check,
  Ruler,
  Save,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentLoadingTask, RenderTask } from 'pdfjs-dist';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { SVGRenderer } from 'three/examples/jsm/renderers/SVGRenderer.js';
import type { Result } from '../main/enterprise/session';
import './PlanModel.css';

type Scope = { workspace: string; doctype: string; record: string };
type Point = [number, number];
type Part = { points: Point[]; height: number; label: string };
type Geometry = {
  width: number;
  height: number;
  page: number;
  scale: Point[];
  metres: number;
  parts: Part[];
};
type Sheet = Geometry & { version: string; pages: number };
type Sketch = Pick<Geometry, 'scale' | 'metres' | 'parts'> & { trace: Point[] };
type View = 'Isometric' | 'Top' | 'Front';
export type SceneActions = {
  fit: (view?: View, index?: number) => void;
  download: () => void;
  highlight: (selected: number, hover: number) => void;
};
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const area = (points: Point[]) =>
  Math.abs(
    points.reduce((sum, [x, y], i) => {
      const next = points[(i + 1) % points.length];
      return sum + x * next[1] - y * next[0];
    }, 0),
  ) / 2;
const measure = (n: number) => n.toLocaleString(undefined, { maximumSignificantDigits: 9 });
const areaText = (n: number) =>
  n < 0.1 ? '<0.1' : n.toLocaleString(undefined, { maximumFractionDigits: 1 });

function validOutline(points: Point[]) {
  if (points.length < 3 || area(points) <= 0.5) return false;
  const side = ([x, y]: Point, [u, v]: Point, [a, b]: Point) => (u - x) * (b - y) - (v - y) * (a - x);
  const next = (i: number) => points[(i + 1) % points.length];
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = next(i);
    if (distance(a, b) < 0.01) return false;
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue;
      const c = points[j],
        d = next(j);
      if (
        [0, 1].some(
          (k) => Math.max(a[k], b[k]) < Math.min(c[k], d[k]) || Math.max(c[k], d[k]) < Math.min(a[k], b[k]),
        )
      )
        continue;
      if (side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0) return false;
    }
  }
  return true;
}

function restored(raw: string, width: number, height: number, page: number): Geometry {
  if (!raw) return { width, height, page, scale: [], metres: 0, parts: [] };
  const g: Geometry = JSON.parse(raw);
  const point = (p: Point) =>
    Array.isArray(p) &&
    p.length === 2 &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) &&
    p[0] >= 0 &&
    p[1] >= 0 &&
    p[0] <= width &&
    p[1] <= height;
  if (
    g.page !== page ||
    !Number.isFinite(g.width) ||
    !Number.isFinite(g.height) ||
    Math.abs(width - g.width) > 0.001 ||
    Math.abs(height - g.height) > 0.001 ||
    !Number.isFinite(g.metres) ||
    g.metres <= 0 ||
    g.metres > 100000 ||
    g.scale.length !== 2 ||
    !g.scale.every(point) ||
    distance(g.scale[0], g.scale[1]) < 1 ||
    !Array.isArray(g.parts) ||
    !g.parts.length ||
    g.parts.length > 80 ||
    g.parts.some(
      (p) =>
        !p.label.trim() ||
        p.label.length > 80 ||
        !Number.isFinite(p.height) ||
        p.height <= 0 ||
        p.height > 10000 ||
        p.points.length > 256 ||
        !p.points.every(point) ||
        !validOutline(p.points),
    )
  )
    throw new Error('Invalid model');
  return { width, height, page, scale: g.scale, metres: g.metres, parts: g.parts };
}

/** Opens a record's DXF or DWG attachment in the CAD pane; resolves false when it couldn't be shown. */
export type OpenDrawing = (scope: Scope & { attachment: string }) => Promise<boolean>;
const cadFile = (title: string) => /\.(dxf|dwg)$/i.test(title);

export function PlanModel({ openDrawing, ...scope }: Scope & { openDrawing?: OpenDrawing }) {
  return <DrawingStrip key={JSON.stringify([scope.workspace, scope.doctype, scope.record])} scope={scope} openDrawing={openDrawing} />;
}

function DrawingStrip({ scope, openDrawing }: { scope: Scope; openDrawing?: OpenDrawing }) {
  const [files, setFiles] = useState<Result>();
  const [id, setId] = useState('');
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void window.entry
      .run('attachments', { ...scope })
      .then((value) => {
        const result = value as Result;
        // DXF and DWG files are listed only where the CAD pane can open them.
        const rows = result?.rows?.filter((row) => !cadFile(row.title) || !!openDrawing);
        if (live && result?.site_id && rows?.[0]?.id) {
          setFiles({ ...result, rows });
          setId(rows[0].id);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [scope.workspace, scope.doctype, scope.record]);
  const file = files?.rows.find((r) => r.id === id);
  if (!files || !file) return null;
  return (
    <div className="pm-strip">
      <Box />
      {files.rows.length === 1 ? (
        <span title={file.title}>{file.title}</span>
      ) : (
        <select aria-label="Drawing" value={id} onChange={(e) => setId(e.target.value)}>
          {files.rows.map((f) => (
            <option key={f.id} value={f.id}>
              {f.title}
            </option>
          ))}
        </select>
      )}
      {cadFile(file.title) ? (
        <button disabled={busy} onClick={() => {
          setBusy(true);
          void openDrawing?.({ ...scope, attachment: id }).finally(() => setBusy(false));
        }}>
          Open drawing
        </button>
      ) : (
        <button aria-label="Open 3D workspace" onClick={() => setOpened(true)}>
          Trace in 3D
        </button>
      )}
      {opened &&
        createPortal(
          <Workspace
            site={files.site_id}
            scope={scope}
            attachment={id}
            title={file.title}
            close={() => setOpened(false)}
          />,
          document.body,
        )}
    </div>
  );
}

type WorkspaceProps = { site: string; scope: Scope; attachment: string; title: string; close: () => void };
function Workspace(props: WorkspaceProps) {
  const modal = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState(1);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<number>();
  function go(next: number) {
    if (dirty) {
      setPending(next);
      return;
    }
    if (next) setPage(next);
    else props.close();
  }
  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={modal}
      className="pm-dialog"
      aria-label="Plan model"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        if (pending !== undefined) setPending(undefined);
        else go(0);
      }}
    >
      <div className="pm-editor" inert={pending !== undefined}>
        <Editor {...props} key={page} page={page} go={go} onDirty={setDirty} />
      </div>
      {pending !== undefined && (
        <div className="pm-confirm" role="alertdialog" aria-label="Discard changes?">
          <div>
            <strong>Discard unsaved changes?</strong>
            <p>Your last saved model will stay on this page.</p>
            <div className="pm-row">
              <button autoFocus onClick={() => setPending(undefined)}>
                Keep editing
              </button>
              <button
                className="pm-main"
                onClick={() => {
                  setDirty(false);
                  setPending(undefined);
                  if (pending) setPage(pending);
                  else props.close();
                }}
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}

function Editor({
  scope,
  site,
  attachment,
  title,
  page,
  go,
  onDirty,
}: WorkspaceProps & { page: number; go: (page: number) => void; onDirty: (dirty: boolean) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const actions = useRef<SceneActions | null>(null);
  const [sheet, setSheet] = useState<Sheet>();
  const [sketch, setSketch] = useState<Sketch>({ scale: [], metres: 0, trace: [], parts: [] });
  const [past, setPast] = useState<Sketch[]>([]);
  const [length, setLength] = useState('');
  const [name, setName] = useState('');
  const [height, setHeight] = useState('');
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const live = useRef(false);
  const args = { ...scope, attachment, page: String(page) };
  const { parts, scale, trace, metres } = sketch;
  const ratio = metres && scale.length === 2 ? metres / distance(scale[0], scale[1]) : 0;
  const [selected, setSelected] = useState(-1);
  const [hover, setHover] = useState(-1);
  const [immersive, setImmersive] = useState(false);
  const [adding, setAdding] = useState(false);
  const active = parts[selected];
  const edits = active ? name !== active.label || +height !== active.height : !!(name || height);
  const dirty = !!(past.length || edits || length);
  const tracing = !!trace.length || adding;
  function select(i: number) {
    if (busy || edits || trace.length) return;
    setAdding(false);
    setSelected(i);
    setName(parts[i]?.label || '');
    setHeight(parts[i] ? String(parts[i].height) : '');
    setNotice('');
  }
  function clearSelection() {
    setSelected(-1);
    setHover(-1);
    setName('');
    setHeight('');
    setAdding(false);
  }
  useEffect(() => {
    actions.current?.highlight(selected, hover);
  }, [selected, hover, parts, ratio]);

  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useEffect(() => {
    let current = true,
      task: PDFDocumentLoadingTask | undefined,
      render: RenderTask | undefined;
    live.current = true;
    void Promise.all([import('pdfjs-dist'), window.entry.run('drawing', args)])
      .then(async ([pdf, value]) => {
        if (!current) return;
        const result = value as Result,
          row = result.rows[0];
        if (result.site_id !== site || row?.id !== attachment || !row.data || !row.version) throw new Error();
        pdf.GlobalWorkerOptions.workerSrc = new URL('../renderer/pdf.worker.mjs', window.location.href).href;
        task = pdf.getDocument({
          data: Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0)),
          useSystemFonts: true,
          disableAutoFetch: true,
          maxImageSize: 16777216,
        });
        const doc = await task.promise;
        if (!current) return;
        const source = await doc.getPage(page);
        if (!current) return;
        const { width, height } = source.getViewport({ scale: 1 });
        if (!(width > 0 && height > 0 && width <= 50000 && height <= 50000)) throw new Error();
        const model = restored(row.geometry, width, height, page);
        const viewport = source.getViewport({ scale: Math.min(2800 / Math.max(width, height), 5) });
        const el = canvas.current!;
        el.width = Math.ceil(viewport.width);
        el.height = Math.ceil(viewport.height);
        render = source.render({ canvas: el, viewport });
        await render.promise;
        if (!current) return;
        setSheet({ ...model, version: row.version, pages: Math.min(doc.numPages, 5000) });
        setSketch({ parts: model.parts, scale: model.scale, metres: model.metres, trace: [] });
      })
      .catch(() => {
        if (current) setError('Unable to open this drawing. Check access and reopen the record.');
      });
    return () => {
      current = false;
      live.current = false;
      render?.cancel();
      void task?.destroy();
    };
  }, []);
  useEffect(() => {
    if (!sheet) return;
    const box = frame.current!;
    const observer = new ResizeObserver(() =>
      setFit(
        Math.max(
          0.001,
          Math.min((box.clientWidth - 36) / sheet.width, (box.clientHeight - 36) / sheet.height),
        ),
      ),
    );
    observer.observe(box);
    return () => observer.disconnect();
  }, [sheet]);

  function change(next: Partial<Sketch>) {
    setPast((p) => [...p.slice(-255), sketch]);
    setSketch({ ...sketch, ...next });
    setNotice('');
  }
  function point(e: React.MouseEvent<SVGSVGElement>) {
    if (!sheet || busy) return;
    if (active) {
      if (edits) {
        setNotice('Update or cancel this part before tracing.');
        return;
      }
      clearSelection();
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const p: Point = [
      Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * sheet.width,
      Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)) * sheet.height,
    ];
    if (scale.length < 2) {
      if (scale.length === 1 && distance(scale[0], p) < 1) {
        setNotice('Choose two distinct reference points.');
        return;
      }
      change({ scale: [...scale, p] });
    } else if (ratio && trace.length < 256 && parts.length < 80) {
      if (trace.length && distance(trace[trace.length - 1], p) < 0.01) return;
      if (trace.length >= 3 && distance(trace[0], p) * fit * zoom < 5) {
        setNotice('Enter a name and height, then add this part.');
        return;
      }
      change({ trace: [...trace, p] });
    }
  }
  async function save() {
    if (!sheet || !ratio || !parts.length || busy || trace.length) return;
    const geometry = JSON.stringify({
      version: sheet.version,
      page,
      width: sheet.width,
      height: sheet.height,
      scale,
      metres,
      parts,
    });
    if (geometry.length > 200000) {
      setNotice('Model too large. Remove a part or simplify the outlines.');
      return;
    }
    setBusy(true);
    try {
      const result = (await window.entry.run('drawing', { ...args, geometry })) as Result;
      if (!live.current) return;
      if (
        result.site_id !== site ||
        result.rows[0]?.id !== attachment ||
        result.rows[0]?.version !== sheet.version
      )
        throw new Error();
      setPast([]);
      setNotice('Model saved');
    } catch {
      if (live.current) setNotice('Could not save. Check access and confirm the drawing has not changed.');
    } finally {
      if (live.current) setBusy(false);
    }
  }
  const valid = validOutline(trace);
  const width = sheet ? sheet.width * fit * zoom : 0;
  const instruction = active
    ? 'Edit the selected part or click the drawing to start a new outline.'
    : ratio && parts.length && !tracing
      ? 'Select a part or click to start another outline.'
      : scale.length < 2
        ? scale.length
          ? 'Select the other end of the known length.'
          : 'Select two points a known distance apart.'
        : !ratio
          ? 'Enter the distance between the markers.'
          : trace.length < 3
            ? 'Trace a part by clicking its corners.'
            : valid
              ? 'Add more corners or finish this part.'
              : 'Check for crossed edges or overlapping points.';
  return (
    <>
      <div className="pm-bar">
        <Box />
        <div className="pm-heading">
          <strong>{title}</strong>
          <small>Plan model</small>
        </div>
        {sheet&&<FileFeedback identity={sheet} name={title} remote={{kind:'plan',workspace:scope.workspace,reference:JSON.stringify([scope.doctype,scope.record,attachment,String(page)]),revision:sheet.version}} view={'Page '+page}/>}
        <span className="pm-notice" role="status">
          {notice}
        </span>
        <button
          aria-label="Export OBJ"
          disabled={!ratio || !parts.length || busy || edits || tracing}
          onClick={() => actions.current?.download()}
        >
          <Download />
          OBJ
        </button>
        <button
          className="pm-main"
          aria-label="Save model"
          disabled={!ratio || !parts.length || !!trace.length || busy || edits}
          onClick={save}
        >
          <Save />
          {busy ? 'Saving…' : 'Save model'}
        </button>
        <button aria-label="Close plan model" onClick={() => go(0)}>
          <X />
        </button>
      </div>
      <div className="pm-split" data-immersive={immersive} hidden={!sheet}>
        <div className="pm-left">
          <div className="pm-tools pm-row">
            <button
              aria-label="Previous drawing page"
              disabled={page <= 1 || busy}
              onClick={() => go(page - 1)}
            >
              <ChevronLeft />
            </button>
            <span>
              Page {page} of {sheet?.pages}
            </span>
            <button
              aria-label="Next drawing page"
              disabled={!sheet || page >= sheet.pages || busy}
              onClick={() => go(page + 1)}
            >
              <ChevronRight />
            </button>
            <div className="pm-grow" />
            <button aria-label="Zoom out drawing" disabled={zoom <= 1} onClick={() => setZoom(zoom / 1.5)}>
              <ZoomOut />
            </button>
            <button aria-label="Fit drawing" onClick={() => setZoom(1)}>
              {Math.round(zoom * 100)}%
            </button>
            <button aria-label="Zoom in drawing" disabled={zoom >= 5} onClick={() => setZoom(zoom * 1.5)}>
              <ZoomIn />
            </button>
          </div>
          <div className="pm-frame" ref={frame}>
            <div className="pm-paper" style={{ width, height: sheet ? sheet.height * fit * zoom : 0 }}>
              <canvas ref={canvas} />
              {sheet && (
                <svg
                  aria-label="Trace drawing"
                  viewBox={`0 0 ${sheet.width} ${sheet.height}`}
                  onClick={point}
                >
                  {parts.map((part, i) => (
                    <polygon
                      key={i}
                      className="pm-footprint"
                      data-active={selected === i}
                      data-hovered={hover === i}
                      pointerEvents={tracing || !ratio ? 'none' : 'visibleFill'}
                      onPointerEnter={() => setHover(i)}
                      onPointerLeave={() => setHover(-1)}
                      onClick={(e) => {
                        e.stopPropagation();
                        select(i);
                      }}
                      points={part.points.join(' ')}
                    >
                      <title>{part.label}</title>
                    </polygon>
                  ))}
                  <polyline
                    points={scale.join(' ')}
                    stroke={ratio ? '#67777b' : '#00796d'}
                    fill="none"
                    strokeDasharray="6 3"
                  />
                  <polygon points={trace.join(' ')} fill="#00796d" fillOpacity=".15" stroke="#00796d" />
                  {[...scale, ...trace].map(([x, y], i) => (
                    <circle
                      key={i}
                      cx={x}
                      cy={y}
                      r={4 / (fit * zoom)}
                      fill={i < 2 && ratio ? '#67777b' : '#00796d'}
                      stroke="#fff"
                    />
                  ))}
                </svg>
              )}
            </div>
          </div>
          <div className="pm-guide pm-row">
            <span>{instruction}</span>
            {trace.length > 0 && <small>{trace.length} points</small>}
            <button
              disabled={!past.length || busy}
              onClick={() => {
                clearSelection();
                setSketch(past[past.length - 1]);
                setPast(past.slice(0, -1));
                setNotice('');
              }}
            >
              <Undo2 />
              Undo
            </button>
          </div>
        </div>
        <div className="pm-right">
          <div className="pm-stage">
            {ratio && parts.length ? (
              <Scene
                parts={parts}
                ratio={ratio}
                actions={actions}
                select={select}
                hover={setHover}
                selected={selected}
                immersive={immersive}
                toggle={() => setImmersive(!immersive)}
              />
            ) : (
              <div className="pm-placeholder">
                {ratio ? <Box /> : <Ruler />}
                <strong>{ratio ? 'Trace an outline' : 'Calibrate the drawing'}</strong>
                <span>{instruction}</span>
                <div className="pm-progress">
                  {['Reference', 'Scale', 'Outline', 'Height'].map((step, i) => (
                    <span
                      key={step}
                      data-complete={[scale.length === 2, !!ratio, valid, !!height && valid][i]}
                    >
                      {step}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="pm-panel">
            <div className="pm-row pm-summary">
              <Ruler />
              <strong>{ratio ? `${measure(metres)} m reference` : `${scale.length} of 2 points`}</strong>
              {ratio > 0 && !immersive && (
                <button
                  disabled={busy || edits || tracing}
                  onClick={() => {
                    clearSelection();
                    change({ scale: [], metres: 0 });
                  }}
                >
                  Recalibrate
                </button>
              )}
              <span className="pm-grow" />
              {ratio > 0 && !!parts.length && !tracing && !immersive && (
                <button
                  disabled={busy || edits}
                  onClick={() => {
                    clearSelection();
                    setAdding(true);
                  }}
                >
                  <Plus />
                  Trace part
                </button>
              )}
            </div>
            {!ratio ? (
              <form
                className="pm-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (scale.length === 2 && +length > 0 && +length <= 100000) {
                    change({ metres: +length });
                    setLength('');
                  }
                }}
              >
                <label>
                  Reference length (m)
                  <input
                    aria-label="Reference length in metres"
                    type="number"
                    min="0"
                    max="100000"
                    step="any"
                    placeholder="Metres"
                    value={length}
                    onChange={(e) => setLength(e.target.value)}
                  />
                </label>
                <button
                  className="pm-main"
                  disabled={scale.length !== 2 || !(+length > 0 && +length <= 100000)}
                >
                  Set scale
                </button>
              </form>
            ) : tracing || active || !parts.length ? (
              <form
                className="pm-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if ((!active && !valid) || !name.trim() || !(+height > 0 && +height <= 10000) || busy)
                    return;
                  const part = { points: active?.points || trace, label: name.trim(), height: +height };
                  change({
                    parts: active ? parts.map((p, i) => (i === selected ? part : p)) : [...parts, part],
                    trace: [],
                  });
                  clearSelection();
                }}
              >
                <label>
                  Part name
                  <input
                    aria-label="Part name"
                    maxLength={80}
                    placeholder="Name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={busy}
                  />
                </label>
                <label>
                  Height (m)
                  <input
                    aria-label="Height in metres"
                    type="number"
                    min="0"
                    max="10000"
                    step="any"
                    placeholder="Metres"
                    value={height}
                    onChange={(e) => setHeight(e.target.value)}
                    disabled={busy}
                  />
                </label>
                <button
                  className="pm-main"
                  disabled={(!active && !valid) || !name.trim() || !(+height > 0 && +height <= 10000) || busy}
                >
                  {active ? 'Update part' : 'Add part'}
                </button>
                {(active || tracing) && (
                  <button
                    aria-label="Cancel part"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (trace.length) change({ trace: [] });
                      clearSelection();
                    }}
                  >
                    <X />
                  </button>
                )}
              </form>
            ) : null}
            {!!ratio && !!parts.length && (
              <div className="pm-parts">
                <div className="pm-row">
                  <strong>
                    {parts.length} {parts.length === 1 ? 'part' : 'parts'}
                  </strong>
                  <span>
                    Sum of areas ≈ {areaText(parts.reduce((s, p) => s + area(p.points) * ratio ** 2, 0))} m²
                  </span>
                </div>
                {parts.map((p, i) => (
                  <div
                    className="pm-row pm-part"
                    key={i}
                    data-active={i === selected}
                    data-hovered={hover === i}
                    onPointerEnter={() => setHover(i)}
                    onPointerLeave={() => setHover(-1)}
                  >
                    <button
                      className="pm-select"
                      aria-label={'Select ' + p.label}
                      aria-pressed={i === selected}
                      disabled={busy || edits || !!trace.length}
                      onClick={() => select(selected === i ? -1 : i)}
                    >
                      {selected === i ? <Check /> : <Box />}
                      <strong title={p.label}>{p.label}</strong>
                      <span>≈ {areaText(area(p.points) * ratio ** 2)} m²</span>
                      <span>{measure(p.height)} m high</span>
                    </button>
                    <button
                      aria-label={'Focus ' + p.label}
                      title="Focus part"
                      onClick={() => {
                        select(i);
                        actions.current?.fit(undefined, i);
                      }}
                    >
                      <Scan />
                    </button>
                    <button
                      aria-label={'Remove ' + p.label}
                      disabled={busy || edits || tracing}
                      onClick={() => {
                        clearSelection();
                        change({ parts: parts.filter((_, n) => i !== n) });
                        if (parts.length === 1) setImmersive(false);
                      }}
                    >
                      <Trash2 />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      {!sheet && (
        <div className="pm-loading" role="status">
          {error || 'Opening drawing…'}
        </div>
      )}
    </>
  );
}

// A soft ground contact pass is derived from the traced footprints. It never
// adds geometry to the exported solids or changes a measured dimension.
function groundContact(parts: Part[], ratio: number, center: THREE.Vector3, size: number) {
  const canvas = document.createElement('canvas');
  const resolution = 1024;
  canvas.width = canvas.height = resolution;
  const ctx = canvas.getContext('2d')!;
  const [x0, y0] = parts[0].points[0];
  const path = new Path2D();
  for (const part of parts) {
    const shape = new Path2D();
    part.points.forEach(([x, y], idx) => {
      const u = resolution * (0.5 + ((x - x0) * ratio - center.x) / size);
      const v = resolution * (0.5 + ((y - y0) * ratio - center.z) / size);
      if (idx === 0) shape.moveTo(u, v);
      else shape.lineTo(u, v);
    });
    shape.closePath();
    path.addPath(shape);
  }
  ctx.fillStyle = '#302c27';
  for (const [blur, opacity] of [
    [22, 0.13],
    [7, 0.21],
    [2, 0.23],
  ]) {
    ctx.globalAlpha = opacity;
    ctx.filter = 'blur(' + blur + 'px)';
    ctx.fill(path);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(center.x, -size * 0.0002, center.z);
  return mesh;
}

export function Scene({
  parts,
  ratio,
  actions,
  select,
  hover,
  selected,
  immersive,
  toggle,
}: {
  parts: Part[];
  ratio: number;
  actions: React.MutableRefObject<SceneActions | null>;
  select: (i: number) => void;
  hover: (i: number) => void;
  selected: number;
  immersive: boolean;
  toggle: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const events = useRef({ select, hover });
  events.current = { select, hover };
  const [view, setView] = useState<View | undefined>('Isometric');
  const direction = useRef(new THREE.Vector3(1, 1, 1).normalize());
  useEffect(() => {
    const node = host.current!;
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { antialias: true, alpha: true });
    const renderer = context
      ? new THREE.WebGLRenderer({ canvas, context, alpha: true, antialias: true })
      : new SVGRenderer();
    const surface = renderer.domElement;
    node.appendChild(surface);
    const controls = new OrbitControls(camera, surface);
    controls.maxPolarAngle = Math.PI / 2;
    controls.minZoom = 0.1;
    controls.maxZoom = 100;
    controls.screenSpacePanning = true;
    const solids = new THREE.Group();
    const edges: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial>[] = [];
    const meshes: THREE.Mesh<THREE.ExtrudeGeometry, THREE.MeshLambertMaterial>[] = [];
    const [x0, y0] = parts[0].points[0];
    parts.forEach((part, i) => {
      // Use PDF-down as +Z and keep true distances in metres with Y up.
      const outline = part.points.map(([x, y]) => new THREE.Vector2((x - x0) * ratio, (y0 - y) * ratio));
      const geo = new THREE.ExtrudeGeometry(new THREE.Shape(outline), {
        depth: part.height,
        bevelEnabled: false,
      });
      geo.rotateX(-Math.PI / 2);
      // Vary the diffuse contribution toward the floor, where less of the
      // surrounding light reaches the vertical surfaces.
      const position = geo.getAttribute('position');
      const albedo = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3);
      for (let n = 0; n < position.count; n++) {
        const light = 0.78 + 0.22 * THREE.MathUtils.clamp(position.getY(n) / part.height, 0, 1);
        albedo.setXYZ(n, light, light, light);
      }
      geo.setAttribute('color', albedo);
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshLambertMaterial({
          color: 0xf3f2ef,
          vertexColors: true,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        }),
      );
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = part.label.replace(/[^a-zA-Z0-9_.-]/g, '_') || 'part_' + (i + 1);
      mesh.userData.index = i;
      const line = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo, 0.1),
        new THREE.LineBasicMaterial({ color: 0x645e52, transparent: true, opacity: 0.42, depthWrite: false }),
      );
      edges.push(line);
      meshes.push(mesh);
      solids.add(mesh);
      scene.add(line);
    });
    const bounds = new THREE.Box3().setFromObject(solids);
    const center = bounds.getCenter(new THREE.Vector3());
    const radius = bounds.getSize(new THREE.Vector3()).length() * 0.55;
    const key = new THREE.DirectionalLight(0xfffaf1, 2.12);
    key.position.copy(center).addScaledVector(new THREE.Vector3(-0.8, 1.25, 0.7), radius * 2);
    key.target.position.copy(center);
    const fill = new THREE.DirectionalLight(0xe2edff, 0.4);
    fill.position.set(1, 0.4, -1);
    scene.add(solids, new THREE.HemisphereLight(0xffffff, 0xdbdfe4, 1.62), key, key.target, fill);
    let contact: ReturnType<typeof groundContact> | undefined;
    let shadow: THREE.ShadowMaterial | undefined;
    if (renderer instanceof THREE.WebGLRenderer) {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = true;
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      const span = radius * 1.7;
      Object.assign(key.shadow.camera, {
        left: -span,
        right: span,
        top: span,
        bottom: -span,
        near: radius * 0.01,
        far: radius * 8,
      });
      key.shadow.camera.updateProjectionMatrix();
      key.shadow.normalBias = 0.001 * radius;
      key.shadow.bias = -0.0002;
      key.shadow.radius = 19;
      shadow = new THREE.ShadowMaterial({ color: 0x373937, depthWrite: false });
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(radius * 8, radius * 8), shadow);
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(center.x, -radius * 0.001, center.z);
      floor.receiveShadow = true;
      contact = groundContact(parts, ratio, center, radius * 2.7);
      scene.add(floor, contact);
    }
    const render = () => {
      // Fade the cast shadow when looking straight down so that it cannot
      // be mistaken for a footprint in the measured top view.
      if (shadow) shadow.opacity = 0.17 * (1 - THREE.MathUtils.smoothstep(direction.current.y, 0.75, 0.99));
      const pose=[...camera.position.toArray(),...controls.target.toArray(),camera.zoom].map(v=>v.toFixed(4)).join(',');
      if(node.dataset.pinView!==pose)node.dataset.pinView=pose;
      renderer.render(scene, camera);
    };
    let framed: number | undefined;
    let manual = false;
    camera.near = radius * 0.001;
    camera.far = radius * 16;
    function fit(preset?: View, index?: number) {
      if (preset) {
        const vectors = { Top: [0, 1, 0.000001], Front: [0, 0, 1], Isometric: [1, 1, 1] };
        direction.current.fromArray(vectors[preset]).normalize();
      }
      framed = index;
      const target = meshes[index ?? -1];
      const box = target ? new THREE.Box3().setFromObject(target) : bounds;
      const focus = box.getCenter(new THREE.Vector3());
      controls.target.copy(focus);
      camera.position.copy(focus).addScaledVector(direction.current, 4 * radius);
      camera.lookAt(focus);
      camera.updateMatrixWorld();
      // Fit the actual projected outline, including concave profiles. Leave
      // headroom for the view controls even on a wide plan or tall extrusion.
      const extents = new THREE.Box3();
      const v = new THREE.Vector3();
      for (const mesh of target ? [target] : meshes) {
        const vertices = mesh.geometry.getAttribute('position');
        for (let i = 0; i < vertices.count; i++)
          extents.expandByPoint(v.fromBufferAttribute(vertices, i).applyMatrix4(camera.matrixWorldInverse));
      }
      const size = extents.getSize(v);
      camera.zoom = Math.min(
        100,
        (0.79 * (camera.right - camera.left)) / size.x,
        (0.68 * (camera.top - camera.bottom)) / size.y,
      );
      const offset = extents.getCenter(v);
      offset.z = 0;
      offset.applyQuaternion(camera.quaternion);
      controls.target.add(offset);
      camera.position.add(offset);
      camera.updateProjectionMatrix();
      controls.update();
      render();
      manual = false;
      if (preset) setView(preset);
    }
    function resize() {
      const w = node.clientWidth,
        h = node.clientHeight;
      if (!w || !h) return;
      const unit = radius / Math.min(w, h);
      camera.left = -w * unit;
      camera.right = w * unit;
      camera.top = h * unit;
      camera.bottom = -h * unit;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (!manual) fit(undefined, framed);
      else render();
    }
    const ray = new THREE.Raycaster();
    function pick(e: PointerEvent) {
      const r = node.getBoundingClientRect();
      ray.setFromCamera(
        new THREE.Vector2(((e.clientX - r.left) * 2) / r.width - 1, 1 - ((e.clientY - r.top) * 2) / r.height),
        camera,
      );
      return ray.intersectObjects(meshes, false)[0]?.object.userData.index ?? -1;
    }
    let down: Point | undefined;
    function start(e: PointerEvent) {
      if (e.button === 0) down = [e.clientX, e.clientY];
    }
    function end(e: PointerEvent) {
      if (down && distance(down, [e.clientX, e.clientY]) < 4) events.current.select(pick(e));
      down = undefined;
    }
    function move(e: PointerEvent) {
      const i = e.buttons ? -1 : pick(e);
      node.style.cursor = e.buttons ? 'grabbing' : i >= 0 ? 'pointer' : 'grab';
      events.current.hover(i);
    }
    function leave() {
      events.current.hover(-1);
    }
    node.addEventListener('pointerdown', start);
    node.addEventListener('pointerup', end);
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerleave', leave);
    controls.addEventListener('start', () => {
      manual = true;
    });
    controls.addEventListener('change', () => {
      if (manual) {
        const next = camera.position.clone().sub(controls.target).normalize();
        if (next.distanceTo(direction.current) > 0.0001) setView(undefined);
        direction.current.copy(next);
      }
      render();
    });
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    resize();
    actions.current = {
      fit,
      highlight(active, over) {
        meshes.forEach((mesh, i) => {
          mesh.material.color.set(i === active ? 0x97cac0 : i === over ? 0xc1dcd3 : 0xf3f2ef);
          edges[i].material.color.set(i === active || i === over ? 0x125e56 : 0x645e52);
          edges[i].material.opacity = i === active || i === over ? 0.95 : 0.42;
        });
        render();
      },
      download() {
        const model = solids.clone();
        for (const item of model.children)
          if (item instanceof THREE.Mesh) {
            item.geometry = item.geometry.clone();
            item.geometry.deleteAttribute('color');
          }
        const data = '# Units: metres. Y is up.\n' + new OBJExporter().parse(model);
        const url = URL.createObjectURL(new Blob([data], { type: 'text/plain' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'plan-model.obj';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      },
    };
    return () => {
      actions.current = null;
      node.removeEventListener('pointerdown', start);
      node.removeEventListener('pointerup', end);
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerleave', leave);
      observer.disconnect();
      controls.dispose();
      key.shadow.dispose();
      contact?.material.map?.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
          for (const material of [obj.material].flat()) material.dispose();
        }
      });
      if (renderer instanceof THREE.WebGLRenderer) {
        renderer.dispose();
        renderer.forceContextLoss();
      }
      surface.remove();
    };
  }, [parts, ratio, actions]);
  return (
    <>
      <div className="pm-scene" data-plan-scene="" ref={host} aria-label="Rotatable 3D model" />
      <div className="pm-view-tools">
        <div className="pm-presets">
          {(['Isometric', 'Top', 'Front'] as const).map((v) => (
            <button key={v} aria-pressed={view === v} onClick={() => actions.current?.fit(v)}>
              {v}
            </button>
          ))}
        </div>
        <div className="pm-presets">
          {selected >= 0 && (
            <button
              aria-label="Focus selected part"
              title="Focus selected part"
              onClick={() => actions.current?.fit(undefined, selected)}
            >
              <Scan />
            </button>
          )}
          <button aria-label="Fit 3D model" title="Fit model" onClick={() => actions.current?.fit()}>
            <Maximize />
          </button>
          <button
            aria-label={immersive ? 'Show drawing' : 'Maximize model'}
            title={immersive ? 'Show drawing' : 'Maximize model'}
            onClick={toggle}
          >
            {immersive ? <Shrink /> : <Expand />}
          </button>
        </div>
      </div>
      <small className="pm-help">
        {selected >= 0 ? parts[selected]?.label : 'Drag to orbit · Scroll to zoom'}
      </small>
    </>
  );
}
