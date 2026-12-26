/** A transcript the owner sent from the Focus Browser to Mains. Kept in memory only, until it is opened. */
export type OpenedTalk = { text: string; title: string; source: string; link: string }

let waiting: OpenedTalk | null = null

export const handOver = (talk: OpenedTalk | null): void => {
  waiting = talk
}
export const waitingTalk = (): OpenedTalk | null => waiting
