import {FileFeedback} from '../renderer/components/FileFeedback';
import {Scene,type SceneActions} from './PlanModel';
import type {warehouse} from './warehouse-sample';
import {Box,Download,Maximize2,Minimize2} from 'lucide-react';
import React, { useState, useRef } from 'react';
import { Minus, Plus, Scan, X, Layers } from 'lucide-react';
import type { readPlan } from './dxf';
/** `record` names the ERP record a drawing is attached to; without it the drawing came from this device. */
export type LocalDrawing = { source?:string;parts?:ReturnType<typeof warehouse>['parts'];name: string; plan: ReturnType<typeof readPlan>; record?: string };
const palette = ['#e6ecef', '#79d7cc', '#dda166', '#8ab9fa', '#e092bc', '#c3c194'];
export function CadPane({ workspace,drawing, close,expanded,toggle }: {expanded?:boolean;toggle?:()=>void;workspace?:string;drawing: LocalDrawing; close: () => void }) {
  const [model,setModel]=useState(false),[selected,choose]=useState(-1),[hover,onHover]=useState(-1);
  const actions=useRef<SceneActions|null>(null);
  const { plan, name } = drawing,
    [hidden, setHidden] = useState<string[]>([]),
    [scale, zoom] = useState(1);
  const [offset, pan] = useState([0, 0]);
  const start = useRef<number[] | undefined>(undefined);
  const [x, y, w, h] = plan.box;
  const parts=React.useMemo(()=>drawing.parts?.filter(part=>!hidden.includes(part.layer))||[],[drawing,hidden]);
  React.useEffect(()=>{choose(-1);onHover(-1)},[parts]);
  const visible = plan.entities.filter((e) => !hidden.includes(e.layer));
  return (
    <section className="document-pane cad-pane" aria-label="Drawing preview">
      <div className="cad-head">
        <div>
          <small>{drawing.parts?'Sample · 24 × 16 m':drawing.record?<><bdi>{drawing.record}</bdi> · Read only</>:'Local drawing · Read only'}</small>
          <strong>{name}</strong>
        </div>
        {drawing.parts&&<button type="button" aria-pressed={model} title={model?'Show CAD plan':'Show 3D model'} onClick={()=>setModel(!model)}><Box/>{model?'2D':'3D'}</button>}
        {model&&<button aria-label="Export OBJ" title="Export OBJ" disabled={!parts.length} onClick={()=>actions.current?.download()}><Download/></button>}
        <FileFeedback view={model?'3D':'Plan'} identity={drawing} name={drawing.name} remote={workspace?{workspace,kind:'cad',reference:drawing.source||JSON.stringify(drawing.plan)}:undefined}/>
        {!model&&<><button aria-label="Zoom out" onClick={() => zoom(Math.max(0.5, scale / 1.35))}>
          <Minus />
        </button>
        <button
          aria-label="Fit drawing"
          onClick={() => {
            zoom(1);
            pan([0, 0]);
          }}
        >
          <Scan />
        </button>
        <button aria-label="Zoom in" onClick={() => zoom(Math.min(20, scale * 1.35))}>
          <Plus />
        </button>
        </>}
        {!model&&toggle&&<button aria-label={expanded?'Restore split view':'Open full width'} onClick={toggle}>{expanded?<Minimize2/>:<Maximize2/>}</button>}
        <button aria-label="Close drawing" onClick={close}>
          <X />
        </button>
      </div>
      {model?<div className="pm-stage">{parts.length?<Scene parts={parts} ratio={1} actions={actions} select={choose} hover={onHover} selected={selected} immersive={!!expanded} toggle={()=>toggle?.()}/>:<p>Show a model layer below.</p>}</div>:<svg
        className="cad-sheet"
        aria-label="Model space"
        viewBox={[
          x + w / 2 - w / scale / 2 - offset[0]!,
          y + h / 2 - h / scale / 2 - offset[1]!,
          w / scale,
          h / scale,
        ].join(' ')}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = [e.clientX, e.clientY, ...offset];
        }}
        onPointerMove={(e) => {
          const s = start.current;
          if (!s) return;
          const t = e.currentTarget.getScreenCTM();
          if (t) pan([s[2]! + (e.clientX - s[0]!) / t.a, s[3]! + (e.clientY - s[1]!) / t.d]);
        }}
        onLostPointerCapture={() => {
          start.current = undefined;
        }}
      >
        {visible.map((e, i) => {
          const color = palette[plan.layers.indexOf(e.layer) % palette.length];
          return e.path ? (
            <path
              key={i}
              d={e.path}
              stroke={color}
              strokeWidth="1.5"
              fill="none"
              vectorEffect="non-scaling-stroke"
            />
          ) : (
            <text key={i} x={e.x} y={e.y} fontSize={e.size} fill={color}>
              {e.label}
            </text>
          );
        })}
      </svg>}
      <div className="cad-footer">
        <div>
          <Layers />
          Layers · {model?parts.length:visible.length} of {model?drawing.parts?.length:plan.entities.length} objects
          {model&&parts[hover>=0?hover:selected]&&<span> · {parts[hover>=0?hover:selected].label} · {parts[hover>=0?hover:selected].height} m</span>}
        </div>
        {plan.layers.map((layer, i) => model&&!drawing.parts?.some(p=>p.layer===layer)?null:(
          <button
            key={layer}
            aria-pressed={!hidden.includes(layer)}
            onClick={() =>
              setHidden(hidden.includes(layer) ? hidden.filter((v) => v !== layer) : [...hidden, layer])
            }
          >
            <svg width="10" height="10">
              <circle fill={palette[i % palette.length]} cx="5" cy="5" r="4" />
            </svg>
            {layer}
          </button>
        ))}
        <p>
          {model?'Sample model · Pins belong to the current view.':drawing.parts?'Sample plan · Switch to 3D to inspect each rack.':<>2D preview only · {plan.omitted} unsupported objects omitted. Verify dimensions and references in the original drawing.</>}
        </p>
      </div>
    </section>
  );
}
