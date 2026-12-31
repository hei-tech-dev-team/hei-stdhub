const proxySecret = process.env.AUTH_PROXY_SECRET;

module.exports = function clientIp(req, res, next) {
  const forwarded = req.headers["x-forwarded-for"];
  const secret = req.headers["x-proxy-secret"];
  // Render sets RENDER. Its Cloudflare edge writes this header and refuses a request that already
  // has it; req.ip there is an internal 10.x address. Anywhere else a client could forge it.
  const edgeIp = process.env.RENDER && req.headers["cf-connecting-ip"];

  if (proxySecret && secret === proxySecret && typeof forwarded === "string") {
    req.clientIp = forwarded.split(",")[0].trim().slice(0, 64);
  } else {
    req.clientIp = String(edgeIp || req.ip || req.socket?.remoteAddress || "").slice(0, 64);
  }

  next();
};
