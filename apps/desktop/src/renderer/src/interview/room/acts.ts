/** A small thing a listening member does now and then: writes a note, adjusts the glasses. */
export type Act = {
  name: string
  member: string
  /** Notes are taken mostly while the candidate answers. */
  writes: boolean
}

const FIRST_S = 5
const LEAST_S = 7
const MOST_S = 21

/**
 * Decides who does something and when. One at a time, never the member who asks, at uneven moments, and nobody
 * twice in a row. `none` when nothing should begin now.
 */
export class Acting<A extends Act> {
  private nextAt: number | null = null
  private last: A | null = null

  constructor(
    private readonly acts: A[],
    private readonly random: () => number = Math.random
  ) {}

  /** Called for each picture while nobody does anything. `inView` leaves out members the camera does not show. */
  pick(now: number, speaker: string | null, inView: (member: string) => boolean): A | null {
    this.nextAt ??= now + FIRST_S + this.random() * 4
    if (now < this.nextAt) return null
    const free = this.acts.filter(
      (a) => a.member !== speaker && a.member !== this.last?.member && inView(a.member)
    )
    if (!free.length) {
      this.nextAt = now + 1 // it is time for one, so not a whole wait again
      return null
    }
    const weights = free.map((a) => (a.writes && !speaker ? 3 : 1))
    let at = this.random() * weights.reduce((sum, w) => sum + w, 0)
    const act = free.find((_, i) => (at -= weights[i]) < 0) ?? free[0]
    this.last = act
    this.nextAt = Infinity
    return act
  }

  /** The act is over. The next one comes after a quiet while of no fixed length. */
  rest(now: number): void {
    // Squared, so that short waits are usual and long ones come as well.
    this.nextAt = now + LEAST_S + this.random() ** 2 * (MOST_S - LEAST_S)
  }
}
