/** Takes the next answer; the last one repeats. */
export function nextAnswer<T>(queue: T[]): T {
  const answer = queue.length > 1 ? queue.shift() : queue[0];
  if (answer === undefined) throw new Error("The fake has no answer set");
  return answer;
}
