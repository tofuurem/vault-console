import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SecretYamlView from './SecretYamlView';

describe('SecretYamlView', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('masks nested fields again after eight seconds and when the tab is hidden', () => {
    vi.useFakeTimers();
    render(<SecretYamlView data={{ app: [{ password: 'synthetic-value' }] }} />);
    const yaml = screen.getByLabelText('Secret YAML');
    const toggle = screen.getByRole('button');
    expect(yaml).not.toHaveTextContent('synthetic-value');
    fireEvent.click(toggle);
    expect(yaml).toHaveTextContent('synthetic-value');
    act(() => { vi.advanceTimersByTime(8_000); });
    expect(yaml).not.toHaveTextContent('synthetic-value');
    fireEvent.click(toggle);
    fireEvent(document, new Event('visibilitychange'));
    expect(yaml).not.toHaveTextContent('synthetic-value');
  });

  it('does not carry a reveal across a data refresh or back navigation', () => {
    const first = { value: 'old' };
    const { rerender } = render(<SecretYamlView data={first} />);
    fireEvent.click(screen.getByRole('button'));
    rerender(<SecretYamlView data={{ value: 'new' }} />);
    expect(screen.getByLabelText('Secret YAML')).not.toHaveTextContent('new');
    rerender(<SecretYamlView data={first} />);
    expect(screen.getByLabelText('Secret YAML')).not.toHaveTextContent('old');
  });
});
