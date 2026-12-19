import { useTimedReveal } from '@/components/feature/useTimedReveal';
import { stringify } from 'yaml';
import Button from '@/components/base/Button';
import type { SecretJsonObject } from '@/domain/vault/secret-json';

function mask(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(mask);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, mask(entry)]));
  }
  return '••••';
}

export default function SecretYamlView({ data }: { readonly data: SecretJsonObject }) {
  const { revealed, toggle } = useTimedReveal(data);
  return (
    <div className="space-y-2">
      <Button size="sm" aria-pressed={revealed} onClick={toggle}>{revealed ? 'Hide YAML values' : 'Reveal YAML values'}</Button>
      <pre aria-label="Secret YAML" className="max-h-96 overflow-auto rounded-md bg-background-100 p-3 font-mono text-xs">{stringify(revealed ? data : mask(data))}</pre>
    </div>
  );
}
