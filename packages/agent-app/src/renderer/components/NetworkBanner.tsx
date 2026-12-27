import React from 'react';
import {WifiOff} from 'lucide-react';
import {useOnline} from '../networkStatus';
import {useTransportHealth} from '../connectionHealth';
import './network-banner.css';

/** An idle app says so when the machine has no network or the runtime cannot be reached, instead of looking healthy until something fails.
 *  A calm one-line status at the top of the conversation area; it clears itself the moment the connection returns. */
export function NetworkBanner(): React.ReactElement | null {
  const online = useOnline();
  const transport = useTransportHealth();
  const lost = transport.state === 'offline';
  if (online && !lost) return null;
  return <div className="network-banner" role="status" data-kind={online ? 'runtime' : 'network'}>
    <WifiOff size={13} aria-hidden="true"/>
    <span>{online ? 'Lost contact with the Muster runtime. Reconnecting…' : 'You’re offline. Local work continues; hosted servers and model providers resume when the network returns.'}</span>
  </div>;
}
