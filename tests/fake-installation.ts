import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

export interface TokenReply {
  status: number;
  body: unknown;
}

export interface FakeInstallation {
  mcpUrl: string;
  base: string;
  tokenReplies: TokenReply[];
  tokenRequests: URLSearchParams[];
  revocations: URLSearchParams[];
  acceptTokens: boolean;
  mcpStatus?: number;
  hangMcp: boolean;
  resource?: string;
  resourceMetadataUrl?: string;
  authorizationServer?: string;
  tools?: unknown[];
  calls: { name: string; arguments: Record<string, unknown> }[];
  authServer?: Record<string, unknown>;
  close: () => Promise<void>;
}

const readBody = (request: IncomingMessage) =>
  new Promise<string>((resolve) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => resolve(body));
  });

const json = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};

export async function startFakeInstallation(): Promise<FakeInstallation> {
  const issued = new Set<string>(["access-1"]);
  const hanging = new Set<ServerResponse>();

  const fake: FakeInstallation = {
    mcpUrl: "",
    base: "",
    tokenReplies: [],
    tokenRequests: [],
    revocations: [],
    acceptTokens: true,
    hangMcp: false,
    calls: [],
    close: () =>
      new Promise((resolve) => {
        for (const response of hanging) response.destroy();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", fake.base);
    const body = await readBody(request);

    if (request.method === "POST" && url.pathname === "/mcp") {
      const token = request.headers.authorization?.replace(/^Bearer /, "");
      if (!token || !fake.acceptTokens || !issued.has(token)) {
        response.writeHead(401, {
          "www-authenticate": `Bearer resource_metadata="${fake.resourceMetadataUrl ?? `${fake.base}/.well-known/oauth-protected-resource/mcp`}", scope="api"`,
        });
        response.end();
        return;
      }
      if (fake.hangMcp) {
        hanging.add(response);
        return;
      }
      const rpc = JSON.parse(body) as { id: number; method: string; params?: { name: string; arguments: Record<string, unknown> } };
      if (fake.mcpStatus) {
        json(response, fake.mcpStatus, { jsonrpc: "2.0", id: rpc.id, error: { code: -32004, message: "Agentic QA is temporarily unavailable" } });
        return;
      }
      if (rpc.method === "tools/call" && rpc.params) fake.calls.push(rpc.params);
      const result =
        rpc.method === "tools/list"
          ? { tools: fake.tools ?? [{ name: "list_projects", description: "List projects", inputSchema: { type: "object" } }] }
          : { content: [{ type: "text", text: "ok" }] };
      json(response, 200, { jsonrpc: "2.0", id: rpc.id, result });
      return;
    }

    if (url.pathname === "/.well-known/oauth-protected-resource/mcp") {
      json(response, 200, { resource: fake.resource ?? `${fake.base}/mcp`, authorization_servers: [fake.authorizationServer ?? fake.base] });
      return;
    }

    if (url.pathname === "/.well-known/oauth-authorization-server") {
      json(response, 200, {
        issuer: fake.base,
        authorization_endpoint: `${fake.base}/oauth/authorize`,
        token_endpoint: `${fake.base}/oauth/token`,
        revocation_endpoint: `${fake.base}/oauth/revoke`,
        ...fake.authServer,
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/oauth/revoke") {
      fake.revocations.push(new URLSearchParams(body));
      json(response, 200, {});
      return;
    }

    if (request.method === "POST" && url.pathname === "/oauth/token") {
      fake.tokenRequests.push(new URLSearchParams(body));
      const reply = fake.tokenReplies.shift() ?? {
        status: 200,
        body: { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 },
      };
      const accessToken = (reply.body as { access_token?: string }).access_token;
      if (reply.status === 200 && accessToken) issued.add(accessToken);
      json(response, reply.status, reply.body);
      return;
    }

    response.writeHead(404);
    response.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  fake.base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  fake.mcpUrl = `${fake.base}/mcp`;
  return fake;
}
