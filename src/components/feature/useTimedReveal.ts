import { useEffect, useState } from 'react';

/** A different value must never inherit a previous reveal, even for one render. */
export function useTimedReveal<T extends object>(value: T) {
  const [visible, setVisible] = useState<T>();
  const revealed = visible === value;
  useEffect(() => {
    if (!revealed) {
      setVisible(undefined);
      return;
    }
    const hide = () => setVisible(undefined);
    const timeout = window.setTimeout(hide, 8_000);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [revealed, value]);
  return { revealed, toggle: () => setVisible(revealed ? undefined : value) };
}
