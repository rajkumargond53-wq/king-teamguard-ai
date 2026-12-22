/*
 * Version-aware formal-proof manifests for Passport verification (finding F2).
 *
 * A Passport records the digests of the formal-proof manifest of the release that made it. Every source change gives a
 * new "implementation" digest, so a verifier that only knows its own manifest reports FORMAL_FIELD_DIFFERS for every
 * Passport made by an earlier release, even an untouched one.
 *
 * This module lets the verifier pick the manifest of the release that made the Passport, but only from a fixed list
 * that is compiled into the verifier (formal-history.json, generated from this repository's git history by
 * tools/formal-history/build.mjs). A manifest is never taken from the Passport or from the user.
 *
 * A historical manifest is rebuilt as "this verifier's manifest with that release's digests". It is used only if what
 * the verifier reads from it (the formal section and the temporal exploration bounds) has exactly the SHA-256 recorded
 * for that release. So a rebuilt manifest is identical, in everything checked, to the one the release shipped. If not,
 * or if the digests match no supported release, the verifier's own manifest is used and the check fails as before.
 *
 * Nothing about the Passport is changed: its digests, signature and evidence are verified exactly as before.
 */
import { canonical } from './canonical';
import { sha256Hex } from './sha256';
import { pickExploration, pickFormal, type FormalManifest } from './spec';
import history from './formal-history.json';

export const FORMAL_HISTORY_SCHEMA = 'king-formal-history-1';

export type FormalRelease = { releases: string[]; commits: string[]; digests: Record<string, string>; formalDigest: string; explorationDigest: string };

/** Which manifest was used for a Passport, and why. */
export type ManifestChoice =
  | { kind: 'current'; manifest: FormalManifest }
  | { kind: 'historical'; manifest: FormalManifest; release: FormalRelease }
  | { kind: 'unsupported'; manifest: FormalManifest; reason: string };

const digestOf = (value: unknown) => sha256Hex(canonical(value));
const sameDigests = (a: unknown, b: unknown) => { try { return canonical(a) === canonical(b); } catch { return false; } };

/** The supported releases, checked once for shape. A malformed registry supports nothing. */
export function supportedReleases(registry: any = history): FormalRelease[] {
  if (registry?.schema !== FORMAL_HISTORY_SCHEMA || !Array.isArray(registry.entries)) return [];
  const hex = /^[0-9a-f]{64}$/;
  return registry.entries.filter((entry: any) => entry && Array.isArray(entry.releases) && Array.isArray(entry.commits) && entry.digests && typeof entry.digests === 'object'
    && Object.values(entry.digests).every((value) => typeof value === 'string' && hex.test(value as string)) && hex.test(entry.formalDigest) && hex.test(entry.explorationDigest));
}

/** Rebuild a release's manifest from the verifier's own, and accept it only if it is identical in everything checked. */
export function rebuild(current: FormalManifest, release: FormalRelease): FormalManifest | null {
  try {
    const candidate = { ...current, digests: { ...release.digests } } as FormalManifest;
    if (digestOf(pickFormal(candidate)) !== release.formalDigest) return null;
    if (digestOf(pickExploration(candidate)) !== release.explorationDigest) return null;
    return candidate;
  } catch { return null; }
}

/**
 * Choose the manifest to verify a Passport against. The Passport only selects among releases compiled into the
 * verifier; it cannot supply a manifest. Unreadable text keeps the verifier's own manifest (the verifier then reports
 * the real problem).
 */
export function chooseManifest(text: string, current: FormalManifest | null | undefined, registry: any = history): ManifestChoice | null {
  if (!current) return null;
  let claimed: unknown;
  try { claimed = (JSON.parse(text) as any)?.sections?.formal?.digests; } catch { return { kind: 'current', manifest: current }; }
  if (claimed === undefined || sameDigests(claimed, current.digests)) return { kind: 'current', manifest: current };
  const release = supportedReleases(registry).find((entry) => sameDigests(entry.digests, claimed));
  if (!release) return { kind: 'unsupported', manifest: current, reason: 'The proof manifest digests in this file match no release this verifier supports.' };
  const manifest = rebuild(current, release);
  if (!manifest) return { kind: 'unsupported', manifest: current, reason: `The manifest of release ${release.releases.join(', ')} cannot be reproduced exactly by this verifier.` };
  return { kind: 'historical', manifest, release };
}

/**
 * The one way every verifier picks its manifest for a Passport text: the Passport panel and `king-verify verify`
 * (through verifyUnderPolicy), release evidence (src/release/check.ts), the offline signer (pqc/src/cli.ts) and the
 * tamper lab. It returns the caller's options with only the manifest swapped for a supported earlier release's, and
 * drops a kernel replay for a historical manifest, because a replay on this machine checks today's proofs only.
 * Integrity, signature and trust checks are untouched: they run in full on the same bytes, whichever manifest is used.
 */
export function optionsForPassport<T extends { manifest?: FormalManifest | null; kernelReplay?: unknown }>(text: string, options: T, registry: any = history): { options: T; choice: ManifestChoice | null } {
  const choice = chooseManifest(text, options.manifest, registry);
  return { options: choice?.kind === 'historical' ? { ...options, manifest: choice.manifest, kernelReplay: undefined } : options, choice };
}

/** Say on the formal component which manifest was used. Never changes a status or a verdict. */
export function describeChoice<T extends { components: Array<{ id: string; basis?: string; notes: string[] }> }>(result: T, choice: ManifestChoice | null): T {
  if (!choice || choice.kind === 'current') return result;
  const formal = result.components.find((item) => item.id === 'formal');
  if (!formal) return result;
  if (choice.kind === 'historical') {
    formal.basis = `compared with the manifest of released version ${choice.release.releases.join(', ')} (commit ${choice.release.commits[0].slice(0, 12)}), bundled in this verifier`;
    formal.notes.push(`This passport was made by an earlier release (${choice.release.releases.join(', ')}). Its proof references were checked against that release's manifest, which this verifier carries and reproduces exactly. A manifest is never taken from the file.`);
  } else formal.notes.push(`${choice.reason} It was compared with this verifier's own manifest instead.`);
  return result;
}
