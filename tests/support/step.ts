/** Run one named part of a longer test. A failure inside it names the step it happened in. */
export async function step(
  name: string,
  body: () => void | Promise<void>,
): Promise<void> {
  try {
    await body();
  } catch (error) {
    throw new Error(`step "${name}" failed`, { cause: error });
  }
}
