import {hostedWorkspaceOrigin} from '../src/hosted-workspace';

// Spec: MUS-SPEC-23-1025A (docs/spec/clauses/23-mobile.md#mus-spec-23-1025a)
test('hosted workspace accepts only a clean HTTPS origin', () => {
  expect(hostedWorkspaceOrigin(' https://muster.example.com ')).toBe('https://muster.example.com');
  expect(hostedWorkspaceOrigin('https://muster.example.com:8443')).toBe('https://muster.example.com:8443');
  for (const value of ['http://muster.example.com', 'https://user:pass@muster.example.com', 'https://muster.example.com/workspace', 'https://muster.example.com/?next=x', 'https://muster.example.com#chat', 'https://muster.example.com\\workspace', 'muster.example.com']) expect(hostedWorkspaceOrigin(value)).toBeNull();
});
