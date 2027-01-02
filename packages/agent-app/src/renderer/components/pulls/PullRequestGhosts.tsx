/**
 * #1331 Pull requests screen: skeleton rows shaped like real rows, with an optional caption outside the pulse.
 * Ported from an MIT-licensed upstream (see THIRD_PARTY_NOTICES.md).
 */
import React from 'react';

const TITLE_WIDTHS = ['60%', '40%', '50%', '66%', '40%', '60%', '50%'];
const META_WIDTHS = ['40%', '33%', '40%', '25%', '33%', '40%', '33%'];

export function PullRequestListGhost({rows = 7, caption, ariaLabel}: {rows?: number; caption?: string; ariaLabel?: string}) {
  return <div role="status" aria-label={ariaLabel ?? caption ?? 'Loading pull requests'} className="pulls-ghost">
    {/* Outside the pulse so the explanation stays readable. */}
    {caption ? <p className="pulls-ghost-caption">{caption}</p> : null}
    <div className="pulls-ghost-rows">
      {Array.from({length: rows}, (_, index) => <div key={index} className="pulls-ghost-row">
        <span className="pulls-ghost-bar is-dot"/>
        <span className="pulls-ghost-lines">
          <span className="pulls-ghost-bar is-title" style={{width: TITLE_WIDTHS[index % TITLE_WIDTHS.length]}}/>
          <span className="pulls-ghost-bar" style={{width: META_WIDTHS[index % META_WIDTHS.length]}}/>
        </span>
        <span className="pulls-ghost-end"><span className="pulls-ghost-bar is-short"/><span className="pulls-ghost-bar is-long"/></span>
      </div>)}
    </div>
  </div>;
}

