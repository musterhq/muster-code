import {fireEvent,render,screen} from '@testing-library/react-native';
import {WorkspaceMenu,MenuButton,AssistantShortcut} from '../src/components/WorkspaceMenu';
jest.mock('../src/hostedClient',()=>({
 sessionOrigin:async()=>'https://studio.example.org',
 listAssistants:async()=>[{id:'m1',title:'Mira',assistant:true}],
}));
// Spec: MUS-SPEC-23-1041A (docs/spec/clauses/23-mobile.md#mus-spec-23-1041a)
test('the Chats sidebar opens the signed-in assistant and keeps navigation separate from projects',async()=>{
 const navigate=jest.fn();
 await render(<WorkspaceMenu path="/" navigate={navigate} needs={3} selected={null}><MenuButton/><AssistantShortcut/></WorkspaceMenu>);
 await fireEvent.press(await screen.findByLabelText('Open Mira'));
 expect(navigate).toHaveBeenCalledWith('hosted','m1');
 await fireEvent.press(screen.getByLabelText('Open sidebar'));
 expect(await screen.findByText('Projects')).toBeTruthy();
 expect(screen.getByText('Needs you')).toBeTruthy();
 expect(screen.getByText('3')).toBeTruthy();
 await fireEvent.press(screen.getByLabelText('Mira'));
 expect(navigate).toHaveBeenLastCalledWith('hosted','m1');
 expect(screen.queryByTestId('workspace-drawer')).toBeNull();
});
