export interface Closable {
  close(): Promise<unknown>;
}

/**
 * Closes resources in order. Put the Worker first: Worker.close() waits for in-flight
 * jobs to finish, then the queue/Redis connections can be closed safely.
 * Errors are collected so one failing close does not leave the rest open.
 */
export async function closeInOrder(resources: Closable[]): Promise<Error[]> {
  const errors: Error[] = [];
  for (const r of resources) {
    try {
      await r.close();
    } catch (err) {
      errors.push(err instanceof Error ? err : new Error(String(err)));
    }
  }
  return errors;
}
