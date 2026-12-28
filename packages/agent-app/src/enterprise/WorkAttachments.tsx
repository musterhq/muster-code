import React, {useState} from 'react';
import {X} from 'lucide-react';
import {fileVisual} from '../renderer/components/fileVisual';
import {formatBytes} from '../renderer/components/composerMenus';
import '../renderer/components/attachment-strip.css';
import './WorkAttachments.css';

type WorkFile = {name: string; data: string};
type Props = {
  files: WorkFile[];
  disabled: boolean;
  onOpen: (file: WorkFile) => void;
  onRemove: (file: WorkFile) => void;
};

// Work files remain base64 in the composer until send. Never stage them in a personal chat.
export function WorkAttachments({files, disabled, onOpen, onRemove}: Props) {
  if (!files.length) return null;
  return (
    <section className="work-attachments">
      <ul className="attachment-strip" aria-label="Attachments">
        {files.map(file => {
          const {name, data} = file;
          const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
          const size = formatBytes(Math.floor(data.length * 3 / 4) - padding);
          return (
            <li key={name} className="attachment-chip is-file is-ready" title={name + ' · ' + size}>
              <button type="button" className="attachment-open" aria-label={'Preview ' + name}
                disabled={disabled} onClick={() => onOpen(file)}>
                <span className="attachment-file">
                  <FileIcon file={file}/>
                  <span className="attachment-meta"><strong>{name}</strong><small>{size}</small></span>
                </span>
              </button>
              <button type="button" className="attachment-remove" aria-label={'Remove ' + name}
                disabled={disabled} onClick={() => onRemove(file)}>
                <X aria-hidden/>
              </button>
            </li>
          );
        })}
      </ul>
      <p>Only a text excerpt goes to the assigned model. Check the original before acting.</p>
    </section>
  );
}

function FileIcon({file}: {file: WorkFile}) {
  const [failed, setFailed] = useState<WorkFile>();
  const ext = /\.(png|jpe?g|webp)$/i.exec(file.name)?.[1]?.toLowerCase();
  if (ext && failed !== file) {
    return <img className="attachment-thumb" alt="" draggable={false}
      src={'data:image/' + (ext === 'jpg' ? 'jpeg' : ext) + ';base64,' + file.data}
      onError={() => setFailed(file)}/>;
  }
  const {Icon, hue} = fileVisual(file.name);
  return <Icon aria-hidden className={'attachment-icon' + (hue === null ? '' : ' is-hued')}
    style={hue === null ? undefined : {'--h':hue} as React.CSSProperties}/>;
}
