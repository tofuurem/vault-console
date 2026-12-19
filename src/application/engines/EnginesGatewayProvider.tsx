import { useMemo, type ReactNode } from 'react';

import type { SecretEnginesGateway, VaultApiGateway } from '@/domain/engines/engines';
import { VaultApiAdapter, VaultEnginesAdapter } from '@/infrastructure/engines/vault-engines-adapter';
import { EnginesGatewayContext } from './EnginesGatewayContext';

interface EnginesGatewayProviderProps {
  readonly children: ReactNode;
  readonly engines?: SecretEnginesGateway;
  readonly sharedMountDiscovery?: boolean;
  readonly api?: VaultApiGateway;
}

export function EnginesGatewayProvider({ children, engines, api, sharedMountDiscovery }: EnginesGatewayProviderProps) {
  const value = useMemo(() => ({
    sharedMountDiscovery,
    engines: engines ?? new VaultEnginesAdapter(),
    api: api ?? new VaultApiAdapter(),
  }), [api, engines, sharedMountDiscovery]);
  return <EnginesGatewayContext.Provider value={value}>{children}</EnginesGatewayContext.Provider>;
}
