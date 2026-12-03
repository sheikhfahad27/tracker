const store = require("./store");

const MAX_BODY_BYTES = 16 * 1024;
const TOKEN_REGEX = /^[a-f0-9]{32}$/;

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  if (req.body && typeof req.body === "object") {
    return Promise.resolve(req.body);
  }
  if (typeof req.body === "string") {
    try {
      return Promise.resolve(req.body ? JSON.parse(req.body) : {});
    } catch {
      return Promise.reject(new Error("Invalid JSON"));
    }
  }

  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function isValidCoordinate(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function handleError(res, err) {
  const status = err.statusCode || 500;
  sendJson(res, status, { error: err.message || "Internal server error." });
}

async function handleRequestsCollection(req, res) {
  try {
    if (req.method === "GET") {
      const requests = await store.listRequests();
      return sendJson(res, 200, { requests });
    }

    if (req.method === "POST") {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }

      const requesterName = String(body.requesterName || "").trim().slice(0, 60);
      const purpose = String(body.purpose || "").trim().slice(0, 140);

      if (!requesterName) {
        return sendJson(res, 400, { error: "Requester name is required." });
      }

      const request = await store.createRequest({ requesterName, purpose });
      return sendJson(res, 201, { request });
    }

    return sendJson(res, 405, { error: "Method not allowed." });
  } catch (err) {
    return handleError(res, err);
  }
}

async function handleRequestItem(req, res, token) {
  if (!TOKEN_REGEX.test(token || "")) {
    return sendJson(res, 404, { error: "This location request link is invalid or expired." });
  }

  try {
    if (req.method === "GET") {
      const record = await store.getRequest(token);
      if (!record) {
        return sendJson(res, 404, { error: "This location request link is invalid or expired." });
      }
      return sendJson(res, 200, {
        request: {
          token: record.token,
          requesterName: record.requesterName,
          purpose: record.purpose,
          status: record.status,
          expiresAt: record.expiresAt,
        },
      });
    }

    if (req.method === "DELETE") {
      const deleted = await store.deleteRequest(token);
      if (!deleted) {
        return sendJson(res, 404, { error: "Request not found." });
      }
      return sendJson(res, 200, { deleted: true });
    }

    return sendJson(res, 405, { error: "Method not allowed." });
  } catch (err) {
    return handleError(res, err);
  }
}

async function handleShareSubmit(req, res, token) {
  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "Method not allowed." });
  }
  if (!TOKEN_REGEX.test(token || "")) {
    return sendJson(res, 404, { error: "This location request link is invalid or expired." });
  }

  try {
    const record = await store.getRequest(token);
    if (!record) {
      return sendJson(res, 404, { error: "This location request link is invalid or expired." });
    }
    if (record.status !== "pending") {
      return sendJson(res, 409, { error: `This request has already been ${record.status}.` });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }

    if (body.declined === true) {
      record.status = "declined";
      record.respondedAt = Date.now();
      await store.saveRequest(record);
      return sendJson(res, 200, { status: "declined" });
    }

    const { latitude, longitude, accuracy } = body;
    if (!isValidCoordinate(latitude, -90, 90) || !isValidCoordinate(longitude, -180, 180)) {
      return sendJson(res, 400, { error: "Valid latitude and longitude are required." });
    }

    record.status = "shared";
    record.respondedAt = Date.now();
    record.location = {
      latitude,
      longitude,
      accuracy: typeof accuracy === "number" && Number.isFinite(accuracy) ? Math.round(accuracy) : null,
      sharedAt: record.respondedAt,
    };

    await store.saveRequest(record);
    return sendJson(res, 200, { status: "shared" });
  } catch (err) {
    return handleError(res, err);
  }
}

module.exports = {
  sendJson,
  handleRequestsCollection,
  handleRequestItem,
  handleShareSubmit,
};
