import { createContext, useContext } from 'react';
import type { AppRoleGateway } from '@/domain/vault/approle';

export const AppRoleContext = createContext<AppRoleGateway | null>(null);

export function useAppRoleGateway(): AppRoleGateway {
  const gateway = useContext(AppRoleContext);
  if (!gateway) throw new Error('AppRoleGatewayProvider is required');
  return gateway;
}
