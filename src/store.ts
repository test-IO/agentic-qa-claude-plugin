import { randomBytes } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface Instance {
  name: string;
  url: string;
}

export interface Credentials {
  clientId: string;
  redirectUri: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}

export interface InstancesFile {
  default?: string;
  configured?: string;
  instances: Instance[];
}

export type CredentialsFile = Record<string, Credentials>;

export interface State {
  instances: InstancesFile;
  credentials: CredentialsFile;
}

const LOCK_WAIT_MS = 20_000;
const LOCK_STALE_MS = 30_000;
const LOCK_HEARTBEAT_MS = 5_000;
const RENAME_RETRIES = 5;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const blockFor = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const STATE_FILES = ["instances.json", "credentials.json"];

export const LEGACY_CONFIG_DIR = join(homedir(), ".testinator");

export function defaultConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.AGENTIC_QA_HOME;
  return configured && !configured.includes("${") ? configured : join(homedir(), ".agentic-qa");
}

export function moveLegacyState(dir: string, legacyDir: string = LEGACY_CONFIG_DIR): boolean {
  if (resolve(dir) === resolve(legacyDir)) return false;
  if (STATE_FILES.some((file) => existsSync(join(dir, file)))) return false;
  const present = STATE_FILES.filter((file) => existsSync(join(legacyDir, file)));
  if (present.length === 0) return false;

  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const file of present) {
    const from = join(legacyDir, file);
    const to = join(dir, file);
    try {
      renameSync(from, to);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") continue;
      if (code !== "EXDEV") throw error;
      copyFileSync(from, to);
      chmodSync(to, 0o600);
      rmSync(from, { force: true });
    }
  }
  if (readdirSync(legacyDir).length === 0) rmdirSync(legacyDir);
  return true;
}

export function addInstanceTo(file: InstancesFile, instance: Instance, makeDefault: boolean): void {
  const duplicate = file.instances.find((existing) => existing.url === instance.url && existing.name !== instance.name);
  if (duplicate) throw new Error(`${instance.url} is already saved as "${duplicate.name}"`);

  file.instances = [...file.instances.filter((existing) => existing.name !== instance.name), instance];
  if (makeDefault || !file.default || !file.instances.some((existing) => existing.name === file.default)) {
    file.default = instance.name;
  }
}

export class Store {
  private readonly pendingWarnings: string[] = [];

  constructor(readonly dir: string = defaultConfigDir()) {}

  instances(): Instance[] {
    return this.readInstances().instances;
  }

  find(name: string): Instance | undefined {
    return this.instances().find((instance) => instance.name === name);
  }

  findByUrl(url: string): Instance | undefined {
    return this.instances().find((instance) => instance.url === url);
  }

  defaultName(): string | undefined {
    const { default: name, instances } = this.readInstances();
    return instances.some((instance) => instance.name === name) ? name : instances[0]?.name;
  }

  configured(): string | undefined {
    return this.readInstances().configured;
  }

  credentials(url: string): Credentials | undefined {
    return this.readCredentials()[url];
  }

  takeWarnings(): string[] {
    return this.pendingWarnings.splice(0);
  }

  async update<T>(work: (state: State) => T | Promise<T>): Promise<T> {
    return this.withLock(async () => {
      const state: State = { instances: this.readInstances(), credentials: this.readCredentials() };
      const before = { instances: JSON.stringify(state.instances), credentials: JSON.stringify(state.credentials) };
      try {
        return await work(state);
      } finally {
        if (JSON.stringify(state.instances) !== before.instances) this.write("instances.json", state.instances);
        if (JSON.stringify(state.credentials) !== before.credentials) this.write("credentials.json", state.credentials);
      }
    });
  }

  add(instance: Instance, makeDefault: boolean): Promise<void> {
    return this.update((state) => addInstanceTo(state.instances, instance, makeDefault));
  }

  setDefault(name: string): Promise<void> {
    return this.update((state) => {
      state.instances.default = name;
    });
  }

  remove(name: string): Promise<Instance | undefined> {
    return this.update((state) => {
      const removed = state.instances.instances.find((instance) => instance.name === name);
      if (!removed) return undefined;

      state.instances.instances = state.instances.instances.filter((instance) => instance.name !== name);
      if (state.instances.default === name) state.instances.default = state.instances.instances[0]?.name;
      delete state.credentials[removed.url];
      return removed;
    });
  }

  saveCredentials(url: string, credentials: Credentials): Promise<void> {
    return this.update((state) => {
      state.credentials[url] = credentials;
    });
  }

  clearCredentials(url: string, onlyIfAccessToken?: string): Promise<void> {
    return this.update((state) => {
      const current = state.credentials[url];
      if (current && (onlyIfAccessToken === undefined || current.accessToken === onlyIfAccessToken)) delete state.credentials[url];
    });
  }

  expireCredentials(url: string, accessToken: string): Promise<void> {
    return this.update((state) => {
      const current = state.credentials[url];
      if (current?.accessToken === accessToken) state.credentials[url] = { ...current, expiresAt: 0 };
    });
  }

  private async withLock<T>(work: () => Promise<T>): Promise<T> {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const lock = join(this.dir, "state.lock");
    const owner = `${process.pid}:${randomBytes(8).toString("hex")}`;
    const deadline = Date.now() + LOCK_WAIT_MS;

    for (;;) {
      try {
        mkdirSync(lock);
        writeFileSync(join(lock, "owner"), owner);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (this.isStale(lock)) {
          this.breakLock(lock);
          continue;
        }
        if (Date.now() > deadline) throw new Error("Another Claude session is busy with the Agentic QA sign-in; try again in a moment");
        await sleep(50 + Math.random() * 100);
      }
    }

    const heartbeat = setInterval(() => {
      try {
        const now = new Date();
        utimesSync(lock, now, now);
      } catch {
        return;
      }
    }, LOCK_HEARTBEAT_MS);
    heartbeat.unref();

    try {
      return await work();
    } finally {
      clearInterval(heartbeat);
      if (this.lockOwner(lock) === owner) rmSync(lock, { recursive: true, force: true });
    }
  }

  private lockOwner(lock: string): string | undefined {
    try {
      return readFileSync(join(lock, "owner"), "utf8");
    } catch {
      return undefined;
    }
  }

  private isStale(lock: string): boolean {
    let age: number;
    try {
      age = Date.now() - statSync(lock).mtimeMs;
    } catch {
      return false;
    }
    if (age > LOCK_STALE_MS) return true;

    const pid = Number(this.lockOwner(lock)?.split(":")[0]);
    if (!pid || pid === process.pid) return false;
    try {
      process.kill(pid, 0);
      return false;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ESRCH";
    }
  }

  private breakLock(lock: string): void {
    const grave = `${lock}.stale-${randomBytes(4).toString("hex")}`;
    try {
      renameSync(lock, grave);
      rmSync(grave, { recursive: true, force: true });
    } catch {
      return;
    }
  }

  private readInstances(): InstancesFile {
    const file = this.read<Partial<InstancesFile>>("instances.json", {});
    return { default: file.default, configured: file.configured, instances: file.instances ?? [] };
  }

  private readCredentials(): CredentialsFile {
    return this.read<CredentialsFile>("credentials.json", {});
  }

  private read<T>(name: string, fallback: T): T {
    const path = join(this.dir, name);
    if (!existsSync(path)) return fallback;
    try {
      return JSON.parse(readFileSync(path, "utf8")) as T;
    } catch {
      const moved = `${path}.corrupt-${Date.now()}`;
      try {
        renameSync(path, moved);
        this.pendingWarnings.push(`${name} could not be read and was moved to ${moved}; what it held has to be added again.`);
      } catch {
        this.pendingWarnings.push(`${name} could not be read.`);
      }
      return fallback;
    }
  }

  private write(name: string, value: unknown): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const path = join(this.dir, name);
    const temp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
    chmodSync(temp, 0o600);

    for (let attempt = 0; ; attempt += 1) {
      try {
        renameSync(temp, path);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt >= RENAME_RETRIES || !["EPERM", "EBUSY", "EACCES"].includes(code ?? "")) {
          rmSync(temp, { force: true });
          throw error;
        }
        blockFor(50 * (attempt + 1));
      }
    }
  }
}
