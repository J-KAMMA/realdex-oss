// Ported from J-KAMMA/realdex-oss src/release/evm-json-rpc-reader.ts (AGPL-3.0-only). Client-side only: never import from server code.

export function normalizePublicRpcEndpoint(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("DEPLOYMENT_RPC_URL_INVALID"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("DEPLOYMENT_RPC_URL_NOT_PUBLIC");
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || isPrivateIpv4(hostname) || hostname === "::1" || hostname.startsWith("fc") || hostname.startsWith("fd") || hostname.startsWith("fe80:")) throw new Error("DEPLOYMENT_RPC_URL_NOT_PUBLIC");
  return url.toString();
}

export function assertDistinctPublicRpcEndpoints(values: readonly string[]): string[] {
  const endpoints = values.map(normalizePublicRpcEndpoint);
  if (endpoints.length < 2 || endpoints.length > 4) throw new Error("DEPLOYMENT_RPC_QUORUM_INVALID");
  const hosts = endpoints.map((endpoint) => new URL(endpoint).hostname.toLowerCase());
  if (new Set(endpoints).size !== endpoints.length || new Set(hosts).size !== hosts.length) throw new Error("DEPLOYMENT_RPC_ENDPOINTS_NOT_INDEPENDENT");
  return endpoints;
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const [a, b] = parts.map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
