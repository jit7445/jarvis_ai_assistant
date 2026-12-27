import { execFile } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { rename } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { readJson, Serial, writePrivate } from "./files.ts";

const run = promisify(execFile);

export interface KeySource { key(): Promise<Buffer> }

export class SecretStoreError extends Error {}

const SERVICE = "Jarvis";
const ACCOUNT = "gateway-secrets-key";
// `security` exits with this when the item does not exist.
const NOT_FOUND = 44;

/** The 32-byte key that encrypts secrets.enc, kept in the login Keychain and created on first use. */
export class KeychainKey implements KeySource {
  private cached: Buffer | null = null;

  async key(): Promise<Buffer> {
    if (this.cached) return this.cached;
    try {
      const { stdout } = await run("security", ["find-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w"]);
      this.cached = Buffer.from(stdout.trim(), "hex");
    } catch (error) {
      if ((error as { code?: number }).code !== NOT_FOUND) {
        throw new SecretStoreError("The macOS Keychain is not available, so keys cannot be stored.");
      }
      const fresh = randomBytes(32);
      // Briefly in this process's arguments: visible only to this user, who can read the Keychain anyway.
      await run("security", ["add-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w", fresh.toString("hex"), "-U"]);
      this.cached = fresh;
    }
    if (this.cached.length !== 32) throw new SecretStoreError("The Keychain item for Jarvis is damaged.");
    return this.cached;
  }
}

/** The file is there but this Mac's key no longer opens it. */
class Unreadable extends SecretStoreError {}

interface Sealed { v: 1; iv: string; tag: string; data: string }

/** API keys, encrypted with AES-256-GCM. They are handed to provider clients and never sent to
 * the browser; the browser only ever sees whether one is set and its last four characters. */
export class SecretStore {
  private file: string;
  private serial = new Serial();

  constructor(dir: string, private keys: KeySource = new KeychainKey()) {
    this.file = path.join(dir, "secrets.enc");
  }

  private async load(): Promise<Record<string, string>> {
    const sealed = await readJson<Sealed>(this.file);
    if (!sealed) return {};
    try {
      const decipher = createDecipheriv("aes-256-gcm", await this.keys.key(), Buffer.from(sealed.iv, "base64"));
      decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
      const plain = Buffer.concat([decipher.update(Buffer.from(sealed.data, "base64")), decipher.final()]);
      return JSON.parse(plain.toString("utf8"));
    } catch (error) {
      if (error instanceof SecretStoreError) throw error;
      throw new Unreadable("Stored keys could not be decrypted; add them again on the Models page.");
    }
  }

  /** For a write: an unreadable store is set aside, not kept, or no new key could ever be saved. */
  private async loadForWrite(): Promise<Record<string, string>> {
    try {
      return await this.load();
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      await rename(this.file, `${this.file}.unreadable-${Date.now()}`);
      return {};
    }
  }

  private async save(values: Record<string, string>): Promise<void> {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", await this.keys.key(), iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(values), "utf8"), cipher.final()]);
    const sealed: Sealed = { v: 1, iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"),
                             data: data.toString("base64") };
    await writePrivate(this.file, JSON.stringify(sealed));
  }

  async get(id: string): Promise<string | undefined> {
    return (await this.load())[id];
  }

  async set(id: string, value: string): Promise<void> {
    await this.serial.run(async () => this.save({ ...(await this.loadForWrite()), [id]: value }));
  }

  async remove(id: string): Promise<void> {
    await this.serial.run(async () => {
      const values = await this.loadForWrite();
      if (!(id in values)) return;
      delete values[id];
      await this.save(values);
    });
  }

  /** What the page may show about a key. */
  static hint(value: string | undefined): string | null {
    return value ? `…${value.slice(-4)}` : null;
  }
}
