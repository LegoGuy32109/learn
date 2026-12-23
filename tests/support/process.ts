// Child processes for tests: run one to completion and read what it printed.

export interface Finished {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  cwd?: string;
  /** Added to this process's environment, or the whole environment when `clearEnv` is set. */
  env?: Record<string, string>;
  clearEnv?: boolean;
}

export async function run(
  command: string,
  args: string[],
  options: RunOptions = {},
): Promise<Finished> {
  const child = Bun.spawn([command, ...args], {
    cwd: options.cwd,
    env: options.clearEnv ? options.env : { ...process.env, ...options.env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, stdout, stderr };
}

/**
 * The first lines of a script that must work with no network: every way out throws. The downloaded
 * validator runs under it, so a validator that reached for the network would fail its test.
 */
export const OFFLINE_PRELUDE = `
const offline = () => { throw new Error("this script must not use the network"); };
globalThis.fetch = offline;
globalThis.WebSocket = offline;
globalThis.XMLHttpRequest = offline;
Bun.connect = offline;
`;
