/** The owner attests that this particular edition matches the supported two-section template. */
type EssayGroup = {
  group_id: string
  section: string | null
  selected: boolean
  parts: { part_id: string; marks: number }[]
}

export function fitsEssayTemplate(groups: EssayGroup[]): boolean {
  if (
    !Array.isArray(groups) ||
    groups.length < 2 ||
    groups.length > 30 ||
    !groups.every(
      (group) =>
        !!group &&
        /^Q[1-9][0-9]?$/.test(group.group_id) &&
        (group.section === 'A' || group.section === 'B') &&
        typeof group.selected === 'boolean' &&
        Array.isArray(group.parts) &&
        group.parts.length === 1 &&
        group.parts[0]?.part_id === 'whole' &&
        group.parts[0]?.marks === 125
    ) ||
    new Set(groups.map((group) => group.group_id)).size !== groups.length
  )
    return false
  const selected = groups.filter((group) => group.selected)
  return (
    selected.length === 2 &&
    selected.some((group) => group.section === 'A') &&
    selected.some((group) => group.section === 'B')
  )
}
