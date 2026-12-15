import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {PullReviewPane} from '../src/components/PullReviewPane';
import type {MobilePullReview} from '../src/shared';

const review: MobilePullReview = {number: 42,title:'Improve the renderer',body:'## Summary\n\nLooks good.',state:'open',draft:false,author:'Dkm0315',headRef:'feature/ui',baseRef:'main',additions:12,deletions:3,changedFiles:2,checks:[{name:'Tests',status:'completed',conclusion:'success'}],files:[{path:'src/app.ts',additions:10,deletions:2},{path:'README.md',additions:2,deletions:1}],truncated:false};

// Spec: MUS-SPEC-23-1043B (docs/spec/clauses/23-mobile.md#mus-spec-23-1043b)
test('pull review pane loads a summary, switches files, refreshes and exposes close and external actions', async () => {
  const load=jest.fn(async()=>review),close=jest.fn(),external=jest.fn();
  await render(<PullReviewPane repo="musterhq/muster-code" number={42} load={load} onClose={close} onExternal={external}/>);
  expect(await screen.findByText('Improve the renderer')).toBeTruthy();
  expect(screen.getByText('Dkm0315 · feature/ui → main')).toBeTruthy();
  await fireEvent.press(screen.getByRole('tab',{name:/Files/}));
  expect(screen.getByText('src/app.ts')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Refresh pull request')); expect(load).toHaveBeenCalledTimes(2);
  await fireEvent.press(screen.getByLabelText('Open in GitHub')); expect(external).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getAllByLabelText('Close pull request review')[0]!); expect(close).toHaveBeenCalled();
});
