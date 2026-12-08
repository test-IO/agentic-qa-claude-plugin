import { execSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startFakeInstallation, type FakeInstallation } from "./fake-installation";

const ROOT = join(__dirname, "..");
const SERVER = join(ROOT, "plugins", "agentic-qa", "dist", "launch.cjs");

interface Session {
  client: Client;
  close: () => Promise<void>;
}

const textOf = (result: unknown): string => ((result as { content: { text: string }[] }).content[0]?.text ?? "");

describe("the MCP server", () => {
  let fake: FakeInstallation;
  let other: FakeInstallation;
  let home: string;
  let bin: string;
  let opened: string;
  let sessions: Session[];

  beforeAll(() => {
    execSync("node build.mjs", { cwd: ROOT });
  });

  beforeEach(async () => {
    fake = await startFakeInstallation();
    other = await startFakeInstallation();
    home = mkdtempSync(join(tmpdir(), "agentic-qa-home-"));
    bin = mkdtempSync(join(tmpdir(), "agentic-qa-bin-"));
    opened = join(bin, "opened.txt");
    for (const command of ["open", "xdg-open"]) {
      writeFileSync(join(bin, command), `#!/bin/sh\necho "$1" > "${opened}"\n`);
      chmodSync(join(bin, command), 0o755);
    }
    sessions = [];
  });

  afterEach(async () => {
    for (const session of sessions) await session.close().catch(() => undefined);
    await fake.close();
    await other.close();
    rmSync(home, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  });

  const environment = (extra: Record<string, string> = {}): Record<string, string> => ({
    ...(process.env as Record<string, string>),
    PATH: `${bin}:${process.env.PATH}`,
    HOME: home,
    AGENTIC_QA_HOME: join(home, "data"),
    ...extra,
  });

  const connect = async (extra: Record<string, string> = {}): Promise<Client> => {
    const transport = new StdioClientTransport({ command: "node", args: [SERVER], env: environment(extra), stderr: "ignore" });
    const client = new Client({ name: "claude-code", version: "test" });
    await client.connect(transport);
    sessions.push({ client, close: () => client.close() });
    return client;
  };

  const call = async (client: Client, name: string, args: Record<string, unknown> = {}): Promise<string> =>
    textOf(await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 }));

  const saveSignedIn = (instances: { name: string; url: string }[]) => {
    mkdirSync(join(home, "data"), { recursive: true });
    writeFileSync(join(home, "data", "instances.json"), JSON.stringify({ default: instances[0].name, instances }));
    const credentials = Object.fromEntries(
      instances.map(({ url }) => [
        url,
        { issuer: new URL(url).origin, clientId: "client-1", redirectUri: "http://127.0.0.1:53682/callback", accessToken: "access-1", refreshToken: "refresh-1", expiresAt: Date.now() + 3_600_000 },
      ]),
    );
    writeFileSync(join(home, "data", "credentials.json"), JSON.stringify(credentials));
  };

  const finishInBrowser = async (authorizeUrl: string): Promise<Response> => {
    const authorize = new URL(authorizeUrl);
    const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
    callback.search = new URLSearchParams({ code: "code-1", state: authorize.searchParams.get("state") ?? "" }).toString();
    return fetch(callback);
  };

  const waitForBrowser = async (): Promise<string> => {
    for (let attempt = 0; attempt < 50 && !existsSync(opened); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    return readFileSync(opened, "utf8").trim();
  };

  describe("when the active installation stops answering", () => {
    beforeEach(() => {
      saveSignedIn([{ name: "fake", url: fake.mcpUrl }]);
      fake.hangMcp = true;
    });

    it("still lists the management tools within a few seconds", async () => {
      const client = await connect();
      const started = Date.now();
      const { tools } = await client.listTools();
      expect({ names: tools.map((tool) => tool.name).slice(0, 1), fast: Date.now() - started < 6_000 }).toEqual({
        names: ["list_instances"],
        fast: true,
      });
    });
  });

  describe("when the active installation answers", () => {
    beforeEach(() => saveSignedIn([{ name: "fake", url: fake.mcpUrl }]));

    it("lists its tools after the management tools", async () => {
      const client = await connect();
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toContain("list_projects");
    });

    it("passes on only the tool fields Claude needs, without the installation's _meta", async () => {
      fake.tools = [{ name: "list_projects", description: "List projects", inputSchema: { type: "object" }, _meta: { "anthropic/alwaysLoad": true } }];
      const client = await connect();
      const { tools } = await client.listTools();
      expect(tools.find((tool) => tool.name === "list_projects")?._meta).toBeUndefined();
    });

    it("asks Claude Code to load only the management tools upfront", async () => {
      const client = await connect();
      const { tools } = await client.listTools();
      const upfront = tools.filter((tool) => tool._meta?.["anthropic/alwaysLoad"] === true).map((tool) => tool.name);
      expect(upfront).toEqual(["list_instances", "add_instance", "use_instance", "remove_instance", "sign_in", "sign_out"]);
    });

    it("switches to a URL that is already saved without a new sign-in", async () => {
      const client = await connect();
      await call(client, "add_instance", { url: fake.mcpUrl });
      expect(existsSync(opened)).toBe(false);
    });
  });

  describe("when the browser comes back from sign-in", () => {
    it("shows the signed-in page with the logo", async () => {
      const client = await connect();
      const adding = call(client, "add_instance", { url: fake.mcpUrl, name: "fake" });
      const page = await finishInBrowser(await waitForBrowser());
      await adding;
      expect({ status: page.status, logo: (await page.text()).includes('src="data:image/png;base64,') }).toEqual({ status: 200, logo: true });
    });
  });

  describe("when the user removes the instance configured at install", () => {
    it("stays removed on the next start", async () => {
      const first = await connect({ AGENTIC_QA_URL: fake.mcpUrl });
      const name = (await call(first, "list_instances")).split(/\s+/)[0];
      await call(first, "remove_instance", { name });
      await first.close();

      const second = await connect({ AGENTIC_QA_URL: fake.mcpUrl });
      expect(await call(second, "list_instances")).toContain("No instances saved");
    });
  });

  describe("when a URL in the plugin settings is not valid", () => {
    it("says so in list_instances", async () => {
      const client = await connect({ AGENTIC_QA_URL: "http://mcp.example.com/mcp" });
      expect(await call(client, "list_instances")).toContain("The Server URL in the plugin settings was not used");
    });
  });

  describe("when a slow sign-in finishes after the user switched", () => {
    beforeEach(() => saveSignedIn([{ name: "other", url: other.mcpUrl }]));

    it("saves the new instance but keeps the one the user chose", async () => {
      const client = await connect();
      const pending = await call(client, "add_instance", { url: fake.mcpUrl, name: "slow" });
      expect(pending).toContain("A browser window was opened");

      await call(client, "use_instance", { name: "other" });
      await finishInBrowser(readFileSync(opened, "utf8").trim());

      let listing = "";
      for (let attempt = 0; attempt < 50 && !/^slow\s+\S+\s+signed in/m.test(listing); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        listing = await call(client, "list_instances");
      }
      expect({ saved: /^slow\s+\S+\s+signed in/m.test(listing), stillActive: /^other\s+\S+\s+default, active/m.test(listing) }).toEqual({
        saved: true,
        stillActive: true,
      });
    }, 90_000);
  });

  describe("when an older version saved installations in the plugin's data folder", () => {
    beforeEach(() => {
      mkdirSync(join(home, "plugin-data"), { recursive: true });
      writeFileSync(join(home, "plugin-data", "instances.json"), JSON.stringify({ default: "fake", instances: [{ name: "fake", url: fake.mcpUrl }] }));
    });

    it("moves them to the saved folder and says so", async () => {
      const client = await connect({ AGENTIC_QA_LEGACY_HOME: join(home, "plugin-data") });
      const listing = await call(client, "list_instances");
      expect({
        moved: listing.includes(`Moved fake from the plugin's data folder to ${join(home, "data")}`),
        listed: /^fake\s+\S+\s+default, active/m.test(listing),
        folder: listing.endsWith(`Saved in ${join(home, "data")}`),
      }).toEqual({ moved: true, listed: true, folder: true });
    });

    it("finds them in a later session that gets a new data folder", async () => {
      const first = await connect({ AGENTIC_QA_LEGACY_HOME: join(home, "plugin-data") });
      await call(first, "list_instances");
      await first.close();

      const second = await connect({ AGENTIC_QA_LEGACY_HOME: join(home, "another-session") });
      expect(await call(second, "list_instances")).toMatch(/^fake\s+\S+\s+default, active/m);
    });
  });

  describe("when Claude closes the connection during a sign-in", () => {
    beforeEach(() => {
      mkdirSync(join(home, "data"), { recursive: true });
      writeFileSync(join(home, "data", "instances.json"), JSON.stringify({ default: "fake", instances: [{ name: "fake", url: fake.mcpUrl }] }));
    });

    it("exits instead of holding the sign-in port", async () => {
      const child = spawn("node", [SERVER], { env: environment(), stdio: ["pipe", "pipe", "ignore"] });
      const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
      send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } } });
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "sign_in", arguments: {} } });

      for (let attempt = 0; attempt < 50 && !existsSync(opened); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 100));
      const exited = new Promise<boolean>((resolve) => {
        child.on("exit", () => resolve(true));
        setTimeout(() => resolve(false), 3_000);
      });
      child.stdin.end();
      expect(await exited).toBe(true);
    });
  });

  describe("when the user signs out", () => {
    beforeEach(() =>
      saveSignedIn([
        { name: "fake", url: fake.mcpUrl },
        { name: "other", url: other.mcpUrl },
      ]),
    );

    it("revokes the sign-in at every installation", async () => {
      const client = await connect();
      await call(client, "sign_out");
      expect([fake.revocations.length, other.revocations.length]).toEqual([1, 1]);
    });

    it("deletes the sign-ins but keeps the saved URLs", async () => {
      const client = await connect();
      await call(client, "sign_out");
      const saved = {
        credentials: JSON.parse(readFileSync(join(home, "data", "credentials.json"), "utf8")),
        instances: JSON.parse(readFileSync(join(home, "data", "instances.json"), "utf8")).instances.length,
      };
      expect(saved).toEqual({ credentials: {}, instances: 2 });
    });

    it("signs out of only the named instance", async () => {
      const client = await connect();
      await call(client, "sign_out", { name: "other" });
      expect([fake.revocations.length, other.revocations.length]).toEqual([0, 1]);
    });
  });
});
