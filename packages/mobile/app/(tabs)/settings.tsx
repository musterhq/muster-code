import {useOrganisation} from '../../src/enterprise/EnterpriseGate';
import {useRouter} from 'expo-router';
import {useLink} from '../../src/connection/ConnectionProvider';
import {SettingsScreen} from '../../src/screens/SettingsScreen';

export default function Settings() {
  const openOrganisation=useOrganisation();
  const link = useLink();
  const router = useRouter();
  if (link.phase === 'loading') return null;
  return <SettingsScreen onOrganisation={openOrganisation} onRetry={id=>link.retry(id)} computers={link.computers} onPair={() => router.push('/pair')} onSignIn={() => router.push('/hosted')} onUnpair={id => void link.unpair(id).then(() => { if (link.computers.length <= 1) router.replace('/pair'); })} />;
}
