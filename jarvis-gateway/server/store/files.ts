import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Where the gateway keeps its settings and secrets; JARVIS_DATA_DIR moves it (tests use it). */
export function dataDir(env: Record<string, string | undefined> = process.env): string {
  return env.JARVIS_DATA_DIR?.trim() || path.join(os.homedir(), "Library", "Application Support", "Jarvis");
}

export async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Written whole to a temporary file and renamed, so a crash never leaves half a file;
 * readable by this user only. */
export async function writePrivate(file: string, data: string | Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, data, { mode: 0o600 });
  await rename(temp, file);
}

/** Runs writes one at a time, in order. */
export class Serial {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.tail.then(job, job);
    this.tail = next.catch(() => {});
    return next;
  }
}

const serials = new Map<string, Serial>();

/** The one Serial for a file, so every writer that merges into it takes its turn. */
export function serialFor(file: string): Serial {
  const key = path.resolve(file);
  let serial = serials.get(key);
  if (!serial) serials.set(key, serial = new Serial());
  return serial;
}
