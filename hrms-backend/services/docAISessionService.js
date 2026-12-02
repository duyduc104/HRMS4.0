// Service luu tru phien hoi dap AI da van ban theo Session Dang Nhap cua nguoi dung (Redis + In-Memory Fallback)
// Giai thich code khong thuan:
// - TUYET DOI KHONG luu vao SQL Server de tranh phinh to CSDL khi nhieu nhan vien chat voi AI tren nhieu tai lieu.
// - Key duoc dinh danh theo cap (userId + loginSessionId trich tu JWT loginTime/iat) => moi phien dang nhap co vung nho rieng.
// - Tu dong gan TTL bang thoi gian song con lai cua JWT (mac dinh 8 gio): het phien dang nhap hoac dang nhap lai la du lieu cu tu het han.
// - Neu Redis tam thoi khong phan hoi, tu dong fallback sang bo nho RAM co TTL de tinh nang luon hoat dong muot ma.

const redisClient = require('../config/redisClient');

const DEFAULT_TTL_SECONDS = 8 * 60 * 60; // 8 gio
const MAX_MESSAGES_PER_SESSION = 60;
const REDIS_OP_TIMEOUT_MS = 500;

// Fallback luu tren RAM khi Redis chua bat hoac mat ket noi
const memorySessions = new Map();

function buildSessionKey(user) {
  const userId = String(user?.id || 'anonymous');
  const sessionId = String(user?.loginSessionId || 'default');
  return `doc_ai_session:${userId}:${sessionId}`;
}

function computeTtlSeconds(user) {
  if (user?.tokenExp && Number.isFinite(Number(user.tokenExp))) {
    const remaining = Math.floor(Number(user.tokenExp) - Date.now() / 1000);
    return Math.max(remaining, 60);
  }
  return DEFAULT_TTL_SECONDS;
}

function pruneExpiredMemorySessions() {
  const now = Date.now();
  for (const [key, entry] of memorySessions.entries()) {
    if (entry.expiresAt <= now) {
      memorySessions.delete(key);
    }
  }
}

async function withTimeout(promise, ms = REDIS_OP_TIMEOUT_MS) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Redis session timeout')), ms))
  ]);
}

function normalizeSessionPayload(data = {}) {
  const documentIds = Array.isArray(data.documentIds)
    ? Array.from(new Set(data.documentIds.map((id) => String(id)).filter(Boolean))).slice(0, 4)
    : [];

  const messages = Array.isArray(data.messages)
    ? data.messages
        .filter((m) => m && (m.sender === 'user' || m.sender === 'ai') && typeof m.text === 'string')
        .slice(-MAX_MESSAGES_PER_SESSION)
        .map((m) => ({
          id: String(m.id || Date.now()),
          sender: m.sender,
          text: m.text,
          createdAt: m.createdAt || new Date().toISOString()
        }))
    : [];

  return {
    documentIds,
    messages,
    updatedAt: new Date().toISOString()
  };
}

async function getSession(user) {
  const key = buildSessionKey(user);

  if (redisClient && redisClient.isReady) {
    try {
      const raw = await withTimeout(redisClient.get(key));
      if (raw) {
        return normalizeSessionPayload(JSON.parse(raw));
      }
    } catch (err) {
      console.warn('[DocAI Session] Không đọc được từ Redis, chuyển sang RAM fallback:', err.message);
    }
  }

  pruneExpiredMemorySessions();
  const memEntry = memorySessions.get(key);
  if (memEntry && memEntry.expiresAt > Date.now()) {
    return normalizeSessionPayload(memEntry.value);
  }

  return { documentIds: [], messages: [], updatedAt: null };
}

async function saveSession(user, payload) {
  const key = buildSessionKey(user);
  const ttlSeconds = computeTtlSeconds(user);
  const normalized = normalizeSessionPayload(payload);

  // Luon cap nhat ban sao tren RAM de doc tuc thi neu Redis chap chon
  pruneExpiredMemorySessions();
  memorySessions.set(key, {
    value: normalized,
    expiresAt: Date.now() + ttlSeconds * 1000
  });

  if (redisClient && redisClient.isReady) {
    try {
      await withTimeout(
        redisClient.set(key, JSON.stringify(normalized), { EX: ttlSeconds })
      );
    } catch (err) {
      console.warn('[DocAI Session] Không ghi được vào Redis, đã lưu trên RAM fallback:', err.message);
    }
  }

  return normalized;
}

async function updateSessionDocuments(user, documentIds) {
  const current = await getSession(user);
  return saveSession(user, {
    documentIds,
    messages: current.messages
  });
}

async function clearSession(user) {
  const key = buildSessionKey(user);
  memorySessions.delete(key);

  if (redisClient && redisClient.isReady) {
    try {
      await withTimeout(redisClient.del(key));
    } catch (err) {
      console.warn('[DocAI Session] Lỗi xóa key trên Redis:', err.message);
    }
  }

  return { cleared: true };
}

module.exports = {
  buildSessionKey,
  getSession,
  saveSession,
  updateSessionDocuments,
  clearSession,
  MAX_MESSAGES_PER_SESSION
};
