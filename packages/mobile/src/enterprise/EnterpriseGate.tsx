import {cleanInterruptedExports} from './Documents';
import {createContext, useContext, useEffect, useRef, useState, type ReactNode} from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {SafeAreaView} from 'react-native-safe-area-context';
import {MusterMark} from '../components/MusterMark';
import {Button} from '../components/Button';
import {Choice, useStyles} from './ui';
import {useTheme} from '../theme';
import {EnterpriseSession, type Home} from './session';
import {Workspace} from './Workspace';

const openOrganisation = createContext<() => void>(() => {});
export const useOrganisation = () => useContext(openOrganisation);
const individualKey = 'muster.individual.v1';

async function individualProfile() {
  const keys = [
    individualKey,
    'muster.computers.v1',
    'muster.pairing.v1',
    'muster.hostedAssistant.session.v1',
    'muster.hostedWorkspace.origin.v1',
  ];
  for (const key of keys) if (await SecureStore.getItemAsync(key)) return true;
  return false;
}

// Keep the router, computer connections, personal cache and hosted subscriptions unmounted in organisation mode.
export function EnterpriseGate({children}: {children: ReactNode}) {
  const s = useStyles(),
    c = useTheme();
  const [mode, setMode] = useState<'loading' | 'personal' | 'pick' | 'site' | 'wait'>('loading');
  const [existing, setExisting] = useState(false);
  const [site, setSite] = useState(''),
    [error, setError] = useState('');
  const [home, setHome] = useState<Home>();
  const [session] = useState(() => new EnterpriseSession());
  const generation = useRef(0);
  useEffect(() => {
    let active = true;
    cleanInterruptedExports();
    void individualProfile()
      .catch(() => false)
      .then((found) => {
        if (active) {
          setExisting(found);
          setMode(found ? 'personal' : 'pick');
        }
      });
    return () => {
      active = false;
      generation.current++;
      session.clear();
    };
  }, [session]);
  function leave() {
    generation.current++;
    session.clear();
    setSite('');
    setHome(undefined);
    setError('');
    setMode(existing ? 'personal' : 'pick');
  }
  async function login() {
    const current = ++generation.current;
    setMode('wait');
    setError('');
    try {
      const result = await session.login(site);
      if (generation.current === current) setHome(result);
    } catch {
      if (generation.current === current) {
        setMode('site');
        setError(
          'Couldn’t sign in. Check your connection and site address. Your administrator can confirm mobile access is enabled.',
        );
      }
    }
  }
  if (mode === 'personal')
    return <openOrganisation.Provider value={() => setMode('site')}>{children}</openOrganisation.Provider>;
  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView style={{flex: 1}} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {home ? (
          <Workspace initial={home} session={session} signOut={leave} />
        ) : (
          <ScrollView contentContainerStyle={s.entry} keyboardShouldPersistTaps="handled">
            {mode === 'loading' ? (
              <ActivityIndicator />
            ) : (
              <>
                <View style={s.row}>
                  <MusterMark size={32} />
                  <Text style={s.brand}>Muster</Text>
                </View>
                {mode === 'pick' ? (
                  <>
                    <Text style={s.title}>How would you like to work?</Text>
                    <Choice
                      icon="projects"
                      title="Sign in to your organisation"
                      hint="Open workspaces shared with you on your company’s site."
                      open={() => setMode('site')}
                    />
                    <Choice
                      icon="laptop"
                      title="Continue as an individual"
                      hint="Connect your own computer or hosted agents."
                      open={() => {
                        setExisting(true);
                        setMode('personal');
                        void SecureStore.setItemAsync(individualKey, '1').catch(() => {});
                      }}
                    />
                  </>
                ) : (
                  <>
                    <Text style={s.title}>Find your organisation</Text>
                    <Text style={s.body}>
                      Enter the address you use to open Frappe or ERPNext at work. You’ll sign in on that
                      site.
                    </Text>
                    <Text style={s.heading}>Work site address</Text>
                    <TextInput
                      accessibilityLabel="Work site address"
                      style={s.field}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="url"
                      value={site}
                      editable={mode !== 'wait'}
                      placeholder="erp.company.com"
                      placeholderTextColor={c.muted}
                      onChangeText={(value) => {
                        setSite(value);
                        setError('');
                      }}
                      maxLength={512}
                    />
                    {error ? (
                      <Text accessibilityRole="alert" style={s.error}>
                        {error}
                      </Text>
                    ) : null}
                    <Button
                      label="Continue in browser"
                      kind="primary"
                      disabled={!site.trim()}
                      busy={mode === 'wait'}
                      onPress={() => void login()}
                    />
                    <Button
                      label={mode === 'wait' ? 'Cancel' : existing ? 'Back to personal work' : 'Back'}
                      kind="plain"
                      onPress={leave}
                    />
                  </>
                )}
              </>
            )}
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
