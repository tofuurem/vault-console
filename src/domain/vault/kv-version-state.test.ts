import { expect, it } from 'vitest';
import { readableVersion, versionState } from './kv-version-state';

it('uses the server clock and switches state precisely at the scheduled time', () => {
  const info = { destroyed: false, deletionTime: '2030-01-01T00:00:00Z', serverOffsetMs: 5000 };
  const deadline = Date.parse(info.deletionTime) - 5000;
  expect(versionState(info, deadline - 1)).toBe('scheduled');
  expect(readableVersion(info, deadline - 1)).toBe(true);
  expect(versionState(info, deadline)).toBe('deleted');
  expect(readableVersion(info, deadline + 1)).toBe(false);
  expect(versionState({ ...info, destroyed: true }, deadline - 1)).toBe('destroyed');
  expect(readableVersion({ ...info, deletionTime: 'invalid' })).toBe(false);
});
