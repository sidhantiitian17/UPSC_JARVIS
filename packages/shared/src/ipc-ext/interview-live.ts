/** The microphone of the live interview. The connection to the interviewer lives in the local service. */
export type InterviewLiveApi = {
  /** Allow the microphone for a few seconds after the owner's press. False when this window may not. */
  allowMic: () => Promise<boolean>
  /** The interview is over: stop watching the window. */
  release: () => Promise<void>
  /** The window was hidden or minimised, or the PC was locked or went to sleep. */
  onAway: (listener: () => void) => () => void
}

declare module './index' {
  interface IpcExtensions {
    'interview-live': InterviewLiveApi
  }
}
