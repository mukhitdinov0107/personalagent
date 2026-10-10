import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

/*
 * Content Security Policy. Everything the app loads is its own: no CDN, webfont or third-party
 * script. Script and style keep 'unsafe-inline' because Next's bootstrap scripts and the
 * prerendered shell (cacheComponents, partial prefetching) can't carry a per-request nonce;
 * development adds eval (React's debugging) and the HMR websocket. No upgrade-insecure-requests:
 * the phone reaches the LAN mode over plain http (README, "Use it from your phone").
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const security = [
  // Nothing may frame the app (clickjacking an Approve or Delete), in old browsers too.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Full referrer for the app's own requests (keeps Origin on its form posts), none for other sites.
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [
      // "/(.*)", not "/:path*": Next matches sources strictly, and "/:path*" skips "/" itself.
      { source: "/(.*)", headers: security },
      // An uploaded syllabus sets its own policy (lib/http uploadHeaders): a PDF needs the browser's
      // viewer, and config headers would override the route's.
      { source: "/:path((?!api/syllabus/[^/]+/file/?$).*)", headers: [{ key: "Content-Security-Policy", value: csp }] },
    ];
  },
  experimental: {
    // src/proxy.ts makes Next buffer each request body for it, cut at this size; it must stay
    // above lib/http MAX_UPLOAD_BYTES (26 MB) so a full-size syllabus upload arrives whole.
    proxyClientMaxBodySize: "27mb",
  },
  // Lets a verification build run without touching the .next folder of a running server.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  devIndicators: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
