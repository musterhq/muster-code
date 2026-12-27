import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight, ClipboardList, X } from 'lucide-react';
import { prepareDocument, type Preview } from './Documents';
import type { Result } from '../main/enterprise/session';

type Row = Result['rows'][number];

function orderTotal({ currency, grand_total }: Row) {
  if (!grand_total?.trim()) return '';
  if (/^[A-Z]{3}$/i.test(currency) && Number.isFinite(Number(grand_total))) {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'code' }).format(
      Number(grand_total)
    );
  }
  return [currency, grand_total].filter(Boolean).join(' ');
}

type Open = (item: Preview) => void;
export function Orders({ workspace, rows, open }: { workspace: string; rows: Row[]; open?: Open }) {
  const [selected, setSelected] = useState<string>();
  const order = rows.find((row) => row.name === selected);
  return (
    <div className="orders">
      <div className="order-list">
        {rows.map((row) => (
          <button
            className="order"
            key={row.name}
            aria-pressed={row === order}
            onClick={() => setSelected(row === order ? undefined : row.name)}
          >
            <ClipboardList />
            <span>
              {row.name}
              <small>{row.transaction_date}</small>
            </span>
            <strong>{row.status}</strong>
            <ChevronRight />
          </button>
        ))}
      </div>
      {order && (
        <OrderDetails
          key={order.name}
          workspace={workspace}
          order={order}
          open={open}
          close={() => setSelected(undefined)}
        />
      )}
    </div>
  );
}

function OrderDetails({
  workspace,
  order,
  close,
  open,
}: {
  workspace: string;
  order: Row;
  close: () => void;
  open?: Open;
}) {
  const pane = useRef<HTMLElement>(null);
  useEffect(() => {
    pane.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const [detail, setDetail] = useState<Row>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let current = true;
    setError(false);
    setDetail(undefined);
    void window.entry
      .run('order', { workspace, order: order.name })
      .then((value) => {
        const row = (value as Result).rows[0];
        if (!current) return;
        if (row?.name === order.name) setDetail(row);
        else setError(true);
      })
      .catch(() => {
        if (current) setError(true);
      });
    return () => {
      current = false;
    };
  }, [workspace, order]);
  return (
    <section ref={pane} className="order-detail" aria-label="Order details" aria-live="polite">
      <div>
        <h2>{order.name}</h2>
        <button aria-label="Close order" onClick={close}>
          <X />
        </button>
      </div>
      {error ? (
        <p role="alert">We couldn’t open this order. Refresh to check your access.</p>
      ) : !detail ? (
        <p>Loading…</p>
      ) : (
        <dl>
          {[
            ['Supplier', detail.supplier],
            ['Status', detail.status],
            ['Order date', detail.transaction_date],
            ['Project', detail.project],
            ['Total', orderTotal(detail)],
          ].map(
            ([label, value]) =>
              value && (
                <React.Fragment key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </React.Fragment>
              )
          )}
        </dl>
      )}
      {open && detail && <Prepare order={order.name} workspace={workspace} open={open} />}
    </section>
  );
}

function Prepare({ order, workspace, open }: { order: string; workspace: string; open: Open }) {
  const [pending, setPending] = useState('');
  const [failed, setFailed] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function prepare(kind: string) {
    setPending(kind);
    setFailed(false);
    try {
      const result = await prepareDocument(workspace, order, kind);
      if (active.current) open(result);
    } catch {
      if (active.current) setFailed(true);
    } finally {
      if (active.current) setPending('');
    }
  }
  return (
    <section className="prepare">
      <small>Prepare a document</small>
      {Object.entries({ order: 'Purchase order', handover: 'Handover', site: 'Site report' }).map(
        ([kind, label]) => (
          <button
            key={kind}
            aria-label={'Prepare ' + label}
            disabled={!!pending}
            onClick={() => void prepare(kind)}
          >
            {pending === kind ? 'Preparing…' : label}
            <ChevronRight />
          </button>
        )
      )}
      {failed && <small role="alert">Couldn’t prepare this document. Refresh and try again.</small>}
    </section>
  );
}
