import { useState } from 'react';
import { Input } from '@/components/base/Input';
import { Link } from 'react-router-dom';

import Button from '@/components/base/Button';
import { engineIcon, type SecretEngine } from '@/domain/engines/engines';
import { engineRoute } from '@/router/engine-route';
import { EmptyNote, HOME_FOCUS_RING, HomeCard } from './HomeCard';

const LIST_LINK = `flex min-h-11 items-center gap-2 rounded-md px-2 text-xs text-foreground-700 hover:bg-background-100 hover:text-foreground-900 sm:min-h-9 ${HOME_FOCUS_RING}`;

export function EnginesCard({
  engines,
  onEnableEngine,
  error,
  refresh,
}: {
  readonly engines: readonly SecretEngine[];
  readonly error?: string;
  readonly refresh?: () => void;
  readonly onEnableEngine?: () => void;
}) {
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const types = [...new Set(engines.map((engine) => engine.type))].sort();
  const visible = engines.filter((engine) => (!type || engine.type === type)
    && `${engine.path} ${engine.type} ${engine.description}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <HomeCard
      title="Secrets engines"
      icon="ri-instance-line"
      action={onEnableEngine && (
        <Button size="sm" variant="ghost" onClick={onEnableEngine}>
          <i className="ri-add-line" aria-hidden="true" />
          Enable
        </Button>
      )}
    >
      {error && <div role="alert" className="mb-3 space-y-2 text-xs"><p>{error}</p>{refresh && <Button size="sm" onClick={refresh}>Retry engines</Button>}</div>}
      {engines.length > 0 && (
        <div className="mb-2 flex flex-wrap items-end gap-2">
          <Input label="Search engines" value={search} onChange={(event) => setSearch(event.target.value)} />
          <label className="grid gap-1 text-xs">Type
            <select className="h-8 rounded border border-background-300 bg-background-50 px-2" value={type} onChange={(event) => setType(event.target.value)}>
              <option value="">All types</option>
              {types.map((entry) => <option key={entry}>{entry}</option>)}
            </select>
          </label>
        </div>
      )}
      {engines.length > 0 && visible.length === 0 && <p role="status" className="text-xs">No engines match these filters.</p>}
      {!error && engines.length === 0 ? (
        <EmptyNote icon="ri-instance-line" title="No other engines visible">
          Enable Database, Transit, PKI, or SSH to manage dynamic credentials, encryption, and certificates here.
        </EmptyNote>
      ) : (
        <ul className="-mx-2 space-y-0.5">
          {visible.map((engine) => (
            <li key={engine.path}>
              <Link to={engineRoute(engine.path)} className={LIST_LINK}>
                <i className={`${engineIcon(engine.kind)} text-sm text-foreground-400`} aria-hidden="true" />
                <span className="truncate font-mono font-medium" title={engine.path}>{engine.path}/</span>
                <span className="min-w-0 flex-1 truncate text-foreground-500">{engine.description || engine.type}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </HomeCard>
  );
}
