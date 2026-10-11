import type { MetadataRoute } from "next";

/**
 * The web app manifest, so a phone can add Personal OS to its home screen and open it full screen
 * (README, "Use it from your phone"). Colors are the light canvas and the app's dark mark.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Personal OS",
    short_name: "Personal OS",
    description: "What should I do right now?",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#F3F3F1",
    theme_color: "#F3F3F1",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
