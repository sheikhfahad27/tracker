const http = require("http");
const fs = require("fs");
const path = require("path");
const {
  sendJson,
  handleRequestsCollection,
  handleRequestItem,
  handleShareSubmit,
} = require("./lib/handlers");

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const { pathname } = url;

  if (req.method === "GET" && (pathname === "/" || pathname === "/dashboard.html")) {
    return serveFile(res, path.join(PUBLIC_DIR, "dashboard.html"));
  }

  if (req.method === "GET" && pathname === "/styles.css") {
    return serveFile(res, path.join(PUBLIC_DIR, "styles.css"));
  }

  if (req.method === "GET" && (pathname.startsWith("/share/") || pathname === "/share.html")) {
    return serveFile(res, path.join(PUBLIC_DIR, "share.html"));
  }

  if (pathname === "/api/requests") {
    return handleRequestsCollection(req, res);
  }

  const requestMatch = pathname.match(/^\/api\/requests\/([^/]+)$/);
  if (requestMatch) {
    return handleRequestItem(req, res, requestMatch[1]);
  }

  const shareMatch = pathname.match(/^\/api\/share\/([^/]+)$/);
  if (shareMatch) {
    return handleShareSubmit(req, res, shareMatch[1]);
  }

  return sendJson(res, 404, { error: "Endpoint not found." });
});

server.listen(PORT, () => {
  console.log(`Consent Location Share running at http://localhost:${PORT}`);
});
