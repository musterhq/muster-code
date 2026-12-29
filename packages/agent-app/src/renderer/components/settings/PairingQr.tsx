import React from 'react';
import {qrcodegen} from '../../vendor/qrcodegen';

/** The QR as one SVG path of 1×1 squares (dark on light, with the 4-module quiet zone). */
export function PairingQr({text}: {text: string}): React.ReactElement {
  const qr = qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.MEDIUM);
  const parts: string[] = [];
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.getModule(x, y)) parts.push(`M${x} ${y}h1v1h-1z`);
  const quiet = 4, side = qr.size + quiet * 2;
  return <svg role="img" aria-label="Pairing code" data-qr-size={qr.size} width={232} height={232} viewBox={`${-quiet} ${-quiet} ${side} ${side}`} shapeRendering="crispEdges">
    <rect x={-quiet} y={-quiet} width={side} height={side} fill="#ffffff"/>
    <path d={parts.join('')} fill="#000000"/>
  </svg>;
}
