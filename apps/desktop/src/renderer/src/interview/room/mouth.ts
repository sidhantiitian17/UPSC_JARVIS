import type { Mouth } from './speech'

/** How much of each photographed mouth shows: aa, ee and oo. Together never more than one whole mouth. */
export type MouthMix = { aa: number; ee: number; oo: number }

export function mouthMix({ open, wide }: Mouth): MouthMix {
  const size = Math.min(1, Math.max(0, open) * 1.15)
  const spread = Math.min(1, Math.max(0, wide) * 0.85)
  const round = Math.min(1, Math.max(0, -wide) * 0.95)
  const small = Math.min(0.95, size * 1.5) // ee and oo open less than aa, so they show sooner
  const mix = { aa: size * (1 - spread - round), ee: small * spread, oo: small * round }
  const sum = mix.aa + mix.ee + mix.oo
  return sum > 1 ? { aa: mix.aa / sum, ee: mix.ee / sum, oo: mix.oo / sum } : mix
}
