import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {Text} from 'react-native';
import {WorkspaceDrawer} from '../src/components/WorkspaceDrawer';

// Spec: MUS-SPEC-23-1041B (docs/spec/clauses/23-mobile.md#mus-spec-23-1041b)
test('workspace drawer opens with accessible content, closes from scrim or back, and tracks a left swipe', async () => {
  const close = jest.fn();
  await render(<WorkspaceDrawer open onClose={close}><Text>Chats</Text></WorkspaceDrawer>);
  expect(screen.getByTestId('workspace-drawer-panel')).toBeTruthy();
  expect(screen.getByText('Chats')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Close workspace drawer'));
  expect(close).toHaveBeenCalledTimes(1);
  const modal = screen.getByTestId('workspace-drawer');
  await act(async () => { fireEvent(modal, 'requestClose'); });
  expect(close).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId('workspace-drawer-panel').props.onResponderRelease).toEqual(expect.any(Function));
});
