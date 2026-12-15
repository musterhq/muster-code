import {fireEvent, render, screen} from '@testing-library/react-native';
import {ModelChooser, type ModelChoice} from '../src/components/ModelChooser';

const choices:ModelChoice[]=[{providerId:'local',providerName:'Local',modelId:'fast',modelName:'Fast'},{providerId:'cloud',providerName:'Cloud',modelId:'smart',modelName:'Smart'}];
// Spec: MUS-SPEC-23-1048B (docs/spec/clauses/23-mobile.md#mus-spec-23-1048b)
test('model chooser searches, marks the current model and selects a new provider model', async()=>{
 const selected=jest.fn(); await render(<ModelChooser choices={choices} selectedProviderId="local" selectedModelId="fast" onSelect={selected}/>);
 expect(screen.getByLabelText('Model Local · Fast')).toBeTruthy(); await fireEvent.press(screen.getByLabelText('Model Local · Fast')); await fireEvent.changeText(screen.getByLabelText('Search models'),'Smart'); await fireEvent.press(screen.getByLabelText('Cloud · Smart')); expect(selected).toHaveBeenCalledWith(choices[1]);
});

// Spec: MUS-SPEC-23-1054A (docs/spec/clauses/23-mobile.md#mus-spec-23-1054a)
test('the model sheet presents every provider before expanding one provider at a time', async()=>{
 await render(<ModelChooser choices={choices} selectedProviderId="local" selectedModelId="fast" sourceLabel="Muster" onSelect={jest.fn()}/>);
 await fireEvent.press(screen.getByLabelText('Model Local · Fast'));
 expect(screen.getByText('Muster')).toBeTruthy();
 expect(screen.getByText('Local')).toBeTruthy();
 expect(screen.getByText('Cloud')).toBeTruthy();
 expect(screen.queryByLabelText('Cloud · Smart')).toBeNull();
 await fireEvent.press(screen.getByText('Cloud'));
 expect(screen.getByLabelText('Cloud · Smart')).toBeTruthy();
});
