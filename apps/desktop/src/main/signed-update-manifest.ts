import { createPublicKey, verify, type KeyObject } from 'node:crypto'
import type { StableRelease } from './app-update'

export type SignedReleaseManifest = Readonly<{
  schema_version: 1
  version: string
  asset_name: string
  size: number
  sha256: string
}>

export type ManifestVerifier = (
  manifest: Uint8Array,
  signature: Uint8Array,
  release: StableRelease
) => SignedReleaseManifest | null

const MAX_MANIFEST_BYTES = 4096
const VERSION = /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/
const SHA = /^[0-9a-f]{64}$/

/**
 * Trust is wired exclusively by the app build, never by the release payload,
 * a selected file, environment, renderer, or user settings. No real publisher
 * key has been provisioned. This build cannot verify publisher signatures.
 */
const PINNED_PUBLISHER_SPKI_PEM: string | null = null

/** Internal dependency seam for a trusted configuration and isolated synthetic fixtures. */
export function createTrustedManifestVerifier(pinnedKey: string | null): ManifestVerifier {
  let key: KeyObject | null = null
  if (pinnedKey) {
    try {
      const candidate = createPublicKey(pinnedKey)
      if (candidate.asymmetricKeyType === 'ed25519') key = candidate
    } catch {
      // Configuration is unavailable, not an invitation to accept another key.
    }
  }
  return (manifest, signature, release) => {
    if (!key || manifest.byteLength > MAX_MANIFEST_BYTES || signature.byteLength !== 64) return null
    try {
      const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest))
      if (
        parsed?.schema_version !== 1 ||
        typeof parsed.version !== 'string' ||
        !VERSION.test(parsed.version) ||
        parsed.asset_name !== `UPSC-JARVIS-${parsed.version}-setup.exe` ||
        !Number.isSafeInteger(parsed.size) ||
        parsed.size <= 0 ||
        parsed.size > 2 * 1024 ** 3 ||
        typeof parsed.sha256 !== 'string' ||
        !SHA.test(parsed.sha256) ||
        parsed.version !== release.version ||
        parsed.size !== release.asset.size ||
        parsed.sha256 !== release.asset.sha256
      )
        return null
      const canonical: SignedReleaseManifest = {
        schema_version: 1,
        version: parsed.version,
        asset_name: parsed.asset_name,
        size: parsed.size,
        sha256: parsed.sha256
      }
      // A byte-exact encoding rejects duplicate/extra keys, aliases, alternative
      // encodings and trailing content before signature verification.
      if (!Buffer.from(manifest).equals(Buffer.from(JSON.stringify(canonical)))) return null
      return verify(null, manifest, key, signature) ? Object.freeze(canonical) : null
    } catch {
      return null
    }
  }
}

export const publisherTrustConfigured = PINNED_PUBLISHER_SPKI_PEM !== null
export const verifyPinnedManifest = createTrustedManifestVerifier(PINNED_PUBLISHER_SPKI_PEM)
