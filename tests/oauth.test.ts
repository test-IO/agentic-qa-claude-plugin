import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discover, NotSignedInError, openableSignInUrl, refresh, startLogin, timedFetch, UnavailableError } from "../src/oauth";
import type { Credentials } from "../src/store";
import { startFakeInstallation, type FakeInstallation } from "./fake-installation";

vi.mock("node:child_process", () => ({
  spawn: () => ({ on: () => ({ unref: () => undefined }) }),
}));

const saved: Credentials = {
  issuer: "",
  clientId: "client-1",
  redirectUri: "http://127.0.0.1:53682/callback",
  accessToken: "access-old",
  refreshToken: "refresh-old",
  expiresAt: 0,
};

const callbackFor = (authorizeUrl: string, params: Record<string, string>): string => {
  const authorize = new URL(authorizeUrl);
  const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
  callback.search = new URLSearchParams(params).toString();
  return callback.toString();
};

describe("timedFetch", () => {
  let silent: Server;
  let url: string;

  beforeEach(async () => {
    silent = createServer(() => undefined);
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", () => resolve()));
    url = `http://127.0.0.1:${(silent.address() as { port: number }).port}/mcp`;
  });

  afterEach(() => {
    silent.closeAllConnections();
    return new Promise<void>((resolve) => silent.close(() => resolve()));
  });

  it("gives up on a server that never answers", async () => {
    await expect(timedFetch(url, {}, 200)).rejects.toBeInstanceOf(UnavailableError);
  });

  it("says how long it waited", async () => {
    await expect(timedFetch(url, {}, 200)).rejects.toThrow("did not answer within");
  });
});

describe("refresh", () => {
  let fake: FakeInstallation;

  beforeEach(async () => {
    fake = await startFakeInstallation();
  });

  afterEach(() => fake.close());

  describe("when the token endpoint issues a new access token", () => {
    beforeEach(() => {
      fake.tokenReplies.push({ status: 200, body: { access_token: "access-2", expires_in: 3600 } });
    });

    it("returns the new access token", async () => {
      expect((await refresh(fake.mcpUrl, { ...saved, issuer: fake.base })).accessToken).toBe("access-2");
    });

    it("keeps the refresh token when none is returned", async () => {
      expect((await refresh(fake.mcpUrl, { ...saved, issuer: fake.base })).refreshToken).toBe("refresh-old");
    });

    it("names the MCP server as the resource", async () => {
      await refresh(fake.mcpUrl, { ...saved, issuer: fake.base });
      expect(fake.tokenRequests[0].get("resource")).toBe(fake.mcpUrl);
    });
  });

  describe("when the refresh token is no longer valid", () => {
    beforeEach(() => {
      fake.tokenReplies.push({ status: 400, body: { error: "invalid_grant" } });
    });

    it("reports that the sign-in expired", async () => {
      await expect(refresh(fake.mcpUrl, { ...saved, issuer: fake.base })).rejects.toBeInstanceOf(NotSignedInError);
    });
  });

  describe("when the sign-in service is failing", () => {
    beforeEach(() => {
      fake.tokenReplies.push({ status: 503, body: {} });
    });

    it("reports it as unavailable, not as an expired sign-in", async () => {
      await expect(refresh(fake.mcpUrl, { ...saved, issuer: fake.base })).rejects.toBeInstanceOf(UnavailableError);
    });
  });
});

describe("discover", () => {
  describe("when the URL is not an Agentic QA MCP server", () => {
    let other: Server;
    let url: string;

    beforeEach(async () => {
      other = createServer((_request, response) => response.writeHead(404).end());
      await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", () => resolve()));
      url = `http://127.0.0.1:${(other.address() as { port: number }).port}/mcp`;
    });

    afterEach(() => new Promise<void>((resolve) => other.close(() => resolve())));

    it("says so", async () => {
      await expect(discover(url)).rejects.toThrow("does not look like an Agentic QA MCP URL");
    });
  });

  describe("when the sign-in metadata is for another server", () => {
    let fake: FakeInstallation;

    beforeEach(async () => {
      fake = await startFakeInstallation();
      fake.resource = "https://mcp.elsewhere.example.com/mcp";
    });

    afterEach(() => fake.close());

    it("refuses it", async () => {
      await expect(discover(fake.mcpUrl)).rejects.toThrow("its sign-in metadata is for https://mcp.elsewhere.example.com/mcp");
    });
  });
});

describe("startLogin", () => {
  let fake: FakeInstallation;

  beforeEach(async () => {
    fake = await startFakeInstallation();
  });

  afterEach(() => fake.close());

  it("asks for the MCP server as the resource", async () => {
    const attempt = startLogin(fake.mcpUrl, "fake");
    const authorize = new URL(await attempt.authorizeUrl);
    attempt.cancel();
    expect(authorize.searchParams.get("resource")).toBe(fake.mcpUrl);
  });

  describe("when a request with the wrong state reaches the callback", () => {
    it("keeps waiting for the real one", async () => {
      const attempt = startLogin(fake.mcpUrl, "fake");
      const authorizeUrl = await attempt.authorizeUrl;
      await fetch(callbackFor(authorizeUrl, { code: "x", state: "wrong" }));
      await fetch(callbackFor(authorizeUrl, { code: "code-1", state: new URL(authorizeUrl).searchParams.get("state") ?? "" }));
      expect((await attempt.done).accessToken).toBe("access-1");
    });

    it("tells the browser the page is out of date", async () => {
      const attempt = startLogin(fake.mcpUrl, "fake");
      const response = await fetch(callbackFor(await attempt.authorizeUrl, { code: "x", state: "wrong" }));
      attempt.cancel();
      expect(await response.text()).toContain("out of date");
    });
  });

  describe("when the token exchange fails", () => {
    beforeEach(() => {
      fake.tokenReplies.push({ status: 400, body: { error: "invalid_grant" } });
    });

    it("shows the failure page, not the signed-in page", async () => {
      const attempt = startLogin(fake.mcpUrl, "fake");
      const authorizeUrl = await attempt.authorizeUrl;
      const response = await fetch(callbackFor(authorizeUrl, { code: "code-1", state: new URL(authorizeUrl).searchParams.get("state") ?? "" }));
      await attempt.done.catch(() => undefined);
      expect(await response.text()).toContain("did not accept the sign-in");
    });

    it("fails the sign-in", async () => {
      const attempt = startLogin(fake.mcpUrl, "fake");
      const authorizeUrl = await attempt.authorizeUrl;
      await fetch(callbackFor(authorizeUrl, { code: "code-1", state: new URL(authorizeUrl).searchParams.get("state") ?? "" }));
      await expect(attempt.done).rejects.toThrow();
    });
  });

  describe("when the user pastes the callback address", () => {
    it("completes the sign-in", async () => {
      const attempt = startLogin(fake.mcpUrl, "fake");
      const authorizeUrl = await attempt.authorizeUrl;
      await attempt.submit(callbackFor(authorizeUrl, { code: "code-1", state: new URL(authorizeUrl).searchParams.get("state") ?? "" }));
      expect((await attempt.done).accessToken).toBe("access-1");
    });

    it("ignores an address from another sign-in", async () => {
      const attempt = startLogin(fake.mcpUrl, "fake");
      const result = await attempt.submit(callbackFor(await attempt.authorizeUrl, { code: "x", state: "another" }));
      attempt.cancel();
      expect(result.matched).toBe(false);
    });
  });

  describe("when the sign-in is cancelled", () => {
    it("fails the sign-in", async () => {
      const attempt = startLogin(fake.mcpUrl, "fake");
      await attempt.authorizeUrl;
      attempt.cancel();
      await expect(attempt.done).rejects.toThrow("cancelled");
    });
  });
});

describe("discover", () => {
  let fake: FakeInstallation;

  beforeEach(async () => {
    fake = await startFakeInstallation();
  });

  afterEach(() => fake.close());

  const otherSite = () => fake.base.replace("127.0.0.1", "localhost");

  it("accepts an installation whose sign-in service is consistent", async () => {
    expect((await discover(fake.mcpUrl)).issuer).toBe(fake.base);
  });

  it("refuses sign-in metadata on another site", async () => {
    fake.resourceMetadataUrl = `${otherSite()}/.well-known/oauth-protected-resource/mcp`;
    await expect(discover(fake.mcpUrl)).rejects.toThrow("metadata on another site");
  });

  it("refuses sign-in metadata that names no resource", async () => {
    fake.resource = "";
    await expect(discover(fake.mcpUrl)).rejects.toThrow("does not look like an Agentic QA MCP URL");
  });

  it("refuses a sign-in service that is not https", async () => {
    fake.authorizationServer = "http://auth.example.com";
    await expect(discover(fake.mcpUrl)).rejects.toThrow("not https");
  });

  it("refuses a sign-in service that describes itself as another issuer", async () => {
    fake.authServer = { issuer: "https://auth.example.com" };
    await expect(discover(fake.mcpUrl)).rejects.toThrow("describes itself as https://auth.example.com");
  });

  it("refuses a token endpoint on another site", async () => {
    fake.authServer = { token_endpoint: `${otherSite()}/oauth/token` };
    await expect(discover(fake.mcpUrl)).rejects.toThrow("sends sign-in to another site");
  });
});

describe("refresh after the installation names a different sign-in service", () => {
  let fake: FakeInstallation;

  beforeEach(async () => {
    fake = await startFakeInstallation();
  });

  afterEach(() => fake.close());

  it("does not send the refresh token there", async () => {
    await refresh(fake.mcpUrl, { ...saved, issuer: "https://auth.example.com" }).catch(() => undefined);
    expect(fake.tokenRequests).toHaveLength(0);
  });

  it("asks for a new sign-in", async () => {
    await expect(refresh(fake.mcpUrl, { ...saved, issuer: "https://auth.example.com" })).rejects.toBeInstanceOf(NotSignedInError);
  });
});

describe("openableSignInUrl", () => {
  const issuer = "https://auth.example.com";

  it("opens the sign-in service's own https page", () => {
    expect(openableSignInUrl(`${issuer}/oauth/authorize?client_id=x`, issuer)).toBe(true);
  });

  it.each(["file:///etc/passwd", "smb://attacker/share", "javascript:alert(1)", "http://auth.example.com/oauth/authorize", "https://evil.example.com/oauth/authorize"])(
    "refuses %s",
    (url) => {
      expect(openableSignInUrl(url, issuer)).toBe(false);
    },
  );
});

describe("timedFetch on a redirect", () => {
  let redirecting: Server;
  let url: string;

  beforeEach(async () => {
    redirecting = createServer((_request, response) => response.writeHead(307, { location: "http://localhost:9/elsewhere" }).end());
    await new Promise<void>((resolve) => redirecting.listen(0, "127.0.0.1", () => resolve()));
    url = `http://127.0.0.1:${(redirecting.address() as { port: number }).port}/oauth/token`;
  });

  afterEach(() => new Promise<void>((resolve) => redirecting.close(() => resolve())));

  it("does not follow it", async () => {
    await expect(timedFetch(url, { method: "POST", body: "refresh_token=secret" })).rejects.toBeInstanceOf(UnavailableError);
  });
});
