import type { MetadataRoute } from "next";

/** 加到手機主畫面時的名稱、圖示與開啟方式。 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "聚會分帳",
    short_name: "聚會分帳",
    description: "聚會分帳",
    lang: "zh-Hant",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#111113",
    theme_color: "#111113",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
