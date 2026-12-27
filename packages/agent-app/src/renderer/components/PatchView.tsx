/** A patch file an agent handed in, as one diff per file it changes. Read-only: it says what the file holds, not what a folder looks like now. */
import React, { useMemo, useState } from 'react';
import { patchFiles } from '../patchFiles';
import { InlineDiff } from './InlineDiff';
import './patch-view.css';

const FIRST = 20;
export const isPatchName = (name: string): boolean => /\.(?:patch|diff)$/i.test(name);

/** The diffs, or `plain` when the text is not a patch that can be read in full. */
export function PatchView({ text, cut, plain }: { text: string; /** The text was shortened for the preview. */ cut?: boolean; plain: React.ReactElement }): React.ReactElement {
  const patch = useMemo(() => patchFiles(text, cut), [text, cut]);
  const [all, setAll] = useState(false);
  if (!patch) return plain;
  const { files, note } = patch, shown = all ? files : files.slice(0, FIRST);
  const adds = files.reduce((sum, file) => sum + file.adds, 0), dels = files.reduce((sum, file) => sum + file.dels, 0);
  return <div className="patch-view" tabIndex={0} role="region" aria-label="Changes in this patch">
    {files.length > 1 && <p className="patch-view-sum">{files.length} files changed <Counts adds={adds} dels={dels}/></p>}
    {shown.map((file, index) => <React.Fragment key={index}>
      {file.note && <pre className="patch-view-note">{file.note}</pre>}
      <section className="patch-view-file" aria-label={file.path}>
        <h3><span className="patch-view-path">{file.path}</span>{(file.adds > 0 || file.dels > 0) && <Counts adds={file.adds} dels={file.dels}/>}{file.facts.map(fact => <small key={fact}>{fact}</small>)}</h3>
        {file.hunks ? <InlineDiff text={file.hunks} path={file.path} maxHeight={480}/> : <p>{file.binary ? 'Binary file. Its content is not shown.' : 'No text changes in this file.'}</p>}
      </section>
    </React.Fragment>)}
    {shown.length < files.length && <button type="button" className="settings-button secondary" onClick={() => setAll(true)}>Show {files.length - shown.length} more files</button>}
    {note && shown.length === files.length && <pre className="patch-view-note">{note}</pre>}
  </div>;
}

function Counts({ adds, dels }: { adds: number; dels: number }): React.ReactElement {
  return <span className="diff-stat" aria-label={`${adds} added, ${dels} removed`}><span className="diff-stat-add">+{adds}</span><span className="diff-stat-del">−{dels}</span></span>;
}
