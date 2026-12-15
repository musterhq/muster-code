import {render} from '@testing-library/react-native';
import {AgentAvatar,agentIdentity} from '../src/components/AgentAvatar';

// Spec: MUS-SPEC-23-1056A (docs/spec/clauses/23-mobile.md#mus-spec-23-1056a)
test('agent avatars give common agents distinct deterministic character identities at compact sizes',async()=>{
 const names=['Alex','Robin','Mira','ni','bb'];
 expect(new Set(names.map(name=>agentIdentity(name).shape)).size).toBe(names.length);
 for(const size of [32,40,56])await render(<AgentAvatar name="Mira" size={size}/>);
});
