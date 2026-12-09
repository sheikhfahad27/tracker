const store = require("./store");

const MAX_BODY_BYTES = 16 * 1024;
const MAX_SHARE_BODY_BYTES = 2 * 1024 * 1024;
const MAX_PHOTOS = 2;
const MAX_PHOTO_DATA_URL_LENGTH = 700 * 1024;
const PHOTO_DATA_URL_REGEX = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const TOKEN_REGEX = /^[a-f0-9]{32}$/;

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  if (req.body && typeof req.body === "object") {
    return Promise.resolve(req.body);
  }
  if (typeof req.body === "string") {
    if (Buffer.byteLength(req.body, "utf8") > maxBytes) {
      return Promise.reject(new Error("Payload too large"));
    }
    try {
      return Promise.resolve(req.body ? JSON.parse(req.body) : {});
    } catch {
      return Promise.reject(new Error("Invalid JSON"));
    }
  }

  return new Promise((resolve, reject) => {
    let size = 0;
    let rejected = false;
    const chunks = [];
    req.on("data", (chunk) => {
      if (rejected) return;
      size += chunk.length;
      if (size > maxBytes) {
        rejected = true;
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (rejected) return;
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

function sanitizePhotos(rawPhotos) {
  if (rawPhotos === undefined || rawPhotos === null) {
    return [];
  }
  if (!Array.isArray(rawPhotos)) {
    throw new Error("Photos must be an array.");
  }
  if (rawPhotos.length > MAX_PHOTOS) {
    throw new Error(`You can share at most ${MAX_PHOTOS} photos.`);
  }

  return rawPhotos.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new Error(`Photo #${index + 1} is invalid.`);
    }
    const dataUrl = typeof item.dataUrl === "string" ? item.dataUrl.trim() : "";
    if (!PHOTO_DATA_URL_REGEX.test(dataUrl)) {
      throw new Error(`Photo #${index + 1} must be a valid JPEG, PNG, WebP, or GIF image.`);
    }
    if (dataUrl.length > MAX_PHOTO_DATA_URL_LENGTH) {
      throw new Error(`Photo #${index + 1} is too large after compression.`);
    }
    const rawName = typeof item.name === "string" ? item.name.trim() : "";
    const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || `photo-${index + 1}.jpg`;
    return { name: safeName, dataUrl };
  });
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
      const allowPhotos = body.allowPhotos !== false;

      if (!requesterName) {
        return sendJson(res, 400, { error: "Requester name is required." });
      }

      const request = await store.createRequest({ requesterName, purpose, allowPhotos });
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
          allowPhotos: record.allowPhotos !== false,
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
    if (record.status === "declined") {
      return sendJson(res, 409, { error: "This request has already been declined." });
    }

    let body;
    try {
      body = await readJsonBody(req, MAX_SHARE_BODY_BYTES);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }

    if (body.declined === true) {
      if (record.status !== "pending") {
        return sendJson(res, 409, { error: `This request has already been ${record.status}.` });
      }
      record.status = "declined";
      record.respondedAt = Date.now();
      await store.saveRequest(record);
      return sendJson(res, 200, { status: "declined" });
    }

    let photos = [];
    try {
      photos = sanitizePhotos(body.photos);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }

    if (photos.length > 0 && record.allowPhotos === false) {
      return sendJson(res, 400, { error: "Photo sharing is not enabled for this request." });
    }

    const hasLocationFields = body.latitude !== undefined || body.longitude !== undefined;
    if (hasLocationFields && (!isValidCoordinate(body.latitude, -90, 90) || !isValidCoordinate(body.longitude, -180, 180))) {
      return sendJson(res, 400, { error: "Valid latitude and longitude are required." });
    }

    if (!hasLocationFields && photos.length === 0) {
      return sendJson(res, 400, { error: "Please share your location or select 1 to 2 photos." });
    }

    if (record.status === "shared") {
      const existingPhotos = Array.isArray(record.photos) ? record.photos : [];
      const canAttachPhotos =
        record.allowPhotos !== false &&
        existingPhotos.length === 0 &&
        !hasLocationFields &&
        photos.length > 0;

      if (!canAttachPhotos) {
        return sendJson(res, 409, { error: "This request has already been shared." });
      }

      record.photos = photos;
      record.respondedAt = Date.now();
      await store.saveRequest(record);
      return sendJson(res, 200, { status: "shared" });
    }

    if (record.status !== "pending") {
      return sendJson(res, 409, { error: `This request has already been ${record.status}.` });
    }

    const now = Date.now();
    record.status = "shared";
    record.respondedAt = now;
    record.location = hasLocationFields
      ? {
          latitude: body.latitude,
          longitude: body.longitude,
          accuracy: typeof body.accuracy === "number" && Number.isFinite(body.accuracy) ? Math.round(body.accuracy) : null,
          sharedAt: now,
        }
      : null;
    record.photos = photos;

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
