import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashClientNetwork } from "@/lib/rooms/quota";

const NOW = Date.UTC(2026, 11, 27, 4, 30);

function hash(ip: string, now = NOW) {
  return hashClientNetwork(
    new Request("http://localhost", { headers: { "x-vercel-forwarded-for": ip } }),
    now,
  );
}

beforeEach(() => vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key"));
afterEach(() => vi.unstubAllEnvs());

describe("hashClientNetwork", () => {
  it("同一個 IP 在同一個小時內相同，換 IP 或換小時就不同", () => {
    expect(hash("203.0.113.7", NOW + 29 * 60_000)).toBe(hash("203.0.113.7"));
    expect(hash("203.0.113.8")).not.toBe(hash("203.0.113.7"));
    expect(hash("203.0.113.7", NOW + 30 * 60_000)).not.toBe(hash("203.0.113.7"));
  });

  it("IPv6 只看前 64 位元", () => {
    expect(hash("2001:db8:0:1::1")).toBe(hash("2001:db8:0:1:ffff:2:3:4"));
    expect(hash("2001:db8::1")).toBe(hash("2001:0DB8:0:0::9"));
    expect(hash("2001:db8:0:2::1")).not.toBe(hash("2001:db8:0:1::1"));
  });

  it("包在 IPv6 裡的 IPv4 照 IPv4 算", () => {
    expect(hash("::ffff:203.0.113.7")).toBe(hash("203.0.113.7"));
    expect(hash("::ffff:203.0.113.8")).not.toBe(hash("203.0.113.7"));
  });

  it("沒有來源 IP 時回傳 null", () => {
    expect(hash("")).toBeNull();
    expect(hash("unknown")).toBeNull();
    expect(hashClientNetwork(new Request("http://localhost"), NOW)).toBeNull();
  });

  it("雜湊要有伺服器金鑰才算得出來", () => {
    const first = hash("203.0.113.7");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "another-key");
    expect(hash("203.0.113.7")).not.toBe(first);
  });
});
