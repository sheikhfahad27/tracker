const crypto = require("crypto");

const REQUEST_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const REQUEST_TTL_MS = REQUEST_TTL_SECONDS * 1000;
const KEY_PREFIX = "location_share:req:";
const INDEX_KEY = "location_share:index";

// Local-only fallback when running `node server.js` without Redis env vars.
const memoryStore = new Map();

function getRedisConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    return { url: url.replace(/\/+$/, ""), token };
  }
  return null;
}

function assertStorageConfigured() {
  const redis = getRedisConfig();
  if (!redis && process.env.VERCEL) {
    const err = new Error(
      "Redis is not configured. Connect Upstash Redis (or Vercel KV) in your Vercel project settings."
    );
    err.statusCode = 500;
    throw err;
  }
  return redis;
}

async function redisCommand(redis, command) {
  const res = await fetch(redis.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${redis.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || `Redis error (${res.status})`);
  }
  return data.result;
}

async function redisPipeline(redis, commands) {
  const res = await fetch(`${redis.url}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${redis.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commands),
  });
  const data = await res.json();
  if (!res.ok || !Array.isArray(data)) {
    throw new Error((data && data.error) || `Redis pipeline error (${res.status})`);
  }
  return data.map((item) => {
    if (item.error) throw new Error(item.error);
    return item.result;
  });
}

function cleanupMemoryExpired() {
  const now = Date.now();
  for (const [token, record] of memoryStore.entries()) {
    if (record.expiresAt <= now) {
      memoryStore.delete(token);
    }
  }
}

async function createRequest({ requesterName, purpose, allowPhotos = true }) {
  const redis = assertStorageConfigured();
  const token = crypto.randomBytes(16).toString("hex");
  const now = Date.now();
  const record = {
    token,
    requesterName,
    purpose: purpose || "One-time location check-in",
    allowPhotos: Boolean(allowPhotos),
    status: "pending",
    createdAt: now,
    expiresAt: now + REQUEST_TTL_MS,
    location: null,
    photos: [],
  };

  if (!redis) {
    cleanupMemoryExpired();
    memoryStore.set(token, record);
    return record;
  }

  await redisPipeline(redis, [
    ["SET", `${KEY_PREFIX}${token}`, JSON.stringify(record), "EX", REQUEST_TTL_SECONDS],
    ["ZADD", INDEX_KEY, now, token],
  ]);

  return record;
}

async function getRequest(token) {
  const redis = assertStorageConfigured();

  if (!redis) {
    cleanupMemoryExpired();
    const record = memoryStore.get(token);
    return record ? { ...record } : null;
  }

  const raw = await redisCommand(redis, ["GET", `${KEY_PREFIX}${token}`]);
  if (!raw) return null;
  return JSON.parse(raw);
}

async function saveRequest(record) {
  const redis = assertStorageConfigured();
  const remainingSeconds = Math.max(1, Math.ceil((record.expiresAt - Date.now()) / 1000));

  if (!redis) {
    memoryStore.set(record.token, record);
    return record;
  }

  await redisCommand(redis, [
    "SET",
    `${KEY_PREFIX}${record.token}`,
    JSON.stringify(record),
    "EX",
    remainingSeconds,
  ]);
  return record;
}

async function deleteRequest(token) {
  const redis = assertStorageConfigured();

  if (!redis) {
    return memoryStore.delete(token);
  }

  const [deleted] = await redisPipeline(redis, [
    ["DEL", `${KEY_PREFIX}${token}`],
    ["ZREM", INDEX_KEY, token],
  ]);
  return deleted > 0;
}

async function listRequests() {
  const redis = assertStorageConfigured();

  if (!redis) {
    cleanupMemoryExpired();
    return Array.from(memoryStore.values())
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((item) => ({ ...item }));
  }

  const tokens = await redisCommand(redis, ["ZREVRANGE", INDEX_KEY, 0, 99]);
  if (!tokens || tokens.length === 0) return [];

  const keys = tokens.map((token) => `${KEY_PREFIX}${token}`);
  const values = await redisCommand(redis, ["MGET", ...keys]);

  const active = [];
  const staleTokens = [];
  const now = Date.now();

  tokens.forEach((token, idx) => {
    const raw = values[idx];
    if (!raw) {
      staleTokens.push(token);
      return;
    }
    const record = JSON.parse(raw);
    if (record.expiresAt <= now) {
      staleTokens.push(token);
      return;
    }
    active.push(record);
  });

  if (staleTokens.length > 0) {
    await redisCommand(redis, ["ZREM", INDEX_KEY, ...staleTokens]);
  }

  return active;
}

module.exports = {
  createRequest,
  getRequest,
  saveRequest,
  deleteRequest,
  listRequests,
};
