const aiService = require('../services/aiService');
const redisClient = require('../config/redisClient');

const MAX_SCAM_TEXT_LENGTH = 10000;
const MAX_IMAGE_BASE64_LENGTH = 14 * 1024 * 1024; // ~10MB file gốc sau khi encode base64
const ALLOWED_VISION_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf'
]);
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_SEC = 60;

async function checkSecurityAiRateLimit(userId, action) {
  if (!redisClient?.isReady) return { allowed: true };
  try {
    const key = `ratelimit:security_ai:${action}:${userId}`;
    const count = await redisClient.incr(key);
    if (count === 1) {
      await redisClient.expire(key, RATE_LIMIT_WINDOW_SEC);
    }
    if (count > RATE_LIMIT_MAX) {
      const ttl = await redisClient.ttl(key);
      return { allowed: false, retryAfter: ttl > 0 ? ttl : RATE_LIMIT_WINDOW_SEC };
    }
    return { allowed: true };
  } catch (err) {
    console.warn('[SecurityAI] Rate limit error:', err.message);
    return { allowed: true };
  }
}

// === 1. Kiểm tra văn bản / email / tin nhắn lừa đảo (Phishing / Scam Detection) ===
// POST /api/security-ai/check-scam
exports.checkScamText = async (req, res) => {
  try {
    const rawText = req.body?.text;
    const cleanText = typeof rawText === 'string' ? rawText.trim() : '';
    if (!cleanText) {
      return res.status(400).json({ success: false, message: 'Vui lòng cung cấp văn bản cần phân tích.' });
    }
    if (cleanText.length > MAX_SCAM_TEXT_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `Văn bản cần phân tích vượt quá giới hạn ${MAX_SCAM_TEXT_LENGTH} ký tự.`
      });
    }

    const rateCheck = await checkSecurityAiRateLimit(String(req.user.id), 'scam');
    if (!rateCheck.allowed) {
      return res.status(429).json({
        success: false,
        message: 'Bạn gửi yêu cầu kiểm tra lừa đảo quá nhanh. Vui lòng thử lại sau ít giây.',
        retryAfter: rateCheck.retryAfter
      });
    }

    const result = await aiService.detectScamText(cleanText);
    if (!result || result.error) {
      return res.status(500).json({ success: false, message: result?.error || 'Lỗi khi phân tích lừa đảo.' });
    }

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error('Lỗi khi kiểm tra lừa đảo:', error);
    return res.status(500).json({ success: false, message: 'Lỗi server khi kiểm tra lừa đảo.' });
  }
};

// === 2. Xác thực giấy tờ tùy thân (CCCD, Hộ chiếu, Hóa đơn) bằng Gemini Vision AI ===
// POST /api/security-ai/verify-document
exports.verifyDocument = async (req, res) => {
  try {
    const { imageBase64, mimeType } = req.body || {};
    if (typeof imageBase64 !== 'string' || !imageBase64.trim()) {
      return res.status(400).json({ success: false, message: 'Vui lòng cung cấp ảnh (base64).' });
    }

    const trimmedBase64 = imageBase64.trim();
    if (trimmedBase64.length > MAX_IMAGE_BASE64_LENGTH) {
      return res.status(400).json({
        success: false,
        message: 'Kích thước ảnh vượt quá giới hạn cho phép (tối đa ~10MB).'
      });
    }

    const normalizedMime = typeof mimeType === 'string' && mimeType.trim()
      ? mimeType.trim().toLowerCase()
      : 'image/jpeg';
    if (!ALLOWED_VISION_MIMES.has(normalizedMime)) {
      return res.status(400).json({
        success: false,
        message: 'Định dạng ảnh không được hỗ trợ (chỉ nhận JPEG, PNG, WEBP, GIF, PDF).'
      });
    }

    // Tách phần payload base64 thuần để kiểm tra cơ bản
    const rawPayload = trimmedBase64.includes('base64,')
      ? trimmedBase64.split('base64,')[1]
      : trimmedBase64;
    if (!rawPayload || rawPayload.length < 32) {
      return res.status(400).json({ success: false, message: 'Dữ liệu ảnh base64 không hợp lệ.' });
    }

    const rateCheck = await checkSecurityAiRateLimit(String(req.user.id), 'verify');
    if (!rateCheck.allowed) {
      return res.status(429).json({
        success: false,
        message: 'Bạn gửi yêu cầu kiểm tra giấy tờ quá nhanh. Vui lòng thử lại sau ít giây.',
        retryAfter: rateCheck.retryAfter
      });
    }

    const effectiveMime = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;
    const result = await aiService.analyzeDocument(trimmedBase64, effectiveMime);
    if (!result || result.error) {
      return res.status(500).json({ success: false, message: result?.error || 'Lỗi khi kiểm tra giấy tờ.' });
    }

    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    console.error('Lỗi khi kiểm tra giấy tờ:', error);
    return res.status(500).json({ success: false, message: 'Lỗi server khi kiểm tra giấy tờ.' });
  }
};
