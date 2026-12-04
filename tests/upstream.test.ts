import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_ID, NotSignedInError, UnavailableError } from "../src/oauth";
import { Store, type Credentials, type Instance } from "../src/store";
import { parseBody, Upstream } from "../src/upstream";
import { startFakeInstallation, type FakeInstallation } from "./fake-installation";

vi.mock("node:child_process", () => ({
  spawn: () => ({ on: () => ({ unref: () => undefined }) }),
}));

let issuer = "";

const credentials = (overrides: Partial<Credentials>): Credentials => ({
  issuer,
  clientId: "client-1",
  redirectUri: "http://127.0.0.1:53682/callback",
  accessToken: "access-1",
  refreshToken: "refresh-1",
  expiresAt: Date.now() + 3_600_000,
  ...overrides,
});

const finishInBrowser = async (authorizeUrl: string) => {
  const authorize = new URL(authorizeUrl);
  const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
  callback.search = new URLSearchParams({ code: "code-1", state: authorize.searchParams.get("state") ?? "" }).toString();
  await fetch(callback);
};

describe("parseBody", () => {
  it("reads a JSON response", () => {
    expect(parseBody("application/json", '{"id":1,"result":{"ok":true}}', 1).result).toEqual({ ok: true });
  });

  it("picks the event answering the request from a stream", () => {
    const stream = 'event: message\ndata: {"id":7,"result":"other"}\n\nevent: message\ndata: {"id":3,\ndata: "result":"mine"}\n\n';
    expect(parseBody("text/event-stream", stream, 3).result).toBe("mine");
  });
});

describe("Upstream", () => {
  let fake: FakeInstallation;
  let dir: string;
  let store: Store;
  let wanted: boolean;
  let upstream: Upstream;
  let instance: Instance;

  beforeEach(async () => {
    fake = await startFakeInstallation();
    issuer = fake.base;
    dir = mkdtempSync(join(tmpdir(), "agentic-qa-"));
    store = new Store(dir);
    wanted = true;
    upstream = new Upstream(store, { isWanted: () => wanted });
    instance = { name: "fake", url: fake.mcpUrl };
  });

  afterEach(async () => {
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  });

  describe("signIn", () => {
    describe("when the user has not finished in the browser", () => {
      it("reports the sign-in as pending", async () => {
        const state = await upstream.signIn(instance, 0);
        upstream.cancel(instance.url);
        expect(state.status).toBe("pending");
      });

      it("returns a PKCE authorize link for the plugin's pre-registered client", async () => {
        const state = await upstream.signIn(instance, 0);
        upstream.cancel(instance.url);
        expect(state.status === "pending" && new URL(state.url).searchParams.get("client_id")).toBe(CLIENT_ID);
      });
    });

    describe("when the browser returns to the callback", () => {
      it("stores the issued credentials", async () => {
        const state = await upstream.signIn(instance, 0);
        await finishInBrowser(state.status === "pending" ? state.url : "");
        await upstream.signInPending(instance);
        expect(store.credentials(instance.url)?.accessToken).toBe("access-1");
      });
    });

    describe("when the instance was removed before the sign-in finished", () => {
      it("does not store the credentials", async () => {
        const state = await upstream.signIn(instance, 0);
        const pending = upstream.signInPending(instance);
        wanted = false;
        await finishInBrowser(state.status === "pending" ? state.url : "");
        await pending?.catch(() => undefined);
        expect(store.credentials(instance.url)).toBeUndefined();
      });

      it("revokes them at the installation", async () => {
        const state = await upstream.signIn(instance, 0);
        const pending = upstream.signInPending(instance);
        wanted = false;
        await finishInBrowser(state.status === "pending" ? state.url : "");
        await pending?.catch(() => undefined);
        await vi.waitFor(() => expect(fake.revocations).toHaveLength(1));
      });
    });

    describe("when the user pastes the callback address", () => {
      it("completes the sign-in", async () => {
        const state = await upstream.signIn(instance, 0);
        const authorize = new URL(state.status === "pending" ? state.url : "");
        const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
        callback.search = new URLSearchParams({ code: "code-1", state: authorize.searchParams.get("state") ?? "" }).toString();
        expect(await upstream.submitCallback(callback.toString())).toEqual({ url: instance.url, ok: true });
      });
    });

    describe("when the URL is not an installation", () => {
      it("fails before producing a link", async () => {
        await expect(upstream.signIn({ name: "nope", url: "http://127.0.0.1:9/mcp" }, 0)).rejects.toThrow("Cannot reach");
      });
    });
  });

  describe("request", () => {
    describe("when the stored token is valid", () => {
      beforeEach(() => store.saveCredentials(instance.url, credentials({})));

      it("returns the installation's result", async () => {
        expect(await upstream.request<{ tools: { name: string }[] }>(instance, "tools/list", {})).toEqual({
          tools: [{ name: "list_projects", description: "List projects", inputSchema: { type: "object" } }],
        });
      });
    });

    describe("when the stored token expired", () => {
      beforeEach(async () => {
        await store.saveCredentials(instance.url, credentials({ accessToken: "access-old", expiresAt: 0 }));
        fake.tokenReplies.push({ status: 200, body: { access_token: "access-2", expires_in: 3600 } });
      });

      it("renews it and saves the new token", async () => {
        await upstream.request(instance, "tools/list", {});
        expect(store.credentials(instance.url)?.accessToken).toBe("access-2");
      });
    });

    describe("when another session renews the token while this one waits", () => {
      beforeEach(() => store.saveCredentials(instance.url, credentials({ accessToken: "access-old", expiresAt: 0 })));

      it("uses that token instead of renewing again", async () => {
        const lock = join(dir, "state.lock");
        mkdirSync(lock);
        writeFileSync(join(lock, "owner"), `${process.pid}:other-session`);
        setTimeout(() => {
          writeFileSync(join(dir, "credentials.json"), JSON.stringify({ [instance.url]: credentials({}) }));
          rmSync(lock, { recursive: true, force: true });
        }, 200);
        await upstream.request(instance, "tools/list", {});
        expect(fake.tokenRequests).toHaveLength(0);
      });
    });

    describe("when the sign-in service is down during renewal", () => {
      beforeEach(async () => {
        await store.saveCredentials(instance.url, credentials({ accessToken: "access-old", expiresAt: 0 }));
        fake.tokenReplies.push({ status: 503, body: {} });
      });

      it("reports the installation as unavailable", async () => {
        await expect(upstream.request(instance, "tools/list", {})).rejects.toBeInstanceOf(UnavailableError);
      });

      it("keeps the saved sign-in", async () => {
        await upstream.request(instance, "tools/list", {}).catch(() => undefined);
        expect(store.credentials(instance.url)).toBeDefined();
      });
    });

    describe("when the installation answers 503", () => {
      beforeEach(async () => {
        await store.saveCredentials(instance.url, credentials({}));
        fake.mcpStatus = 503;
      });

      it("reports it as temporarily unavailable", async () => {
        await expect(upstream.request(instance, "tools/list", {})).rejects.toThrow("temporarily unavailable");
      });

      it("keeps the saved sign-in", async () => {
        await upstream.request(instance, "tools/list", {}).catch(() => undefined);
        expect(store.credentials(instance.url)).toBeDefined();
      });
    });

    describe("when the installation stops answering", () => {
      beforeEach(async () => {
        await store.saveCredentials(instance.url, credentials({}));
        fake.hangMcp = true;
      });

      it("gives up when the caller cancels", async () => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 100);
        await expect(upstream.request(instance, "tools/call", {}, controller.signal)).rejects.toThrow("cancelled");
      });
    });

    describe("when the installation rejects every token", () => {
      beforeEach(async () => {
        await store.saveCredentials(instance.url, credentials({}));
        fake.acceptTokens = false;
      });

      it("reports the account as rejected", async () => {
        await expect(upstream.request(instance, "tools/list", {})).rejects.toMatchObject({ rejected: true });
      });

      it("forgets the saved sign-in", async () => {
        await upstream.request(instance, "tools/list", {}).catch(() => undefined);
        expect(store.credentials(instance.url)).toBeUndefined();
      });
    });

    describe("when nothing is saved", () => {
      it("reports that the user is not signed in", async () => {
        await expect(upstream.request(instance, "tools/list", {})).rejects.toBeInstanceOf(NotSignedInError);
      });
    });
  });
});
