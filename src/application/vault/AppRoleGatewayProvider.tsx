import { type ReactNode, useMemo } from 'react';
import { VaultAppRoleAdapter } from '@/infrastructure/vault/access-control/vault-approle-adapter';
import { AppRoleContext } from './app-role-gateway';

export default function AppRoleGatewayProvider({ children }: { readonly children: ReactNode }) {
  const gateway = useMemo(() => new VaultAppRoleAdapter(), []);
  return <AppRoleContext.Provider value={gateway}>{children}</AppRoleContext.Provider>;
}
