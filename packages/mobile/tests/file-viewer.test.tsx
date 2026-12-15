import {act, fireEvent, render, screen, within} from '@testing-library/react-native';
import {FileViewer} from '../src/screens/FileViewer';
import type {MobileFilePage} from '../src/shared';
import {fakeConnection} from './fake-connection';

const page = (query?: string): MobileFilePage => ({path: 'src/session/store.ts', change: 'modified', palette: [['#C586C0', '#AF00DB']],
  lines: [[['import', 0], [" { Redis } from 'ioredis';"]], [['  return this.redis.xadd(key);']], [['  await this.redis.xadd(other);']]],
  from: 0, total: 3, next: null, ...(query ? {matches: [1, 2]} : {})});
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

// Spec: MUS-SPEC-23-26E (docs/spec/clauses/23-mobile.md#mus-spec-23-26e)
test('the file viewer numbers lines, finds with a count, wraps, sizes text and opens the diff or the chat', async () => {
  const connection = fakeConnection({'files.read': (params: {query?: string}) => page(params.query)});
  const diffs: string[] = [], asks: string[] = [];
  const view = await render(<FileViewer connection={connection} chatId="c1" path="src/session/store.ts" onShowDiff={path => diffs.push(path)} onAsk={path => asks.push(path)} />);
  await act(async () => { fireEvent(screen.getByTestId('file-list'), 'layout', {nativeEvent: {layout: {x: 0, y: 0, width: 390, height: 800}}}); });
  await settle();
  expect(within(screen.getByTestId('file-line-0')).getByText('1')).toBeTruthy();
  expect(within(screen.getByTestId('file-line-2')).getByText('3')).toBeTruthy();
  expect(screen.getByText('import')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Find in file'), 'xadd');
  await fireEvent(screen.getByLabelText('Find in file'), 'submitEditing');
  await settle();
  expect(connection.calls.filter(call => call.method === 'files.read').map(call => call.params)).toContainEqual({chatId: 'c1', path: 'src/session/store.ts', query: 'xadd'});
  expect(screen.getByText('1 of 2')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', {name: 'Next match'}));
  expect(screen.getByText('2 of 2')).toBeTruthy();
  const code = () => screen.getByTestId('file-code-1');
  const sizeOf = () => [code().props.style].flat(5).reduce((size: number | undefined, style: {fontSize?: number} | undefined) => style?.fontSize ?? size, undefined);
  const before = sizeOf();
  await fireEvent.press(screen.getByRole('button', {name: 'Larger text'}));
  expect(sizeOf()).toBe((before ?? 13) + 1);
  expect(screen.getByRole('button', {name: 'Wrap lines'}).props.accessibilityState).toMatchObject({selected: true});
  await fireEvent.press(screen.getByRole('button', {name: 'Wrap lines'}));
  expect(screen.getByRole('button', {name: 'Wrap lines'}).props.accessibilityState).toMatchObject({selected: false});
  await fireEvent.press(screen.getByRole('button', {name: 'Show diff'}));
  await fireEvent.press(screen.getByRole('button', {name: 'Ask about this'}));
  expect(diffs).toEqual(['src/session/store.ts']);
  expect(asks).toEqual(['src/session/store.ts']);
  await view.unmount();

  const binary = fakeConnection({'files.read': {path: 'logo.png', binary: true, palette: [], lines: [], from: 0, total: 0, next: null}});
  await render(<FileViewer connection={binary} chatId="c1" path="logo.png" />);
  expect(await screen.findByText('This file can’t be shown here. Open it on Studio Mac.')).toBeTruthy();
  expect(screen.queryByTestId('file-line-0')).toBeNull();
});

// Spec: MUS-SPEC-23-966A (docs/spec/clauses/23-mobile.md#mus-spec-23-966a)
test('navigating during a read and reconnecting never displays a previous file', async () => {
  let finish!: (value: MobileFilePage) => void;
  const delayed = new Promise<MobileFilePage>(resolve => { finish = resolve; });
  const connection = fakeConnection({'files.read': ({path}: {path: string}) => path === 'old.ts' ? delayed : {...page(), binary: true}});
  const view = await render(<FileViewer connection={connection} chatId="c1" path="old.ts" />);
  await view.rerender(<FileViewer connection={connection} chatId="c1" path="new.png" />);
  await act(async () => finish(page()));
  expect(screen.getByText(/can’t be shown here/)).toBeTruthy();
  const replacement = fakeConnection({'files.read': {...page(), tooLarge: true}});
  await view.rerender(<FileViewer connection={replacement} chatId="c1" path="new.png" />);
  expect(await screen.findByText(/too large/)).toBeTruthy();
  expect(screen.queryByText(/can’t be shown here/)).toBeNull();
});

// Spec: MUS-SPEC-23-966B (docs/spec/clauses/23-mobile.md#mus-spec-23-966b)
test('Find keeps only the latest results and indicates capped counts', async () => {
  let finish!: (value: MobileFilePage) => void;
  const delayed = new Promise<MobileFilePage>(resolve => { finish = resolve; });
  const connection = fakeConnection({'files.read': ({query}: {query?: string}) =>
    query === 'slow' ? delayed : {...page(query), matchesTruncated: !!query}});
  await render(<FileViewer connection={connection} chatId="c1" path="store.ts" />);
  const field = screen.getByLabelText('Find in file');
  for (const term of ['slow', 'xadd']) {
    await fireEvent.changeText(field, term);
    await fireEvent(field, 'submitEditing');
  }
  await act(async () => finish({...page(), matches: []}));
  expect(screen.getByText('1 of 2+')).toBeTruthy();
  await fireEvent.changeText(field, '');
  expect(screen.queryByText('1 of 2+')).toBeNull();
  expect(screen.getByRole('button', {name: 'Next match'})).toBeDisabled();
});

// Spec: MUS-SPEC-23-966C (docs/spec/clauses/23-mobile.md#mus-spec-23-966c)
test('a phone can retry an interrupted read without leaving the file', async () => {
  let attempts = 0;
  const connection = fakeConnection({'files.read': () => {
    if (!attempts++) throw new Error('Connection interrupted');
    return page();
  }});
  await render(<FileViewer connection={connection} chatId="c1" path="store.ts" onShowDiff={() => undefined} />);
  expect(await screen.findByText(/Connection interrupted/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', {name: 'Retry'}));
  expect(await screen.findByRole('button', {name: 'Show diff'})).toBeTruthy();
  expect(screen.queryByText(/Connection interrupted/)).toBeNull();
  expect(attempts).toBe(2);
});
