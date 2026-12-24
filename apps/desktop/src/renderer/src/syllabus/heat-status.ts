export type HeatStatus = 'green' | 'amber' | 'red' | 'grey'

/** Grey means there is no page target, so progress cannot be measured. */
export function heatStatus(percent: number | null | undefined): HeatStatus {
  if (percent === null || percent === undefined) return 'grey'
  return percent >= 75 ? 'green' : percent >= 40 ? 'amber' : 'red'
}
