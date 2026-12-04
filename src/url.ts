const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const UUID = /^([0-9a-f]{8})(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function normalizeMcpUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("The MCP URL is empty");

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  let url: URL;
  try {
    url = new URL(hasScheme ? trimmed : `https://${trimmed}`);
  } catch {
    throw new Error("That is not a valid URL");
  }
  if (url.username || url.password) throw new Error("The MCP URL must not contain a user name or password");

  url.hostname = url.hostname.replace(/\.$/, "");
  if (!hasScheme && LOOPBACK_HOSTS.has(url.hostname)) url.protocol = "http:";

  if (!isSecureUrl(url)) throw new Error("The MCP URL must start with https://");

  url.hash = "";
  if (!url.search) url.search = "";
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path === "" ? "/mcp" : path;
  return url.toString();
}

export function isSecureUrl(url: URL): boolean {
  return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname));
}

export function resourceOf(mcpUrl: string): string {
  const url = new URL(mcpUrl);
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

export function defaultName(mcpUrl: string): string {
  const url = new URL(mcpUrl);
  const label = url.hostname.split(".")[0].replace(/^mcp-/, "").replace(UUID, "$1");
  const base = label || "instance";
  return LOOPBACK_HOSTS.has(url.hostname) && url.port ? `${base}-${url.port}` : base;
}

export function uniqueName(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}
