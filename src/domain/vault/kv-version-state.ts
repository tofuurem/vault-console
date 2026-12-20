interface Version {
  readonly destroyed: boolean;
  readonly deletionTime?: string;
  readonly serverOffsetMs?: number;
}

export function deletionDeadline(version: Version): number {
  if (!version.deletionTime) return Infinity;
  const instant = Date.parse(version.deletionTime);
  // An invalid non-empty deletion timestamp must not make a deleted version readable.
  return Number.isFinite(instant) ? instant - (version.serverOffsetMs ?? 0) : -Infinity;
}

export function versionState(version: Version, now = Date.now()) {
  if (version.destroyed) return 'destroyed';
  if (!version.deletionTime) return 'active';
  return deletionDeadline(version) > now ? 'scheduled' : 'deleted';
}

export function readableVersion(version: Version, now = Date.now()) {
  const state = versionState(version, now);
  return state === 'active' || state === 'scheduled';
}
