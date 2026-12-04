import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { callbackPage } from "./callback-page";
import type { Credentials } from "./store";
import { isSecureUrl, resourceOf } from "./url";

const CALLBACK_PORT = 53682;
const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const TOKEN_TIMEOUT_MS = 15_000;
const REVOKE_TIMEOUT_MS = 5_000;
const CLIENT_NAME = "Agentic QA for Claude";
const JSON_HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const FORM_HEADERS = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };

export class NotSignedInError extends Error {
  constructor(
    message = "Not signed in",
    readonly rejected = false,
  ) {
    super(message);
  }
}

export class UnavailableError extends Error {}

export class TokenRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
  ) {
    super(`The sign-in service answered ${status}${code ? ` (${code})` : ""}`);
  }
}

export interface AuthServer {
  issuer?: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  revocation_endpoint?: string;
}

interface Discovery {
  issuer: string;
  server: AuthServer;
  scope: string;
  resource: string;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

export interface CallbackResult {
  matched: boolean;
  ok: boolean;
  error?: string;
}

export interface LoginAttempt {
  authorizeUrl: Promise<string>;
  done: Promise<Credentials>;
  submit: (callbackUrl: string) => Promise<CallbackResult>;
  cancel: (reason?: string) => void;
}

const discoveries = new Map<string, Promise<Discovery>>();
const noop = () => undefined;

function anySignal(signals: AbortSignal[]): AbortSignal {
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}

function reasonOf(error: unknown): string {
  const cause = (error as { cause?: { code?: string; message?: string } })?.cause;
  return cause?.code ?? cause?.message ?? (error instanceof Error ? error.message : String(error));
}

export async function timedFetch(url: string, init: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS, signal?: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    return await fetch(url, { redirect: "error", ...init, signal: signal ? anySignal([signal, timeout]) : timeout });
  } catch (error) {
    const host = new URL(url).host;
    if (timeout.aborted) throw new UnavailableError(`${host} did not answer within ${Math.round(timeoutMs / 1000)} seconds`);
    if (signal?.aborted) throw new Error("The request was cancelled");
    throw new UnavailableError(`Cannot reach ${host} (${reasonOf(error)})`);
  }
}

async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs?: number): Promise<T> {
  const response = await timedFetch(url, init, timeoutMs);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  try {
    return (await response.json()) as T;
  } catch {
    throw new Error(`${url} did not answer with JSON`);
  }
}

export function discover(mcpUrl: string): Promise<Discovery> {
  let pending = discoveries.get(mcpUrl);
  if (!pending) {
    pending = lookup(mcpUrl);
    discoveries.set(mcpUrl, pending);
    pending.catch(() => discoveries.delete(mcpUrl));
  }
  return pending;
}

async function lookup(mcpUrl: string): Promise<Discovery> {
  const url = new URL(mcpUrl);
  const probe = await timedFetch(mcpUrl, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
  });
  await probe.body?.cancel().catch(noop);

  const challenge = probe.headers.get("www-authenticate") ?? "";
  const metadataUrl =
    /resource_metadata="([^"]+)"/.exec(challenge)?.[1] ?? `${url.origin}/.well-known/oauth-protected-resource${url.pathname}`;
  if (originOf(metadataUrl) !== url.origin) {
    throw new Error(`${mcpUrl} does not look like an Agentic QA MCP URL: it sends sign-in to metadata on another site`);
  }
  const scope = /scope="([^"]+)"/.exec(challenge)?.[1] ?? "api";

  let metadata: { resource?: string; authorization_servers?: string[] };
  try {
    metadata = await fetchJson(metadataUrl);
  } catch (error) {
    if (error instanceof UnavailableError) throw error;
    throw new Error(`${mcpUrl} does not look like an Agentic QA MCP URL: it publishes no sign-in metadata`);
  }

  const resource = resourceOf(mcpUrl);
  if (!metadata.resource || resourceOf(metadata.resource) !== resource) {
    throw new Error(`${mcpUrl} does not look like an Agentic QA MCP URL: its sign-in metadata is for ${metadata.resource}`);
  }

  const named = metadata.authorization_servers?.[0];
  if (!named) {
    throw new Error(`The installation at ${url.host} names no sign-in service; its administrator needs to check the MCP server's configuration`);
  }
  const issuer = issuerOf(named, url.host);

  let server: AuthServer;
  try {
    server = await fetchJson<AuthServer>(`${issuer}/.well-known/oauth-authorization-server`);
  } catch (error) {
    throw new UnavailableError(
      `The sign-in service ${new URL(issuer).host} that ${url.host} names cannot be reached from this computer (${(error as Error).message}). ` +
        "If this keeps happening, the installation's administrator should check its configuration",
    );
  }
  checkAuthServer(server, issuer);
  return { issuer, server, scope, resource };
}

function originOf(address: string): string | undefined {
  try {
    return new URL(address).origin;
  } catch {
    return undefined;
  }
}

function issuerOf(named: string, mcpHost: string): string {
  let parsed: URL;
  try {
    parsed = new URL(named);
  } catch {
    throw new Error(`The installation at ${mcpHost} names an invalid sign-in service`);
  }
  if (!isSecureUrl(parsed) || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error(`The installation at ${mcpHost} names a sign-in service that is not https: ${parsed.origin}`);
  }
  return parsed.toString().replace(/\/$/, "");
}

function checkAuthServer(server: AuthServer, issuer: string): void {
  const host = new URL(issuer).host;
  if (server.issuer?.replace(/\/$/, "") !== issuer) {
    throw new Error(`The sign-in service ${host} describes itself as ${server.issuer ?? "nothing"}; refusing to sign in there`);
  }
  const origin = new URL(issuer).origin;
  const endpoints = [server.authorization_endpoint, server.token_endpoint, server.registration_endpoint, server.revocation_endpoint];
  if (!server.authorization_endpoint || !server.token_endpoint) throw new Error(`The sign-in service ${host} publishes no sign-in endpoints`);
  for (const endpoint of endpoints) {
    if (endpoint === undefined) continue;
    let parsed: URL;
    try {
      parsed = new URL(endpoint);
    } catch {
      throw new Error(`The sign-in service ${host} publishes an invalid endpoint`);
    }
    if (!isSecureUrl(parsed) || parsed.origin !== origin) {
      throw new Error(`The sign-in service ${host} sends sign-in to another site (${parsed.origin}); refusing to sign in there`);
    }
  }
}

async function register(server: AuthServer, redirectUri: string): Promise<string> {
  if (!server.registration_endpoint) throw new Error("The installation does not allow client registration");
  const registered = await fetchJson<{ client_id: string }>(server.registration_endpoint, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({
      client_name: CLIENT_NAME,
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  return registered.client_id;
}

function toCredentials(response: TokenResponse, issuer: string, clientId: string, redirectUri: string, previous?: Credentials): Credentials {
  return {
    issuer,
    clientId,
    redirectUri,
    accessToken: response.access_token,
    refreshToken: response.refresh_token ?? previous?.refreshToken,
    expiresAt: Date.now() + (response.expires_in ?? 3600) * 1000,
  };
}

async function tokenRequest(server: AuthServer, body: Record<string, string>): Promise<TokenResponse> {
  const response = await timedFetch(server.token_endpoint, { method: "POST", headers: FORM_HEADERS, body: new URLSearchParams(body) }, TOKEN_TIMEOUT_MS);
  if (!response.ok) {
    const error = (await response.json().catch(() => ({}))) as { error?: string };
    throw new TokenRequestError(response.status, error.error);
  }
  return (await response.json()) as TokenResponse;
}

export async function refresh(mcpUrl: string, credentials: Credentials): Promise<Credentials> {
  if (!credentials.refreshToken) throw new NotSignedInError();
  const { issuer, server, resource } = await discover(mcpUrl);
  if (credentials.issuer !== issuer) throw new NotSignedInError("The installation now names a different sign-in service; sign in again");
  try {
    const response = await tokenRequest(server, {
      grant_type: "refresh_token",
      refresh_token: credentials.refreshToken,
      client_id: credentials.clientId,
      resource,
    });
    return toCredentials(response, issuer, credentials.clientId, credentials.redirectUri, credentials);
  } catch (error) {
    if (error instanceof TokenRequestError && (error.status === 400 || error.status === 401)) {
      throw new NotSignedInError("The saved sign-in expired");
    }
    if (error instanceof UnavailableError) throw error;
    throw new UnavailableError(`Could not renew the sign-in: ${(error as Error).message}`);
  }
}

export async function revoke(mcpUrl: string, credentials: Credentials): Promise<boolean> {
  try {
    const { issuer, server } = await discover(mcpUrl);
    if (credentials.issuer !== issuer || !server.revocation_endpoint || !credentials.refreshToken) return false;
    const response = await timedFetch(
      server.revocation_endpoint,
      {
        method: "POST",
        headers: FORM_HEADERS,
        body: new URLSearchParams({ token: credentials.refreshToken, token_type_hint: "refresh_token", client_id: credentials.clientId }),
      },
      REVOKE_TIMEOUT_MS,
    );
    await response.body?.cancel().catch(noop);
    return response.ok;
  } catch {
    return false;
  }
}

function listenOnLoopback(port: number): Promise<{ server: Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve({ server, port: (server.address() as { port: number }).port }));
  });
}

export function openableSignInUrl(url: string, issuer: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return isSecureUrl(parsed) && parsed.origin === new URL(issuer).origin;
}

function openBrowser(url: string, issuer: string): void {
  if (!openableSignInUrl(url, issuer)) return;
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
        : ["xdg-open", [url]];
  try {
    spawn(command, args, { stdio: "ignore", detached: true }).on("error", noop).unref();
  } catch {
    return;
  }
}

export function startLogin(mcpUrl: string, name: string): LoginAttempt {
  const host = new URL(mcpUrl).host;

  let resolveUrl: (url: string) => void = noop;
  let rejectUrl: (error: unknown) => void = noop;
  const authorizeUrl = new Promise<string>((resolve, reject) => {
    resolveUrl = resolve;
    rejectUrl = reject;
  });
  authorizeUrl.catch(noop);

  let resolveDone: (credentials: Credentials) => void = noop;
  let rejectDone: (error: unknown) => void = noop;
  const done = new Promise<Credentials>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });
  done.catch(noop);

  let finished = false;
  let server: Server | undefined;
  let timer: NodeJS.Timeout | undefined;
  let expectedState = "";
  let exchange: ((code: string) => Promise<Credentials>) | undefined;
  let claimed: Promise<CallbackResult> | undefined;

  const finish = (error: unknown, credentials?: Credentials) => {
    if (finished) return;
    finished = true;
    if (timer) clearTimeout(timer);
    if (server) {
      const closing = server;
      closing.close();
      setTimeout(() => closing.closeAllConnections(), 1_000).unref();
    }
    if (credentials) resolveDone(credentials);
    else {
      rejectUrl(error);
      rejectDone(error);
    }
  };

  const handle = (params: URLSearchParams): Promise<CallbackResult> => {
    if (claimed) return params.get("state") === expectedState ? claimed : Promise.resolve({ matched: false, ok: false });
    if (finished || !exchange || params.get("state") !== expectedState) return Promise.resolve({ matched: false, ok: false });

    const run = exchange;
    claimed = (async (): Promise<CallbackResult> => {
      const failure = params.get("error");
      if (failure) {
        finish(new Error(failure === "access_denied" ? "Sign-in was declined in the browser" : `The sign-in service refused: ${failure}`));
        return { matched: true, ok: false, error: failure };
      }
      const code = params.get("code");
      if (!code) {
        finish(new Error("The sign-in callback carried no code"));
        return { matched: true, ok: false, error: "missing_code" };
      }
      try {
        finish(undefined, await run(code));
        return { matched: true, ok: true };
      } catch (error) {
        finish(error);
        return { matched: true, ok: false, error: "token_exchange_failed" };
      }
    })();
    return claimed;
  };

  (async () => {
    const { issuer, server: authServer, scope, resource } = await discover(mcpUrl);
    const listening = await listenOnLoopback(CALLBACK_PORT).catch(() => listenOnLoopback(0));
    server = listening.server;
    if (finished) {
      server.close();
      return;
    }
    const redirectUri = `http://127.0.0.1:${listening.port}/callback`;

    server.on("request", (request, response) => {
      const url = new URL(request.url ?? "/", redirectUri);
      if (url.pathname !== "/callback") {
        response.writeHead(404, { connection: "close" }).end();
        return;
      }
      handle(url.searchParams).then(
        (result) => {
          const page = callbackPage({ ok: result.ok, name, host, error: result.matched ? result.error : "stale" });
          response.writeHead(result.ok ? 200 : 400, { "content-type": "text/html; charset=utf-8", connection: "close" }).end(page);
        },
        () => response.writeHead(500, { connection: "close" }).end(),
      );
    });

    const clientId = await register(authServer, redirectUri);
    const verifier = randomBytes(32).toString("base64url");
    expectedState = randomBytes(16).toString("base64url");

    const authorize = new URL(authServer.authorization_endpoint);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope,
      state: expectedState,
      resource,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    }).toString();

    exchange = async (code) =>
      toCredentials(
        await tokenRequest(authServer, {
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
          client_id: clientId,
          code_verifier: verifier,
          resource,
        }),
        issuer,
        clientId,
        redirectUri,
      );

    if (finished) return;
    timer = setTimeout(() => finish(new Error("Sign-in timed out after 10 minutes")), LOGIN_TIMEOUT_MS);
    resolveUrl(authorize.toString());
    openBrowser(authorize.toString(), issuer);
  })().catch((error) => finish(error));

  return {
    authorizeUrl,
    done,
    submit: async (callbackUrl) => {
      let params: URLSearchParams;
      try {
        params = new URL(callbackUrl.trim()).searchParams;
      } catch {
        return { matched: false, ok: false };
      }
      return handle(params);
    },
    cancel: (reason = "Sign-in was cancelled") => finish(new Error(reason)),
  };
}
