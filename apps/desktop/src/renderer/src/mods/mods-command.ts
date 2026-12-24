/** Slash-prefixed owner input stays local, including unknown commands. */
export const isLocalCommand = (text: string): boolean => text.trimStart().startsWith('/')
