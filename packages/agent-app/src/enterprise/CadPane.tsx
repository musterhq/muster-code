import React, { useState, useRef } from 'react';
import { Minus, Plus, Scan, X, Layers } from 'lucide-react';
import type { readPlan } from './dxf';
export type LocalDrawing = { name: string; plan: ReturnType<typeof readPlan> };
const palette = ['#e6ecef', '#79d7cc', '#dda166', '#8ab9fa', '#e092bc', '#c3c194'];
export function CadPane({ drawing, close }: { drawing: LocalDrawing; close: () => void }) {
  const { plan, name } = drawing,
    [hidden, setHidden] = useState<string[]>([]),
    [scale, zoom] = useState(1);
  const [offset, pan] = useState([0, 0]);
  const start = useRef<number[] | undefined>(undefined);
  const [x, y, w, h] = plan.box;
  const visible = plan.entities.filter((e) => !hidden.includes(e.layer));
  return (
    <section className="document-pane cad-pane" aria-label="Drawing preview">
      <div className="cad-head">
        <div>
          <small>Local drawing · Read only</small>
          <strong>{name}</strong>
        </div>
        <button aria-label="Zoom out" onClick={() => zoom(Math.max(0.5, scale / 1.35))}>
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
        <button aria-label="Close drawing" onClick={close}>
          <X />
        </button>
      </div>
      <svg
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
      </svg>
      <div className="cad-footer">
        <div>
          <Layers />
          Layers · {visible.length} of {plan.entities.length} objects
        </div>
        {plan.layers.map((layer, i) => (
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
          2D preview only · {plan.omitted} unsupported objects omitted. Verify dimensions and references in the
          original drawing.
        </p>
      </div>
    </section>
  );
}
