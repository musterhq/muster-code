import {render,screen,fireEvent} from '@testing-library/react-native';
import {ThreadTools} from '../src/components/ThreadTools';

// Spec: MUS-SPEC-23-1045A (docs/spec/clauses/23-mobile.md#mus-spec-23-1045a)
test('conversation tools open files, Git and terminal directly and keep the exact review count',async()=>{
 const open=jest.fn();
 await render(<ThreadTools changes={12} onOpen={open}/>);
 for(const name of ['Files','Source control','Terminal','Review 12 changed files']){
   await fireEvent.press(screen.getByRole('button',{name}));
 }
 expect(open.mock.calls.map(call=>call[0])).toEqual(['/files','/git','/terminal','/changes']);
});
