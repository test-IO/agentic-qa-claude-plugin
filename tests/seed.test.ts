import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configuredUrl, seedConfiguredInstance } from "../src/seed";
import { Store } from "../src/store";

describe("configuredUrl", () => {
  it("reads AGENTIC_QA_URL", () => {
    expect(configuredUrl({ AGENTIC_QA_URL: " https://mcp.example.com/mcp " })).toBe("https://mcp.example.com/mcp");
  });

  it("falls back to the Claude Code plugin option", () => {
    expect(configuredUrl({ CLAUDE_PLUGIN_OPTION_MCP_URL: "https://mcp.example.com/mcp" })).toBe("https://mcp.example.com/mcp");
  });

  it("ignores an unfilled placeholder", () => {
    expect(configuredUrl({ AGENTIC_QA_URL: "${user_config.mcp_url}" })).toBeUndefined();
  });

  it("ignores an empty value", () => {
    expect(configuredUrl({ AGENTIC_QA_URL: "  " })).toBeUndefined();
  });
});

describe("seedConfiguredInstance", () => {
  let dir: string;
  let store: Store;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "agentic-qa-"));
    store = new Store(dir);
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  describe("when a URL is configured and not saved yet", () => {
    it("saves it under a name derived from the URL", async () => {
      await seedConfiguredInstance(store, { AGENTIC_QA_URL: "mcp-acme.example.com" });
      expect(store.instances()).toEqual([{ name: "acme", url: "https://mcp-acme.example.com/mcp" }]);
    });

    it("makes it the default when it is the first one", async () => {
      await seedConfiguredInstance(store, { AGENTIC_QA_URL: "mcp-acme.example.com" });
      expect(store.defaultName()).toBe("acme");
    });
  });

  describe("when the user removed the configured instance", () => {
    beforeEach(async () => {
      await seedConfiguredInstance(store, { AGENTIC_QA_URL: "mcp-acme.example.com" });
      await store.remove("acme");
    });

    it("does not add it again on the next start", async () => {
      await seedConfiguredInstance(store, { AGENTIC_QA_URL: "mcp-acme.example.com" });
      expect(store.instances()).toEqual([]);
    });
  });

  describe("when the configured URL changes", () => {
    beforeEach(async () => {
      await seedConfiguredInstance(store, { AGENTIC_QA_URL: "mcp-typo.example.com" });
      await store.add({ name: "other", url: "https://mcp-other.example.com/mcp" }, false);
    });

    it("replaces the instance the old setting added", async () => {
      await seedConfiguredInstance(store, { AGENTIC_QA_URL: "mcp-acme.example.com" });
      expect(store.instances().map((instance) => instance.url)).toEqual([
        "https://mcp-acme.example.com/mcp",
        "https://mcp-other.example.com/mcp",
      ]);
    });

    it("keeps it the default", async () => {
      await seedConfiguredInstance(store, { AGENTIC_QA_URL: "mcp-acme.example.com" });
      expect(store.defaultName()).toBe("acme");
    });
  });

  describe("when the configured URL is already saved", () => {
    beforeEach(() => store.add({ name: "mine", url: "https://mcp-acme.example.com/mcp" }, false));

    it("leaves the saved instances alone", async () => {
      await seedConfiguredInstance(store, { AGENTIC_QA_URL: "https://mcp-acme.example.com/mcp" });
      expect(store.instances()).toEqual([{ name: "mine", url: "https://mcp-acme.example.com/mcp" }]);
    });
  });

  describe("when another instance is already the default", () => {
    beforeEach(() => store.add({ name: "first", url: "https://mcp-first.example.com/mcp" }, false));

    it("keeps that default", async () => {
      await seedConfiguredInstance(store, { AGENTIC_QA_URL: "mcp-acme.example.com" });
      expect(store.defaultName()).toBe("first");
    });
  });

  describe("when the configured URL is not valid", () => {
    it("reports why", async () => {
      expect(await seedConfiguredInstance(store, { AGENTIC_QA_URL: "http://mcp.example.com" })).toEqual({
        error: "The MCP URL must start with https://",
      });
    });

    it("saves nothing", async () => {
      await seedConfiguredInstance(store, { AGENTIC_QA_URL: "http://mcp.example.com" });
      expect(store.instances()).toEqual([]);
    });
  });
});
