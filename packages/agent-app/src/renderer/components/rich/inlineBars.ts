import type {ChartHandle, ChartMount} from './chartRender';
import {standaloneSvg, svgToPngBlob} from './exports';

export interface BarValue {label:string; value:number}

/** A small, single-series comparison lives in the reply itself. Text is always a text node.
 * More complicated scales, transformations, groups and negative values stay with Vega. */
export function mountInlineBars({container, theme, width}:ChartMount, bars:BarValue[]):ChartHandle {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('data-bars','');
  svg.setAttribute('font-family',theme.font);
  svg.setAttribute('font-size','14');
  const maximum=Math.max(...bars.map(row=>row.value));
  const height=bars.length*46;
  svg.setAttribute('height',String(height));
  const values=bars.map(({label,value},index)=>{
    const y=index*46+23;
    const category=document.createElementNS(svg.namespaceURI!,'text') as SVGTextElement;
    category.textContent=label;
    category.setAttribute('y',String(y));
    category.setAttribute('dominant-baseline','central');
    category.setAttribute('fill',theme.text);
    const bar=document.createElementNS(svg.namespaceURI!,'rect');
    bar.setAttribute('fill',theme.palette[7] ?? theme.accent);
    bar.setAttribute('height','26');
    bar.setAttribute('y',String(y-13));
    bar.setAttribute('rx','4');
    const amount=category.cloneNode(false) as SVGTextElement;
    amount.textContent=String(value);
    amount.setAttribute('font-weight','600');
    svg.append(category,bar,amount);
    return {category,bar,amount,ratio:maximum?value/maximum:0};
  });
  container.replaceChildren(svg);
  const left=Math.ceil(Math.max(...values.map(row=>row.category.getComputedTextLength())))+18;
  const right=Math.ceil(Math.max(...values.map(row=>row.amount.getComputedTextLength())))+16;
  let currentWidth=width;
  function draw(next:number) {
    currentWidth=Math.round(next);
    svg.setAttribute('width',String(currentWidth));
    svg.setAttribute('viewBox',`0 0 ${currentWidth} ${height}`);
    const span=Math.max(0,currentWidth-left-right);
    for(const row of values) {
      const length=span*row.ratio;
      row.bar.setAttribute('x',String(left));
      row.bar.setAttribute('width',String(length));
      row.amount.setAttribute('x',String(left+length+10));
    }
  }
  draw(width);
  return {
    async resize(next){draw(next);},
    async toSvg(){return standaloneSvg(svg.outerHTML,theme.bg);},
    toPng(scale,background){return svgToPngBlob(svg.outerHTML,currentWidth,height,background,scale);},
    dispose(){svg.remove();},
  };
}
