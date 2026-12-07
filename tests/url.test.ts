import { describe, expect, it } from "vitest";
import { defaultName, normalizeMcpUrl, resourceOf, uniqueName } from "../src/url";

describe("normalizeMcpUrl", () => {
  it("adds https and the /mcp path to a bare host", () => {
    expect(normalizeMcpUrl("mcp-1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d.example.com")).toBe(
      "https://mcp-1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d.example.com/mcp",
    );
  });

  it("keeps an existing path and query and drops a trailing slash and fragment", () => {
    expect(normalizeMcpUrl(" https://mcp.example.com/mcp/?toolset=qa#top ")).toBe("https://mcp.example.com/mcp?toolset=qa");
  });

  it("drops an empty query", () => {
    expect(normalizeMcpUrl("https://mcp.example.com/mcp?")).toBe("https://mcp.example.com/mcp");
  });

  it("drops a trailing dot in the host", () => {
    expect(normalizeMcpUrl("https://mcp.example.com./mcp")).toBe("https://mcp.example.com/mcp");
  });

  it("defaults loopback hosts to http", () => {
    expect(normalizeMcpUrl("localhost:3004")).toBe("http://localhost:3004/mcp");
  });

  it("refuses plain http to a remote host", () => {
    expect(() => normalizeMcpUrl("http://mcp.example.com/mcp")).toThrow("https");
  });

  it("refuses a URL carrying a password", () => {
    expect(() => normalizeMcpUrl("https://alice:s3cret@mcp.example.com/mcp")).toThrow("user name or password");
  });

  it("does not repeat a refused URL back", () => {
    expect(() => normalizeMcpUrl("https://alice:s3cret@mcp.example.com/mcp")).not.toThrow("s3cret");
  });

  it("refuses empty and malformed input", () => {
    expect(() => normalizeMcpUrl("  ")).toThrow("empty");
    expect(() => normalizeMcpUrl("https://")).toThrow("not a valid URL");
  });
});

describe("resourceOf", () => {
  it("keeps the origin and path only", () => {
    expect(resourceOf("https://mcp.example.com/mcp?toolset=qa")).toBe("https://mcp.example.com/mcp");
  });

  it("ignores a default port and a trailing slash", () => {
    expect(resourceOf("https://mcp.example.com:443/mcp/")).toBe("https://mcp.example.com/mcp");
  });
});

describe("defaultName", () => {
  it("shortens the install id from the hostname", () => {
    expect(defaultName("https://mcp-1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d.example.com/mcp")).toBe("1a2b3c4d");
  });

  it("uses the first host label otherwise", () => {
    expect(defaultName("https://acme.example.com/mcp")).toBe("acme");
  });

  it("adds the port for loopback", () => {
    expect(defaultName("http://localhost:3004/mcp")).toBe("localhost-3004");
  });
});

describe("uniqueName", () => {
  it("returns the base when free and numbers it when taken", () => {
    expect(uniqueName("acme", ["other"])).toBe("acme");
    expect(uniqueName("acme", ["acme", "acme-2"])).toBe("acme-3");
  });
});
