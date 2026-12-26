import {fireEvent, render, screen} from '@testing-library/react-native';
import {Composer} from '../src/enterprise/ChatShell';
import type {Space} from '../src/enterprise/session';

jest.mock('expo-crypto', () => ({randomUUID: () => 'id'}));

const space = {
  id: 'w1', title: 'Workspace', agent: true, files: true, chat_access: 'workspace',
  records: true, record_types: ['Field Visit Log'], documents: false,
} as unknown as Space;
const record = {id: 'FVL-0007', title: 'Synthetic visit', doctype: 'Field Visit Log'};

// Spec: MUS-SPEC-13-1123Q (docs/spec/clauses/13-muster-server.md#mus-spec-13-1123q)
test('MUS-SPEC-13-1123Q a selected record is sent as identity only and personal mode never sends it', async () => {
  const send = jest.fn(async () => true);
  const clearRecord = jest.fn();
  await render(<Composer tab="Agent" space={space} busy={false} tools={() => {}} send={send} record={record} clearRecord={clearRecord} />);
  expect(screen.getByLabelText('Remove Field Visit Log Synthetic visit')).toBeTruthy();
  expect(screen.queryByLabelText('Add files and more')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Send'));
  expect(send).toHaveBeenCalledWith('Explain the selected record.', {
    access_mode: 'workspace', record_type: 'Field Visit Log', record: 'FVL-0007',
  });
  expect(JSON.stringify(send.mock.calls)).not.toContain('Synthetic visit');
  expect(clearRecord).toHaveBeenCalled();
  await screen.unmount();

  const personal = jest.fn(async () => true);
  await render(<Composer tab="Agent" personal space={space} busy={false} tools={() => {}} send={personal} record={record} />);
  expect(screen.queryByLabelText(/Remove Field Visit Log/)).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Ask a question'), 'hello');
  await fireEvent.press(screen.getByLabelText('Send'));
  expect(personal).toHaveBeenCalledWith('hello', {});
  await screen.unmount();

  const team = jest.fn(async () => true);
  await render(<Composer tab="Team" space={space} busy={false} tools={() => {}} send={team} record={record} />);
  expect(screen.queryByLabelText(/Remove Field Visit Log/)).toBeNull();
});
