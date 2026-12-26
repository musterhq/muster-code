import React, { useEffect, useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import type { Result, Space } from '../main/enterprise/session';
import type { Preview } from './Documents';

export function Records({
  space,
  open,
  close,
}: {
  space: Space;
  open: (item: Preview) => void;
  close: () => void;
}) {
  const [filter, setFilter] = useState({ doctype: space.record_types[0], query: '' });
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Result['rows']>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let current = true;
    setError(false);
    void window.entry
      .run('records', { workspace: space.id, ...filter })
      .then((result) => {
        if (current) setRows((result as Result).rows);
      })
      .catch(() => {
        if (current) {
          setError(true);
          setRows(undefined);
          close();
        }
      });
    return () => {
      current = false;
    };
  }, [space, filter]);
  function search(doctype: string, query: string) {
    close();
    setRows(undefined);
    setFilter({ doctype, query: query.trim() });
  }
  return (
    <section className="records">
      <form
        role="search"
        aria-label="Records"
        onSubmit={(e) => {
          e.preventDefault();
          search(filter.doctype, text);
        }}
      >
        <select
          aria-label="Record type"
          value={filter.doctype}
          onChange={(e) => {
            setText('');
            search(e.target.value, '');
          }}
        >
          {space.record_types.map((type) => (
            <option key={type}>{type}</option>
          ))}
        </select>
        <input
          type="search"
          placeholder="Search records"
          aria-label="Search records"
          maxLength={200}
          autoComplete="off"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="primary" aria-label="Find records">
          <Search />
        </button>
      </form>
      {error ? (
        <p role="alert">Couldn’t load these records. Check your access and try again.</p>
      ) : !rows ? (
        <p role="status">Loading records…</p>
      ) : !rows.length ? (
        <p role="status">No matching records.</p>
      ) : (
        rows.map((row) => (
          <button
            className="order"
            key={row.name}
            onClick={() =>
              open({ kind: 'record', id: row.name, doctype: filter.doctype, title: row.title || row.name })
            }
          >
            <span>
              {row.title || row.name}
              <small>
                {[row.title !== row.name && row.name, row.updated?.slice(0, 10)].filter(Boolean).join(' · ')}
              </small>
            </span>
            <strong>{row.status}</strong>
            <ChevronRight />
          </button>
        ))
      )}
    </section>
  );
}
