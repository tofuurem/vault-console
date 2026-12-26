import {
  useEffect,
  useRef,
} from 'react';

import type { AccessControlUserRecord } from '@/application/vault/useAccessControlData';
import Button from '@/components/base/Button';

interface UsersListProps {
  readonly users: readonly AccessControlUserRecord[];
  readonly warnings: readonly string[];
  readonly onCreateUser: () => void;
  readonly onShowRemovedIdentities: () => void;
  readonly onViewUser: (user: AccessControlUserRecord) => void;
  readonly onRefresh: () => void;
  readonly search: string;
  readonly onSearchChange: (value: string) => void;
  readonly restoreFocusUserId?: string;
  readonly onFocusRestored?: () => void;
}

export default function UsersList({
  users,
  warnings,
  onCreateUser,
  onShowRemovedIdentities,
  onViewUser,
  onRefresh,
  search,
  onSearchChange,
  restoreFocusUserId,
  onFocusRestored,
}: UsersListProps) {
  const userButtons = useRef(new Map<string, HTMLButtonElement>());
  const filtered = users.filter((user) => [user.username, user.displayName, user.mount]
    .some((value) => value.toLowerCase().includes(search.toLowerCase())));

  useEffect(() => {
    if (!restoreFocusUserId) return;
    const button = userButtons.current.get(restoreFocusUserId);
    if (!button) return;
    button.focus();
    onFocusRestored?.();
  }, [onFocusRestored, restoreFocusUserId, search, users]);

  return (
    <section aria-labelledby="users-heading" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      <header className="shrink-0 border-b border-background-200 px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><div className="flex items-center gap-2"><h1 id="users-heading" className="text-sm font-semibold text-foreground-900">Users</h1><span className="text-xs text-foreground-400">{users.length}</span></div></div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <label className="relative w-full sm:w-auto"><span className="sr-only">Search users</span><i className="ri-search-line absolute left-2 top-1/2 -translate-y-1/2 text-xs text-foreground-400" aria-hidden="true" /><input type="search" value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="Search users" className="h-11 w-full rounded-md border border-background-300 bg-background-50 pl-6 pr-2.5 text-xs focus:border-primary-400 focus:outline-none sm:h-7 sm:w-48" /></label>
            <button type="button" aria-label="Refresh users" onClick={onRefresh} className="flex h-11 w-11 items-center justify-center rounded-md text-foreground-400 hover:bg-background-100 hover:text-foreground-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-7 sm:w-7"><i className="ri-refresh-line" aria-hidden="true" /></button>
            <Button
              size="sm"
              aria-label="Removed identities"
              onClick={onShowRemovedIdentities}
            >
              <i className="ri-archive-drawer-line" aria-hidden="true" />
              <span className="hidden lg:inline">Removed</span>
            </Button>
            <Button size="sm" variant="primary" onClick={onCreateUser}><i className="ri-user-add-line" aria-hidden="true" /> Create user</Button>
          </div>
        </div>
        {warnings.length > 0 && <div className="mt-3 rounded-md border border-warning-200 bg-warning-50 px-3 py-2 text-[11px] leading-5 text-warning-800">Some auth mounts or aliases could not be read. The list may be partial.</div>}
      </header>

      <div className="min-h-[min(12rem,45dvh)] min-w-0 flex-1 overflow-auto">
        {filtered.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center"><div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-background-200"><i className="ri-user-search-line text-xl text-foreground-400" aria-hidden="true" /></div><p className="text-sm font-medium text-foreground-700">{users.length ? 'No users match this search' : 'No userpass accounts found'}</p><p className="mt-1 text-xs text-foreground-400">Accounts are discovered across every readable userpass mount.</p></div>
        ) : (
          <table className="w-full table-fixed lg:table-auto">
            <thead className="sticky top-0 bg-background-50"><tr className="border-b border-background-200"><th className="px-4 py-2.5 text-left text-[11px] font-medium text-foreground-500">Username</th><th className="hidden px-4 py-2.5 text-left text-[11px] font-medium text-foreground-500 lg:table-cell">Identity entity</th><th className="px-4 py-2.5 text-left text-[11px] font-medium text-foreground-500">Auth mount</th><th className="hidden px-4 py-2.5 text-left text-[11px] font-medium text-foreground-500 lg:table-cell">Groups</th><th className="hidden px-4 py-2.5 text-left text-[11px] font-medium text-foreground-500 lg:table-cell">Direct policies</th></tr></thead>
            <tbody>{filtered.map((user) => (
              <tr key={user.id} className="border-b border-background-100 hover:bg-background-100 focus-within:bg-background-100">
                <td className="px-4 py-1.5">
                  <button
                    ref={(node) => {
                      if (node) userButtons.current.set(user.id, node);
                      else userButtons.current.delete(user.id);
                    }}
                    type="button"
                    aria-label={`Open user ${user.username}`}
                    onClick={() => onViewUser(user)}
                    className="min-h-11 w-full rounded-sm text-left break-all font-mono text-sm text-foreground-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:min-h-8"
                  >
                    {user.username}
                  </button>
                </td>
                <td className="hidden px-4 py-2.5 lg:table-cell">{user.entity ? <span className="text-xs text-foreground-700">{user.displayName}</span> : <span className="text-xs text-foreground-400">Open profile to load</span>}</td>
                <td className="break-all px-4 py-2.5 font-mono text-xs text-foreground-500">{user.mount}/</td>
                <td className="hidden px-4 py-2.5 lg:table-cell"><div className="flex flex-wrap gap-1">{user.groups.length ? user.groups.map((group) => <span key={group.id} className="rounded bg-secondary-100 px-1.5 py-0.5 text-[10px] font-medium text-secondary-700">{group.name}</span>) : <span className="text-xs text-foreground-400" title={user.entity ? undefined : 'Group membership is resolved in the profile'}>{user.entity ? 'None' : '—'}</span>}</div></td>
                <td className="hidden px-4 py-2.5 lg:table-cell"><div className="flex flex-wrap gap-1">{[...user.directRolePolicyNames, ...user.directPolicyNames, ...user.externalPolicyNames].length ? [...user.directRolePolicyNames, ...user.directPolicyNames, ...user.externalPolicyNames].map((policy) => <span key={policy} className="rounded bg-primary-100 px-1.5 py-0.5 font-mono text-[10px] text-primary-700">{policy}</span>) : <span className="text-xs text-foreground-400">default only</span>}</div></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </section>
  );
}
