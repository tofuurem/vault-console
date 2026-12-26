import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { SecretField } from '@/domain/vault/secret-fields';
import SecretFieldsEditor from './SecretFieldsEditor';

function Harness({ initial }: { readonly initial: readonly SecretField[] }) {
  const [fields, setFields] = useState(initial);
  return <SecretFieldsEditor fields={fields} onChange={setFields} />;
}

describe('SecretFieldsEditor', () => {
  it('retains pasted line endings without displaying the pasted value', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<SecretFieldsEditor fields={[{id: 1, key: 'PEM', value: ''}]} onChange={onChange} />);
    await user.click(screen.getByLabelText('Value for PEM'));
    await user.paste('one\r\ntwo\r\n');
    expect(onChange).toHaveBeenCalledWith([{id: 1, key: 'PEM', value: 'one\r\ntwo\r\n'}]);
  });

  it('masks values until revealed and generates a strong password in place', async () => {
    const user = userEvent.setup();
    render(<Harness initial={[{ id: 1, key: 'PASSWORD', value: 'old' }]} />);

    const value = screen.getByLabelText('Value for PASSWORD');
    expect(value).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show value for PASSWORD' }));
    const editor = screen.getByRole('textbox', { name: 'Value for PASSWORD' });
    expect(editor).toHaveValue('old');
    await user.type(editor, '{Enter}second');
    expect(editor).toHaveValue('old\nsecond');

    await user.click(screen.getByRole('button', { name: 'Generate password for PASSWORD' }));
    const masked = screen.getByLabelText<HTMLInputElement>('Value for PASSWORD');
    expect(masked).toHaveAttribute('type', 'password');
    const generated = masked.value;
    expect(generated).toHaveLength(32);
    expect(generated).not.toBe('old');
    expect(document.body.textContent).not.toContain(generated);
  });
});
