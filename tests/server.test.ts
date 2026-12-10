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
const allTextOf = (result: unknown): string[] => (result as { content: { text: string }[] }).content.map((item) => item.text);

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
    writeFileSync(join(home, "data", "instances.json"), JSON.stringify({ instances }));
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

  describe("when the installation stops answering", () => {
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

  describe("when one installation is saved and answers", () => {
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
      expect(upfront).toEqual(["list_instances", "add_instance", "remove_instance", "sign_in", "sign_out"]);
    });

    it("does not sign in again when its URL is added again", async () => {
      const client = await connect();
      await call(client, "add_instance", { url: fake.mcpUrl });
      expect(existsSync(opened)).toBe(false);
    });

    it("requires instance, naming it as the only choice", async () => {
      const client = await connect();
      const { tools } = await client.listTools();
      const schema = tools.find((tool) => tool.name === "list_projects")?.inputSchema as { properties: Record<string, { enum: string[] }>; required?: string[] };
      expect({ names: schema.properties.instance.enum, required: schema.required }).toEqual({ names: ["fake"], required: ["instance"] });
    });

    it("keeps the installation's own tool description", async () => {
      const client = await connect();
      const { tools } = await client.listTools();
      expect(tools.find((tool) => tool.name === "list_projects")?.description).toEqual("List projects");
    });

    it("runs a tool there without passing instance on", async () => {
      const client = await connect();
      await call(client, "list_projects", { instance: "fake", page: 2 });
      expect(fake.calls).toEqual([{ name: "list_projects", arguments: { page: 2 } }]);
    });

    it("names the only installation when instance is missing", async () => {
      const client = await connect();
      const result = await client.callTool({ name: "list_projects", arguments: {} });
      expect({ error: result.isError, text: textOf(result), calls: fake.calls.length }).toEqual({
        error: true,
        text: 'list_projects needs instance. Call it again with instance "fake", the only saved installation.',
        calls: 0,
      });
    });

    it("ends the result with the installation it came from", async () => {
      const client = await connect();
      const result = await client.callTool({ name: "list_projects", arguments: { instance: "fake" } });
      expect(allTextOf(result)).toEqual(["ok", `From Agentic QA "fake" (${new URL(fake.mcpUrl).host})`]);
    });
  });

  describe("when several installations are saved", () => {
    beforeEach(() =>
      saveSignedIn([
        { name: "prod", url: fake.mcpUrl },
        { name: "staging", url: other.mcpUrl },
      ]),
    );

    it("lists each tool once, requiring instance from the saved names", async () => {
      const client = await connect();
      const { tools } = await client.listTools();
      const matching = tools.filter((tool) => tool.name === "list_projects");
      const schema = matching[0]?.inputSchema as { properties: Record<string, { enum: string[] }>; required?: string[] };
      expect({ count: matching.length, names: schema.properties.instance.enum, required: schema.required }).toEqual({
        count: 1,
        names: ["prod", "staging"],
        required: ["instance"],
      });
    });

    it("tells Claude in each tool and its instance argument to ask which installation unless the user named one", async () => {
      const client = await connect();
      const { tools } = await client.listTools();
      const tool = tools.find((listed) => listed.name === "list_projects");
      const instance = (tool?.inputSchema as { properties: Record<string, { description: string }> }).properties.instance;
      const rule =
        "Several Agentic QA installations are saved (prod, staging). Never choose one yourself, not even the first or the likeliest: " +
        "unless the user named one in this conversation, ask them which before calling this tool.";
      expect({ tool: tool?.description, instance: instance.description }).toEqual({
        tool: `${rule}\n\nList projects`,
        instance: `The installation the user named in this conversation. ${rule}`,
      });
    });

    it("runs the tool on the named installation without passing instance on", async () => {
      const client = await connect();
      await call(client, "list_projects", { instance: "staging", page: 1 });
      expect({ prod: fake.calls, staging: other.calls }).toEqual({ prod: [], staging: [{ name: "list_projects", arguments: { page: 1 } }] });
    });

    it("asks which installation when instance is missing", async () => {
      const client = await connect();
      const result = await client.callTool({ name: "list_projects", arguments: {} });
      expect({ error: result.isError, text: textOf(result), calls: fake.calls.length + other.calls.length }).toEqual({
        error: true,
        text: expect.stringContaining("Several installations are saved (prod, staging) and list_projects did not say which"),
        calls: 0,
      });
    });

    it("rejects a name that is not saved", async () => {
      const client = await connect();
      const result = await client.callTool({ name: "list_projects", arguments: { instance: "qa" } });
      expect({ error: result.isError, text: textOf(result) }).toEqual({ error: true, text: 'No instance named "qa" (saved: prod, staging)' });
    });

    it("lets two sessions work on different installations at the same time", async () => {
      const [first, second] = await Promise.all([connect(), connect()]);
      const [onProd, onStaging] = await Promise.all([
        first.callTool({ name: "list_projects", arguments: { instance: "prod" } }),
        second.callTool({ name: "list_projects", arguments: { instance: "staging" } }),
      ]);
      expect({ prod: allTextOf(onProd).at(-1), staging: allTextOf(onStaging).at(-1), calls: [fake.calls.length, other.calls.length] }).toEqual({
        prod: `From Agentic QA "prod" (${new URL(fake.mcpUrl).host})`,
        staging: `From Agentic QA "staging" (${new URL(other.mcpUrl).host})`,
        calls: [1, 1],
      });
    });

    it("says which name to pass in list_instances", async () => {
      const client = await connect();
      expect(await call(client, "list_instances")).toContain("Pass the name the user chose in this conversation as instance");
    });

    it("asks for a name in sign_in", async () => {
      const client = await connect();
      const result = await client.callTool({ name: "sign_in", arguments: {} });
      expect({ error: result.isError, text: textOf(result), opened: existsSync(opened) }).toEqual({
        error: true,
        text: expect.stringContaining("Several installations are saved (prod, staging)"),
        opened: false,
      });
    });

    it("says a tool is missing on an installation that does not offer it", async () => {
      other.tools = [{ name: "list_suites", description: "List suites", inputSchema: { type: "object" } }];
      const client = await connect();
      await client.listTools();
      const result = await client.callTool({ name: "list_projects", arguments: { instance: "staging" } });
      expect({ error: result.isError, text: textOf(result), calls: other.calls.length }).toEqual({
        error: true,
        text: expect.stringContaining('"staging" has no tool named list_projects'),
        calls: 0,
      });
    });

    it("drops a removed installation from the names instance takes", async () => {
      const client = await connect();
      await call(client, "remove_instance", { name: "staging" });
      const { tools } = await client.listTools();
      const schema = tools.find((tool) => tool.name === "list_projects")?.inputSchema as { properties: Record<string, { enum: string[] }>; required?: string[] };
      expect({ names: schema.properties.instance.enum, required: schema.required }).toEqual({ names: ["prod"], required: ["instance"] });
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

  describe("when a sign-in for a new installation finishes later", () => {
    beforeEach(() => saveSignedIn([{ name: "other", url: other.mcpUrl }]));

    it("saves it next to the one already saved", async () => {
      const client = await connect();
      const pending = await call(client, "add_instance", { url: fake.mcpUrl, name: "slow" });
      expect(pending).toContain("A browser window was opened");

      await finishInBrowser(readFileSync(opened, "utf8").trim());

      let listing = "";
      for (let attempt = 0; attempt < 50 && !/^slow\s+\S+\s+signed in/m.test(listing); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        listing = await call(client, "list_instances");
      }
      expect({ slow: /^slow\s+\S+\s+signed in/m.test(listing), other: /^other\s+\S+\s+signed in/m.test(listing) }).toEqual({
        slow: true,
        other: true,
      });
    }, 90_000);
  });

  describe("when Claude closes the connection during a sign-in", () => {
    beforeEach(() => {
      mkdirSync(join(home, "data"), { recursive: true });
      writeFileSync(join(home, "data", "instances.json"), JSON.stringify({ instances: [{ name: "fake", url: fake.mcpUrl }] }));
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
