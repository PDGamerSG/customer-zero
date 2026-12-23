// The letters in the window: the newest is shown, older ones are on their way out.
export type Letter<T> = { key: number; id: string; content: T };

/** At most this many are kept, however fast someone clicks. */
const MAX_LETTERS = 4;

export function pushLetter<T>(stack: Letter<T>[], id: string, content: T): Letter<T>[] {
  const top = stack.at(-1);
  if (top?.id === id) return stack;
  const letter = { key: (top?.key ?? 0) + 1, id, content };
  return [...stack, letter].slice(-MAX_LETTERS);
}

/** Removes a letter that has left the window. The newest one always stays. */
export function dropLetter<T>(stack: Letter<T>[], key: number): Letter<T>[] {
  return stack.filter((letter) => letter.key !== key || letter === stack.at(-1));
}
