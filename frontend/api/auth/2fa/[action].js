// Outside Next.js, Vercel sends only one path segment to ../[...path].js:
// /api/auth/2fa/* needs its own file to reach the same proxy.
export { default } from "../[...path].js";

export const config = { maxDuration: 30 };
