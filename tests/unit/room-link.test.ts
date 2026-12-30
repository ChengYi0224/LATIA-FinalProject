import { describe, expect, it } from "vitest";
import { buildTripAiLink, managePath, parseRoomLink } from "@/lib/rooms/link";

const HOST = "localhost:3000";

describe("房間連結解析", () => {
  it("兩個線上網址和目前網址的房間連結都認得", () => {
    for (const origin of [
      "https://split.cyic.top",
      "https://latia-final-project.vercel.app",
      "http://localhost:3000",
    ]) {
      expect(parseRoomLink(`${origin}/r/k7m2qx`, HOST)).toEqual({
        code: "K7M2QX",
        ownerKey: null,
      });
    }
  });

  it("房主連結會帶出金鑰，且能組回同一個路徑", () => {
    const link = parseRoomLink("https://split.cyic.top/manage/K7M2QX?k=a%2Bb", HOST);
    expect(link).toEqual({ code: "K7M2QX", ownerKey: "a+b" });
    expect(managePath("K7M2QX", "a+b")).toBe("/manage/K7M2QX?k=a%2Bb");
  });

  it("別的網站、其他頁面、缺金鑰或不是網址都不接受", () => {
    for (const text of [
      "https://example.com/r/K7M2QX",
      "https://split.cyic.top/new",
      "https://split.cyic.top/r/BAD",
      "https://split.cyic.top/manage/K7M2QX",
      "K7M2QX",
    ]) {
      expect(parseRoomLink(text, HOST)).toBeNull();
    }
  });

  it("組合旅行 AI 專用 MCP 連結", () => {
    const token = "aB12_cD34-eF56gH78iJ90kL";
    expect(buildTripAiLink("https://split.cyic.top", token)).toBe(
      `https://split.cyic.top/api/mcp?ai=${token}`,
    );
  });
});
