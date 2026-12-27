import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";

describe("安全標頭", () => {
  it("全站都不能被嵌入，Referer 不帶房主金鑰", async () => {
    const [rule] = (await nextConfig.headers?.()) ?? [];
    const headers = new Map(rule.headers.map(({ key, value }) => [key, value]));

    expect(rule.source).toBe("/:path*");
    expect(headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(headers.get("Referrer-Policy")).toBe("strict-origin");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
});
