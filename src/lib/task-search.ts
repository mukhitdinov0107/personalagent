/*
 * What a task search matches, in one place for both readers: the Tasks page filters the rows it
 * has with it (tasks/_components/views), and the data API filters finished tasks with it before
 * sending them (lib/data-query ?q=), so a search no longer downloads every done task to find three.
 * A task matches when every word of the query is in its title, project name, course code or course
 * name, ignoring case.
 */

/** The words a search looks for, lowercased. */
export const searchWords = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);

/** A task's searchable text: its title, project name, course code and course name, as given. */
export const searchText = (parts: readonly (string | null | undefined)[]): string => parts.filter(Boolean).join(" ");

/** Whether `text` holds every word. "csc263" finds "CSC 263": spaces in the text don't count. */
export function holdsWords(text: string, words: readonly string[]): boolean {
  const lower = text.toLowerCase();
  const tight = lower.replace(/\s+/g, "");
  return words.every((w) => lower.includes(w) || tight.includes(w));
}
