// Vercel project config (Root Directory = frontend). Evaluated at build time,
// so the CSP can allow the API origin from VITE_API_URL instead of hardcoding it (#141).

export function apiOrigins(apiUrl) {
  if (!apiUrl) return [];
  const { protocol, host } = new URL(apiUrl);
  return [`${protocol}//${host}`, `${protocol === "https:" ? "wss:" : "ws:"}//${host}`];
}

export function contentSecurityPolicy(apiUrl) {
  const [api = "", ws = ""] = apiOrigins(apiUrl);
  const cloudinary = "https://res.cloudinary.com";
  const heiLogo = "https://hei.school"; // src/assets/logos.js
  return [
    "default-src 'self'",
    "script-src 'self'",
    // React and some components set inline styles; scripts stay strict.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    `img-src 'self' data: blob: ${cloudinary} ${heiLogo} ${api}`,
    `media-src 'self' blob: ${cloudinary} ${api} https://assets.mixkit.co`,
    `connect-src 'self' ${api} ${ws} ${cloudinary}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ]
    .map((directive) => directive.replace(/\s+/g, " ").trim())
    .join("; ");
}

const apiUrl = process.env.VITE_API_URL;
// Without it the CSP would block every API call: fail the deploy, not the users.
if (process.env.VERCEL && !apiUrl) throw new Error("VITE_API_URL must be set for the CSP (#141).");

export const config = {
  headers: [
    {
      source: "/(.*)",
      headers: [
        { key: "Content-Security-Policy", value: contentSecurityPolicy(apiUrl) },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        {
          key: "Permissions-Policy",
          value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
        },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      ],
    },
    {
      source: "/sitemap.xml",
      headers: [{ key: "Content-Type", value: "application/xml" }],
    },
  ],
  // SPA fallback, except /api/*: the auth proxy function (api/auth/[...path].js)
  // must not be served index.html.
  rewrites: [{ source: "/((?!api/).*)", destination: "/index.html" }],
};
