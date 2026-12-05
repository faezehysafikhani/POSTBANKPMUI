/**
 * Which charter fields a backend read may overwrite. The charter page keeps its own copy of the project while it is edited; a read of the
 * project (after a save, after the sprints load) brings the backend's value for fields the charter also owns. A value the person typed and
 * has not saved must survive that read, and a value that was only read is never a change.
 */
export const edited = (current: unknown, saved: unknown): boolean => String(current ?? '') !== String(saved ?? '');

/** What to do with a charter field when the backend's value arrives: keep what the person typed, or follow the backend (and make it the saved value). */
export const followBackend = (current: unknown, saved: unknown): boolean => !edited(current, saved);
