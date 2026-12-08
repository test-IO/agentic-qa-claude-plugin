import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { importLegacyData, legacyDir } from "../src/legacy";
import { seedConfiguredInstance } from "../src/seed";
import { Store, type Credentials } from "../src/store";

const signIn = (accessToken: string): Credentials => ({
  issuer: "https://auth.example.com",
  clientId: "agentic-qa-plugin",
  redirectUri: "http://127.0.0.1:53682/callback",
  accessToken,
  refreshToken: `refresh-${accessToken}`,
  expiresAt: 1,
});

describe("legacyDir", () => {
  it("ignores a data folder Claude did not fill in", () => {
    expect(legacyDir({ AGENTIC_QA_LEGACY_HOME: "${CLAUDE_PLUGIN_DATA}" })).toBeUndefined();
  });

  it("ignores an empty value", () => {
    expect(legacyDir({ AGENTIC_QA_LEGACY_HOME: " " })).toBeUndefined();
  });
});

describe("importLegacyData", () => {
  let root: string;
  let old: string;
  let store: Store;
  const env = () => ({ AGENTIC_QA_LEGACY_HOME: old });

  const saveOld = (instances: { name: string; url: string }[], extra: Record<string, unknown> = {}) => {
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, "instances.json"), JSON.stringify({ default: instances[0]?.name, instances, ...extra }));
    writeFileSync(join(old, "credentials.json"), JSON.stringify(Object.fromEntries(instances.map(({ name, url }) => [url, signIn(name)]))));
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "agentic-qa-"));
    old = join(root, "plugin-data");
    store = new Store(join(root, "home"));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  describe("when the old folder holds installations and nothing is saved yet", () => {
    beforeEach(() => saveOld([{ name: "acme", url: "https://mcp-acme.example.com/mcp" }, { name: "beta", url: "https://mcp-beta.example.com/mcp" }], { default: "beta" }));

    it("moves them, their sign-ins and the default", async () => {
      await importLegacyData(store, env());
      expect({ instances: store.instances().map(({ name }) => name), default: store.defaultName(), token: store.credentials("https://mcp-beta.example.com/mcp")?.accessToken }).toEqual({
        instances: ["acme", "beta"],
        default: "beta",
        token: "beta",
      });
    });

    it("names what it moved", async () => {
      expect(await importLegacyData(store, env())).toEqual(["acme", "beta"]);
    });

    it("deletes the old files, so a later start does not move them again", async () => {
      await importLegacyData(store, env());
      expect([existsSync(join(old, "instances.json")), existsSync(join(old, "credentials.json"))]).toEqual([false, false]);
    });
  });

  describe("when an installation is already saved", () => {
    beforeEach(async () => {
      await store.add({ name: "acme", url: "https://mcp-acme.example.com/mcp" }, true);
      await store.saveCredentials("https://mcp-acme.example.com/mcp", signIn("current"));
      saveOld([{ name: "acme", url: "https://mcp-acme.example.com/mcp" }, { name: "acme-old", url: "https://mcp-other.example.com/mcp" }]);
    });

    it("keeps the saved sign-in", async () => {
      await importLegacyData(store, env());
      expect(store.credentials("https://mcp-acme.example.com/mcp")?.accessToken).toBe("current");
    });

    it("keeps the saved default", async () => {
      await importLegacyData(store, env());
      expect(store.defaultName()).toBe("acme");
    });

    it("adds only the others", async () => {
      expect(await importLegacyData(store, env())).toEqual(["acme-old"]);
    });
  });

  describe("when another installation already has the old name", () => {
    beforeEach(async () => {
      await store.add({ name: "acme", url: "https://mcp-new.example.com/mcp" }, true);
      saveOld([{ name: "acme", url: "https://mcp-acme.example.com/mcp" }]);
    });

    it("saves it under a free name", async () => {
      await importLegacyData(store, env());
      expect(store.findByUrl("https://mcp-acme.example.com/mcp")?.name).toBe("acme-2");
    });
  });

  describe("when the user removed the installation configured at install", () => {
    beforeEach(() => saveOld([], { configured: "https://mcp-acme.example.com/mcp" }));

    it("keeps it removed", async () => {
      await importLegacyData(store, env());
      await seedConfiguredInstance(store, { AGENTIC_QA_URL: "https://mcp-acme.example.com/mcp" });
      expect(store.instances()).toEqual([]);
    });

    it("deletes the old files", async () => {
      await importLegacyData(store, env());
      expect(existsSync(join(old, "instances.json"))).toBe(false);
    });
  });

  describe("when the old folder is the store's own", () => {
    beforeEach(() => {
      old = store.dir;
      saveOld([{ name: "acme", url: "https://mcp-acme.example.com/mcp" }]);
    });

    it("keeps everything", async () => {
      await importLegacyData(store, env());
      expect(store.instances()).toEqual([{ name: "acme", url: "https://mcp-acme.example.com/mcp" }]);
    });
  });
});
