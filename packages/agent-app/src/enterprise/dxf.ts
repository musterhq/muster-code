// A bounded model-space preview, never an engineering takeoff. Unknown geometry is counted.
export type Entity = { layer: string; path?: string; label?: string; x?: number; y?: number; size?: number };
export function readPlan(source: string) {
  if (source.length > 12_000_000 || source.includes('\0')) throw Error('Unsupported drawing');
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.length > 600000) throw Error('Drawing too large');
  let section = '',
    kind = '',
    block: [number, string][] = [],
    omitted = 0;
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  const entities: Entity[] = [],
    layers = new Set<string>();
  function flush() {
    const value = (k: number) => block.find((pair) => pair[0] === k)?.[1];
    if (kind === 'SECTION') {
      section = value(2) || '';
      return;
    }
    if (kind === 'ENDSEC') {
      section = '';
      return;
    }
    if (section !== 'ENTITIES' || !kind || value(67) === '1') return;
    if (entities.length > 20000 || layers.size > 256) throw Error('Drawing too large');
    const layer = value(8) || '0';
    const num = (k: number, fallback = NaN) => Number(value(k) ?? fallback);
    const x = num(10),
      y = -num(20),
      r = num(40);
    const xy: [number, number][] = [];
    let entity: Entity = { layer };
    if (kind === 'LINE') xy.push([x, y], [num(11), -num(21)]);
    else if (kind === 'LWPOLYLINE') {
      if (block.some(([k, v]) => k === 42 && Number(v) !== 0)) {
        omitted++;
        return;
      }
      for (const [k, v] of block) {
        if (k === 10) xy.push([Number(v), NaN]);
        if (k === 20 && xy.length) xy[xy.length - 1]![1] = -Number(v);
      }
      if (xy.length < 2) {
        omitted++;
        return;
      }
      if (num(70, 0) & 1) xy.push(xy[0]!);
    } else if (kind === 'CIRCLE' || kind === 'ARC') {
      if (!(r > 0 && r < 1e9)) {
        omitted++;
        return;
      }
      xy.push([x - r, y - r], [x + r, y + r]);
      if (kind === 'CIRCLE')
        entity.path =
          'M' +
          (x - r) +
          ' ' +
          y +
          'a' +
          r +
          ' ' +
          r +
          ' 0 1 0 ' +
          2 * r +
          ' 0a' +
          r +
          ' ' +
          r +
          ' 0 1 0 ' +
          -2 * r +
          ' 0';
      else {
        const a = num(50),
          b = num(51);
        if (!Number.isFinite(a) || !Number.isFinite(b)) {
          omitted++;
          return;
        }
        const point = (angle: number) =>
          [x + r * Math.cos((angle * Math.PI) / 180), y - r * Math.sin((angle * Math.PI) / 180)].join(' ');
        entity.path =
          'M' + point(a) + 'A' + r + ' ' + r + ' 0 ' + ((b - a + 360) % 360 > 180 ? 1 : 0) + ' 0 ' + point(b);
      }
    } else if (kind === 'TEXT' && value(1) && r > 0 && r < 1e6 && !num(50, 0)) {
      const label = value(1)!.slice(0, 180);
      entity = { layer, x, y, size: r, label };
      xy.push([x, y], [x + label.length * r * 0.6, y - r]);
    } else {
      omitted++;
      return;
    }
    if (xy.some((pair) => pair.some((v) => !Number.isFinite(v) || Math.abs(v) > 1e10))) {
      omitted++;
      return;
    }
    for (const [a, b] of xy) {
      left = Math.min(left, a);
      right = Math.max(right, a);
      top = Math.min(top, b);
      bottom = Math.max(bottom, b);
    }
    if (!entity.label && !entity.path) entity.path = 'M' + xy.map((p) => p.join(' ')).join('L');
    layers.add(layer);
    entities.push(entity);
  }
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const key = Number(lines[i]!.trim()),
      value = lines[i + 1]!.trim();
    if (key === 0) {
      flush();
      block = [];
      kind = value.toUpperCase();
    } else if (section === 'ENTITIES' || kind === 'SECTION') block.push([key, value]);
  }
  flush();
  if (!entities.length) throw Error('No supported model geometry');
  const pad = Math.max(right - left, bottom - top, 1) * 0.075;
  return {
    entities,
    layers: [...layers],
    omitted,
    box: [left - pad, top - pad, right - left + 2 * pad, bottom - top + 2 * pad] as const,
  };
}
