import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultConfigDir, moveLegacyState, Store, type Credentials } from "../src/store";

const credentials: Credentials = { clientId: "c", redirectUri: "http://127.0.0.1:53682/callback", accessToken: "a", refreshToken: "r", expiresAt: 1 };

describe("Store", () => {
  let dir: string;
  let store: Store;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "agentic-qa-"));
    store = new Store(dir);
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("starts empty", () => {
    expect(store.instances()).toEqual([]);
    expect(store.defaultName()).toBeUndefined();
  });

  it("makes the first instance the default and keeps it when another is added", async () => {
    await store.add({ name: "a", url: "https://a/mcp" }, false);
    await store.add({ name: "b", url: "https://b/mcp" }, false);
    expect(store.defaultName()).toBe("a");
  });

  it("moves the default when asked", async () => {
    await store.add({ name: "a", url: "https://a/mcp" }, false);
    await store.add({ name: "b", url: "https://b/mcp" }, true);
    expect(store.defaultName()).toBe("b");
    await store.setDefault("a");
    expect(store.defaultName()).toBe("a");
  });

  it("rejects the same URL under another name", async () => {
    await store.add({ name: "a", url: "https://a/mcp" }, false);
    await expect(store.add({ name: "b", url: "https://a/mcp" }, false)).rejects.toThrow('already saved as "a"');
  });

  it("finds an instance by URL", async () => {
    await store.add({ name: "a", url: "https://a/mcp" }, false);
    expect(store.findByUrl("https://a/mcp")?.name).toBe("a");
  });

  it("falls back to the first instance when the default was removed", async () => {
    await store.add({ name: "a", url: "https://a/mcp" }, false);
    await store.add({ name: "b", url: "https://b/mcp" }, true);
    await store.remove("b");
    expect(store.defaultName()).toBe("a");
  });

  it("removing an instance also removes its credentials", async () => {
    await store.add({ name: "a", url: "https://a/mcp" }, false);
    await store.saveCredentials("https://a/mcp", credentials);
    await store.remove("a");
    expect(store.credentials("https://a/mcp")).toBeUndefined();
  });

  it("returns undefined when removing an unknown name", async () => {
    expect(await store.remove("nope")).toBeUndefined();
  });

  it("stores credentials per URL in a file only the owner can read", async () => {
    await store.saveCredentials("https://a/mcp", credentials);
    expect(store.credentials("https://a/mcp")).toEqual(credentials);
    expect(statSync(join(dir, "credentials.json")).mode & 0o777).toBe(0o600);
  });

  describe("clearCredentials with a token", () => {
    beforeEach(() => store.saveCredentials("https://a/mcp", credentials));

    it("leaves credentials another session has replaced", async () => {
      await store.clearCredentials("https://a/mcp", "an-older-token");
      expect(store.credentials("https://a/mcp")).toEqual(credentials);
    });

    it("clears credentials holding that token", async () => {
      await store.clearCredentials("https://a/mcp", "a");
      expect(store.credentials("https://a/mcp")).toBeUndefined();
    });
  });

  describe("expireCredentials", () => {
    beforeEach(() => store.saveCredentials("https://a/mcp", { ...credentials, expiresAt: Date.now() + 60_000 }));

    it("expires the token that failed", async () => {
      await store.expireCredentials("https://a/mcp", "a");
      expect(store.credentials("https://a/mcp")?.expiresAt).toBe(0);
    });

    it("leaves a token another session just saved", async () => {
      await store.expireCredentials("https://a/mcp", "an-older-token");
      expect(store.credentials("https://a/mcp")?.expiresAt).toBeGreaterThan(Date.now());
    });
  });

  describe("the state lock", () => {
    it("lets one update at a time run", async () => {
      const events: string[] = [];
      const hold = (label: string) =>
        store.update(async () => {
          events.push(`${label} start`);
          await new Promise((resolve) => setTimeout(resolve, 50));
          events.push(`${label} end`);
        });
      await Promise.all([hold("a"), hold("b")]);
      expect(events).toEqual(["a start", "a end", "b start", "b end"]);
    });

    it("takes over a lock left behind long ago", async () => {
      const lock = join(dir, "state.lock");
      mkdirSync(lock);
      const minuteAgo = new Date(Date.now() - 60_000);
      utimesSync(lock, minuteAgo, minuteAgo);
      expect(await store.update(async () => "ran")).toBe("ran");
    });

    it("takes over a lock whose owner process is gone", async () => {
      const lock = join(dir, "state.lock");
      mkdirSync(lock);
      writeFileSync(join(lock, "owner"), "999999:gone");
      expect(await store.update(async () => "ran")).toBe("ran");
    });

    it("does not delete a lock another holder took over", async () => {
      const lock = join(dir, "state.lock");
      await store.update(async () => {
        writeFileSync(join(lock, "owner"), `${process.pid}:someone-else`);
      });
      expect(existsSync(lock)).toBe(true);
    });

    it("writes changes made before the work failed", async () => {
      await store
        .update((state) => {
          state.credentials["https://a/mcp"] = credentials;
          throw new Error("boom");
        })
        .catch(() => undefined);
      expect(store.credentials("https://a/mcp")).toEqual(credentials);
    });
  });

  describe("a corrupt file", () => {
    beforeEach(() => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "instances.json"), "{not json");
    });

    it("reads as empty", () => {
      expect(store.instances()).toEqual([]);
    });

    it("is moved aside rather than overwritten", () => {
      store.instances();
      expect(readdirSync(dir).some((name) => name.startsWith("instances.json.corrupt-"))).toBe(true);
    });

    it("is reported once", () => {
      store.instances();
      expect(store.takeWarnings()).toHaveLength(1);
    });
  });
});

describe("defaultConfigDir", () => {
  it("uses AGENTIC_QA_HOME", () => {
    expect(defaultConfigDir({ AGENTIC_QA_HOME: "/data/agentic-qa" })).toBe("/data/agentic-qa");
  });

  it("falls back to ~/.agentic-qa when the plugin data folder was not substituted", () => {
    expect(defaultConfigDir({ AGENTIC_QA_HOME: "${CLAUDE_PLUGIN_DATA}" })).toBe(join(homedir(), ".agentic-qa"));
  });
});

describe("moveLegacyState", () => {
  let root: string;
  let legacy: string;
  let target: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "agentic-qa-move-"));
    legacy = join(root, ".testinator");
    target = join(root, "data");
    mkdirSync(legacy);
    writeFileSync(join(legacy, "instances.json"), JSON.stringify({ default: "a", instances: [{ name: "a", url: "https://a/mcp" }] }));
    writeFileSync(join(legacy, "credentials.json"), JSON.stringify({ "https://a/mcp": credentials }));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("moves the saved instances and sign-ins into the new folder", () => {
    moveLegacyState(target, legacy);
    expect({ instances: new Store(target).instances(), signedIn: Boolean(new Store(target).credentials("https://a/mcp")) }).toEqual({
      instances: [{ name: "a", url: "https://a/mcp" }],
      signedIn: true,
    });
  });

  it("removes the emptied old folder", () => {
    moveLegacyState(target, legacy);
    expect(existsSync(legacy)).toBe(false);
  });

  it("leaves the old folder alone when the new one already has state", () => {
    mkdirSync(target);
    writeFileSync(join(target, "instances.json"), JSON.stringify({ instances: [] }));
    expect({ moved: moveLegacyState(target, legacy), kept: existsSync(join(legacy, "credentials.json")) }).toEqual({ moved: false, kept: true });
  });
});
