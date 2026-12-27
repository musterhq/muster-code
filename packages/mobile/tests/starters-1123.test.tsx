import {fireEvent, render, screen} from '@testing-library/react-native';
import {Starters} from '../src/enterprise/Starters';

const off = {
  agent: true, records: false, record_types: [] as string[], documents: false, drafts: false, inbox: false,
  projects: false, orders: false, drawings: false, gmail: false, drive: false, github: false, autodesk: false,
};

test('tapping a permitted suggestion fills the composer and unknown workspaces stay neutral', async () => {
  const use = jest.fn();
  await render(<Starters space={{...off, records: true, record_types: ['Task']}} use={use} />);
  await fireEvent.press(screen.getByLabelText('Review Task'));
  expect(use).toHaveBeenCalledWith(expect.stringContaining('Task'));
  expect(screen.queryByText(/drawing|purchase|repository/i)).toBeNull();
  await screen.unmount();
  await render(<Starters space={off} use={use} />);
  expect(screen.queryByLabelText('Suggested prompts')).toBeNull();
});

test('a live policy change removes suggestions for a revoked feature', async () => {
  const use = jest.fn();
  const view = await render(<Starters space={{...off, drafts: true, github: true}} use={use} />);
  expect(view.getByLabelText('Work on GitHub')).toBeTruthy();
  await view.rerender(<Starters space={{...off, drafts: true}} use={use} />);
  expect(view.queryByLabelText('Work on GitHub')).toBeNull();
  expect(view.getByLabelText('Start a draft')).toBeTruthy();
});
