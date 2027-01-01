import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cellAnchor, cellLabel, findCell, findQuote, quoteAnchor, readPins, remotePins} from '../src/renderer/components/fileAnchor.ts';

// The scenarios come from the f09 drift simulation: a comment saved as a 0..1 page box stayed at the same place
// after the agent changed the file, so it landed on the wrong clause or row. A comment now keeps the text it was
// made on (or the cell's row and column headings) and is placed by finding that again.

const contractBefore = [
  '1. Parties. Acme Ltd ("Supplier") and Birch Co ("Buyer").',
  '2. Term. Twelve months from the start date.',
  '3. Delivery. Deliveries arrive on Mondays.',
  '4. Payment. Buyer pays each invoice within 30 days.',
  '5. Notices. In writing to the addresses above.',
];
// The agent inserts a Penalties clause before Payment, renumbers, and changes 30 to 45 days.
const contractAfter = [
  '1. Parties. Acme Ltd ("Supplier") and Birch Co ("Buyer").',
  '2. Term. Twelve months from the start date.',
  '3. Delivery. Deliveries arrive on Mondays.',
  '4. Penalties. Penalties apply after two late deliveries.',
  '5. Payment. Buyer pays each invoice within 45 days.',
  '6. Notices. In writing to the addresses above.',
];
// One page of a converted document as pdf.js gives it: one string per line, each line ending a text item.
const page = (lines: string[]) => lines.join('\n') + '\n';

// Spec: MUS-SPEC-07-1231A (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1231a)
test('a contract comment stays on the Payment clause after the agent inserts a Penalties clause above it', () => {
  const before = page(contractBefore);
  const start = before.indexOf('4. Payment');
  const end = before.indexOf('\n', start);
  const anchor = quoteAnchor(before, start, end, 1);
  assert.equal(anchor.exact, '4. Payment. Buyer pays each invoice within 30 days.');
  assert.ok(anchor.prefix.endsWith('Mondays.\n'), 'keeps the text just before the selection');
  assert.ok(anchor.suffix.startsWith('\n5. Notices'), 'keeps the text just after the selection');

  // Unchanged file: the exact text is found where it was.
  const same = findQuote([before], anchor);
  assert.ok(same);
  assert.equal(before.slice(same.start, same.end), anchor.exact);

  // Edited file: the clause moved down a line and its wording changed slightly; the comment follows it.
  const after = page(contractAfter);
  const moved = findQuote([after], anchor);
  assert.ok(moved, 'the clause is found again');
  const found = after.slice(moved.start, moved.end);
  assert.match(found, /Payment/);
  assert.doesNotMatch(found, /Penalties/);
  assert.equal(moved.page, 1);
  assert.equal(moved.exact, false, 'a changed passage is reported as an approximate match');

  // The clause is removed: the comment is detached rather than placed on whatever is now there.
  const removed = page(contractAfter.filter(line => !line.includes('Payment')));
  assert.equal(findQuote([removed], anchor), null);
});

// Spec: MUS-SPEC-07-1231D (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1231d)
test('a repeated passage is told apart by the text around it, and a short one is never matched approximately', () => {
  const text = 'Fees. Net 30 days. Rent. Net 30 days. Travel. Net 30 days.';
  const at = text.indexOf('Net 30 days', text.indexOf('Rent'));
  const anchor = quoteAnchor(text, at, at + 'Net 30 days'.length, 1);
  const edited = 'Intro. Fees. Net 30 days. Rent. Net 30 days. Travel. Net 30 days.';
  const found = findQuote([edited], anchor);
  assert.ok(found);
  assert.equal(found.start, edited.indexOf('Net 30 days', edited.indexOf('Rent')));

  const short = quoteAnchor('Total 42', 6, 8, 1);
  assert.equal(findQuote(['Total 43'], short), null);
  // Whitespace that differs between a selection and the text layer does not matter.
  const spaced = findQuote([page(contractBefore)], {...quoteAnchor(page(contractBefore), 0, 10, 1), exact: '1.  Parties.'});
  assert.ok(spaced);
  // A quote on page 2 is found on page 3 after a page break moves it.
  const multi = findQuote(['Cover', 'Intro', page(contractBefore)], quoteAnchor(page(contractBefore), 0, 11, 2));
  assert.equal(multi?.page, 3);
});

const header = ['Item', 'Owner', 'Amount'];
const items = ['Rent', 'Payroll', 'Software', 'Travel', 'Marketing', 'Hardware', 'Training', 'Insurance', 'Total'];
const budget = [header, ...items.map((item, i) => [item, 'Ops', String((i + 1) * 100)])];

// Spec: MUS-SPEC-07-1231B (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1231b)
test('all 9 spreadsheet comments stay on their rows after the agent inserts 3 rows, and the label names the new cell', () => {
  const anchors = items.map((_, i) => cellAnchor(budget, i + 1, 2, 'Budget'));
  assert.deepEqual(anchors[5], {kind: 'cell', sheet: 'Budget', cell: 'C7', row: 'Hardware', rowKey: 0, column: 'Amount', value: '600'});

  const inserted = [['New line 1', 'Ops', '1'], ['New line 2', 'Ops', '2'], ['New line 3', 'Ops', '3']];
  // The agent inserts three rows after Software and changes the amounts of the moved rows.
  const edited = [...budget.slice(0, 4), ...inserted, ...budget.slice(4).map(row => [row[0], row[1], String(Number(row[2]) + 5)])];
  let onRow = 0;
  for (const [i, anchor] of anchors.entries()) {
    const found = findCell(edited, anchor);
    assert.ok(found, items[i] + ' is found');
    if (edited[found.r][0] === items[i] && found.c === 2) onRow++;
  }
  assert.equal(onRow, 9);

  const hardware = findCell(edited, anchors[5])!;
  assert.equal(hardware.cell, 'C10');
  assert.equal(cellLabel(anchors[5], hardware), 'Budget!C10 (was C7)');
  assert.equal(cellLabel(anchors[0], findCell(edited, anchors[0])!), 'Budget!C2');

  // A new column before Amount: the comment follows the Amount heading.
  const widened = edited.map((row, r) => [row[0], row[1], r ? 'x' : 'Notes', row[2]]);
  assert.equal(findCell(widened, anchors[5])?.cell, 'D10');
  // The row is deleted: no cell is guessed.
  assert.equal(findCell(edited.filter(row => row[0] !== 'Hardware'), anchors[5]), null);
  // A range keeps its size when it moves.
  const range = cellAnchor(budget, 6, 1, 'Budget', {r: 7, c: 2});
  assert.equal(range.end, 'C8');
  assert.equal(cellLabel(range, findCell(edited, range)!), 'Budget!B10:C11 (was B7:C8)');
});

// Spec: MUS-SPEC-07-1231C (docs/spec/clauses/07-files-editor-and-search.md#mus-spec-07-1231c)
test('comments saved before anchors still load, and a work account still receives no file text', () => {
  const legacy = [{surface: 'Page 1', which: 3, label: 'Page 1', rect: {left: .1, top: .2, width: .5, height: .03}, body: 'Keep 30 days?', id: 1}];
  const [old] = readPins(legacy);
  assert.equal(old.anchor, undefined);
  assert.equal(old.quote, '');
  assert.equal(old.body, 'Keep 30 days?');

  const anchored = {...legacy[0], id: 2, quote: '', revision: 'r1', anchor: quoteAnchor(page(contractBefore), 0, 11, 1)};
  const [kept] = readPins([anchored]);
  assert.deepEqual(kept.anchor, anchored.anchor);
  // A malformed anchor is dropped; the comment itself is kept.
  const [bad] = readPins([{...anchored, anchor: {kind: 'text', exact: 7}}]);
  assert.equal(bad.anchor, undefined);
  assert.equal(bad.body, 'Keep 30 days?');

  const sent = JSON.stringify(remotePins([{...anchored, quote: '1. Parties'}, {...old, anchor: cellAnchor(budget, 6, 2, 'Budget')}]));
  for (const secret of ['Parties', 'Hardware', '600', '"anchor"', '"quote"', '"revision"']) assert.ok(!sent.includes(secret), secret + ' is not sent');
  assert.deepEqual(Object.keys(JSON.parse(sent)[0]).sort(), ['body', 'id', 'label', 'rect', 'surface', 'which']);
});
