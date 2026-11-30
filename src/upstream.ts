import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { discover, NotSignedInError, refresh, revoke, startLogin, timedFetch, UnavailableError, type LoginAttempt } from "./oauth";
import type { Credentials, Instance, Store } from "./store";

const EXPIRY_MARGIN_MS = 30_000;
const LIST_TIMEOUT_MS = 15_000;
const CALL_TIMEOUT_MS = 120_000;
const HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };

interface JsonRpcResponse {
  id?: number | string;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export type SignInState = { status: "signed_in" } | { status: "pending"; url: string };

export interface SubmittedCallback {
  url: string;
  ok: boolean;
  error?: string;
}

export interface UpstreamOptions {
  isWanted: (url: string) => boolean;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const noop = () => undefined;

export function parseBody(contentType: string, text: string, id?: number | string): JsonRpcResponse {
  if (!contentType.includes("text/event-stream")) return JSON.parse(text) as JsonRpcResponse;

  const messages = text
    .split(/\r?\n\r?\n/)
    .map((event) =>
      event
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n"),
    )
    .filter(Boolean)
    .flatMap((data) => {
      try {
        return [JSON.parse(data) as JsonRpcResponse];
      } catch {
        return [];
      }
    });

  const message = messages.find((candidate) => candidate.id === id) ?? messages.at(-1);
  if (!message) throw new Error("The installation sent an empty response");
  return message;
}

function errorMessageIn(text: string): string | undefined {
  try {
    return (JSON.parse(text) as JsonRpcResponse).error?.message;
  } catch {
    return undefined;
  }
}

export class Upstream {
  private logins = new Map<string, LoginAttempt>();
  private nextId = 1;

  constructor(
    private readonly store: Store,
    private readonly options: UpstreamOptions,
  ) {}

  isSignedIn(instance: Instance): boolean {
    const credentials = this.store.credentials(instance.url);
    return Boolean(credentials && (credentials.expiresAt > Date.now() || credentials.refreshToken));
  }

  signInPending(instance: Instance): Promise<Credentials> | undefined {
    return this.logins.get(instance.url)?.done;
  }

  async signIn(instance: Instance, waitMs: number): Promise<SignInState> {
    const attempt = this.loginFor(instance);
    const url = await attempt.authorizeUrl;
    const finished = await Promise.race([attempt.done.then(() => true), sleep(waitMs).then(() => false)]);
    return finished ? { status: "signed_in" } : { status: "pending", url };
  }

  async submitCallback(callbackUrl: string): Promise<SubmittedCallback | undefined> {
    for (const [url, attempt] of this.logins) {
      const result = await attempt.submit(callbackUrl);
      if (!result.matched) continue;
      if (result.ok) {
        const saved = await attempt.done.then(() => true).catch(() => false);
        return saved ? { url, ok: true } : { url, ok: false, error: "the installation was removed while signing in" };
      }
      return { url, ok: false, error: result.error };
    }
    return undefined;
  }

  cancel(url: string): void {
    this.logins.get(url)?.cancel();
  }

  revoke(url: string, credentials: Credentials): Promise<boolean> {
    return revoke(url, credentials);
  }

  async request<T>(instance: Instance, method: string, params: unknown, signal?: AbortSignal): Promise<T> {
    const timeoutMs = method === "tools/call" ? CALL_TIMEOUT_MS : LIST_TIMEOUT_MS;
    const id = this.nextId++;

    let token = await this.accessToken(instance);
    let response = await this.post(instance, token, id, method, params, timeoutMs, signal);

    if (response.status === 401) {
      await response.body?.cancel().catch(noop);
      await this.store.expireCredentials(instance.url, token);
      token = await this.accessToken(instance);
      response = await this.post(instance, token, id, method, params, timeoutMs, signal);
      if (response.status === 401) {
        await response.body?.cancel().catch(noop);
        await this.store.clearCredentials(instance.url, token);
        throw new NotSignedInError(`The installation rejected the sign-in for "${instance.name}"`, true);
      }
    }

    let text: string;
    try {
      text = await response.text();
    } catch {
      throw new UnavailableError(`${instance.name} stopped answering`);
    }
    if ([502, 503, 504].includes(response.status)) {
      throw new UnavailableError(`${instance.name} is temporarily unavailable (${errorMessageIn(text) ?? `status ${response.status}`})`);
    }
    if (!response.ok) throw new Error(`${instance.url} answered ${response.status}: ${text.slice(0, 200)}`);

    const body = parseBody(response.headers.get("content-type") ?? "", text, id);
    if (body.error) throw new McpError(body.error.code, body.error.message, body.error.data);
    return body.result as T;
  }

  private post(
    instance: Instance,
    token: string,
    id: number,
    method: string,
    params: unknown,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Response> {
    return timedFetch(
      instance.url,
      {
        method: "POST",
        headers: { ...HEADERS, authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      },
      timeoutMs,
      signal,
    );
  }

  private freshToken(credentials: Credentials | undefined): string | undefined {
    return credentials && credentials.expiresAt - EXPIRY_MARGIN_MS > Date.now() ? credentials.accessToken : undefined;
  }

  private async accessToken(instance: Instance): Promise<string> {
    const saved = this.store.credentials(instance.url);
    const fresh = this.freshToken(saved);
    if (fresh) return fresh;
    if (!saved?.refreshToken) throw new NotSignedInError(`Not signed in to "${instance.name}"`);

    await discover(instance.url);
    return this.store.update(async (state) => {
      const current = state.credentials[instance.url];
      const renewedElsewhere = this.freshToken(current);
      if (renewedElsewhere) return renewedElsewhere;
      if (!current?.refreshToken) throw new NotSignedInError(`Not signed in to "${instance.name}"`);

      try {
        const refreshed = await refresh(instance.url, current);
        state.credentials[instance.url] = refreshed;
        return refreshed.accessToken;
      } catch (error) {
        if (error instanceof NotSignedInError) delete state.credentials[instance.url];
        throw error;
      }
    });
  }

  private loginFor(instance: Instance): LoginAttempt {
    const existing = this.logins.get(instance.url);
    if (existing) return existing;

    const attempt = startLogin(instance.url, instance.name);
    const done = attempt.done.then(async (credentials) => {
      if (!this.options.isWanted(instance.url)) {
        void revoke(instance.url, credentials);
        throw new Error(`"${instance.name}" was removed while signing in`);
      }
      await this.store.saveCredentials(instance.url, credentials);
      return credentials;
    });
    done.catch(noop);

    const tracked: LoginAttempt = { ...attempt, done };
    this.logins.set(instance.url, tracked);
    const clear = () => {
      if (this.logins.get(instance.url) === tracked) this.logins.delete(instance.url);
    };
    done.then(clear, clear);
    return tracked;
  }
}
