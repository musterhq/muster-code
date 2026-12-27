import {useOrganisation} from '../src/enterprise/EnterpriseGate';
import {useLocalSearchParams, useRouter} from 'expo-router';
import {useLink} from '../src/connection/ConnectionProvider';
import {PairScreen} from '../src/screens/PairScreen';
import {QrScanner} from '../src/components/QrScanner';
import {pairingLinkFromParams} from '../src/deep-link';

/** Also the target of muster://pair?… deep links (the app's scheme in app.json): expo-router hands the query here, and the
 *  screen fills it in and pairs at once. */
export default function Pair() {
  const openOrganisation=useOrganisation();
  const {pair, store, paired} = useLink();
  const router = useRouter();
  const initialLink = pairingLinkFromParams(useLocalSearchParams());
  return <PairScreen onOrganisation={openOrganisation} pairWith={pair} store={store} initialLink={initialLink} scanner={onScan => <QrScanner onScan={onScan} />} onPaired={paired} onDone={() => router.replace('/')} onSignIn={() => router.push('/hosted')} onJoined={() => router.replace('/workspaces')} />;
}
