const { Op } = require('sequelize');
const { Message, Employee } = require('../models');
const { handleAIQuery, parseVoiceToForm } = require('../services/aiService');
const aiQueue = require('../services/aiQueueService');
const redisClient = require('../config/redisClient');

const ALLOWED_MESSAGE_TYPES = new Set(['text', 'image', 'file']);
const MAX_CONTENT_LENGTH = 5000;
const MAX_VOICE_TEXT_LENGTH = 2000;
const MAX_AI_HISTORY_ITEMS = 20;
const MAX_AI_HISTORY_ITEM_LENGTH = 1000;
const DEFAULT_HISTORY_LIMIT = 200;
const MAX_HISTORY_LIMIT = 500;
const AI_RATE_LIMIT_MAX = 15;
const AI_RATE_LIMIT_WINDOW_SEC = 60;
const QUEUE_TIMEOUT_MS = 1000;

const isValidFileUrl = (url) => {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  // Cho phép đường dẫn nội bộ /uploads/... (chặn path traversal ..)
  if (trimmed.startsWith('/uploads/') && !trimmed.includes('..')) {
    return true;
  }
  // Hoặc URL http/https hợp lệ (chặn javascript:, data:, vbscript:...)
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
};

const sanitizeAiHistory = (history) => {
  if (!Array.isArray(history)) return [];
  return history
    .slice(-MAX_AI_HISTORY_ITEMS)
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const sanitized = {};
      if (typeof item.role === 'string') sanitized.role = item.role.slice(0, 32);
      if (typeof item.sender === 'string') sanitized.sender = item.sender.slice(0, 32);
      if (typeof item.senderId === 'string') sanitized.senderId = item.senderId.slice(0, 32);
      if (typeof item.content === 'string') sanitized.content = item.content.slice(0, MAX_AI_HISTORY_ITEM_LENGTH);
      if (typeof item.text === 'string') sanitized.text = item.text.slice(0, MAX_AI_HISTORY_ITEM_LENGTH);
      return sanitized;
    });
};

const MAX_AI_NOTIFICATIONS = 15;
const sanitizeAiNotifications = (notifications) => {
  if (!Array.isArray(notifications)) return [];
  return notifications
    .slice(0, MAX_AI_NOTIFICATIONS)
    .filter((n) => n && typeof n === 'object')
    .map((n) => {
      const safeMeta = {};
      if (n.actionMeta && typeof n.actionMeta === 'object') {
        for (const [k, v] of Object.entries(n.actionMeta)) {
          if (typeof v === 'string') safeMeta[k.slice(0, 40)] = v.slice(0, 300);
          else if (typeof v === 'number' || typeof v === 'boolean') safeMeta[k.slice(0, 40)] = v;
        }
      }
      return {
        id: String(n.id ?? '').slice(0, 64),
        type: String(n.type ?? 'system').slice(0, 32),
        title: String(n.title ?? '').slice(0, 200),
        message: String(n.message ?? '').slice(0, 500),
        link: String(n.link ?? '').slice(0, 300),
        read: Boolean(n.read),
        time: String(n.time ?? '').slice(0, 64),
        actionMeta: safeMeta
      };
    });
};

const checkAiRateLimit = async (userId, actionKey = 'ai') => {
  if (!redisClient?.isReady) return { allowed: true };
  try {
    const key = `ratelimit:chat:${actionKey}:${userId}`;
    const count = await redisClient.incr(key);
    if (count === 1) {
      await redisClient.expire(key, AI_RATE_LIMIT_WINDOW_SEC);
    }
    if (count > AI_RATE_LIMIT_MAX) {
      const ttl = await redisClient.ttl(key);
      return { allowed: false, retryAfter: ttl > 0 ? ttl : AI_RATE_LIMIT_WINDOW_SEC };
    }
    return { allowed: true };
  } catch (err) {
    console.warn('[Chat] AI rate limit check error:', err.message);
    return { allowed: true };
  }
};

class ChatController {
  // Lấy lịch sử trò chuyện 1-1 giữa người dùng hiện tại và đối tác (partnerId)
  // Hỗ trợ giới hạn số tin gần nhất (?limit=200&beforeId=...) để tránh kéo hàng chục nghìn dòng
  // GET /api/chat/history/:partnerId
  static async getHistory(req, res) {
    try {
      const currentUserId = String(req.user.id);
      const partnerId = String(req.params.partnerId || '').trim();
      if (!partnerId) {
        return res.status(400).json({ message: 'Thiếu mã đối tác trò chuyện' });
      }

      const rawLimit = Number(req.query.limit);
      const limit = Number.isInteger(rawLimit) && rawLimit > 0
        ? Math.min(rawLimit, MAX_HISTORY_LIMIT)
        : DEFAULT_HISTORY_LIMIT;

      const where = {
        [Op.or]: [
          { senderId: currentUserId, receiverId: partnerId },
          { senderId: partnerId, receiverId: currentUserId }
        ]
      };

      if (req.query.beforeId !== undefined && req.query.beforeId !== '') {
        const beforeId = Number(req.query.beforeId);
        if (!Number.isInteger(beforeId) || beforeId <= 0) {
          return res.status(400).json({ message: 'beforeId không hợp lệ' });
        }
        where.id = { [Op.lt]: beforeId };
      }

      // Lấy N tin nhắn mới nhất rồi đảo ngược để trả theo thứ tự thời gian tăng dần (tương thích UI)
      const latestMessages = await Message.findAll({
        where,
        order: [['createdAt', 'DESC'], ['id', 'DESC']],
        limit,
        include: [
          {
            model: Message,
            as: 'replyTo',
            attributes: ['id', 'content', 'type', 'fileUrl', 'senderId']
          }
        ]
      });

      return res.status(200).json(latestMessages.reverse());
    } catch (error) {
      console.error('[Chat] Lỗi lấy lịch sử chat:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Gửi tin nhắn trò chuyện (giữa 2 người dùng hoặc với Trợ lý AI)
  // FIX: Chống IDOR trên replyToId, validate fileUrl/type/content/receiverId, bỏ query thừa, chống AI trả lời 2 lần & rate-limit AI
  // POST /api/chat/send
  static async sendMessage(req, res) {
    try {
      const currentUserId = String(req.user.id);
      const {
        receiverId,
        content,
        type = 'text',
        fileUrl,
        replyToId,
        history,
        currentPath,
        notifications
      } = req.body;

      const targetReceiverId = String(receiverId || '').trim();
      if (!targetReceiverId) {
        return res.status(400).json({ message: 'Thiếu người nhận tin nhắn' });
      }

      if (!ALLOWED_MESSAGE_TYPES.has(type)) {
        return res.status(400).json({ message: 'Loại tin nhắn không hợp lệ (chỉ hỗ trợ text, image, file)' });
      }

      const cleanContent = typeof content === 'string' ? content.trim() : '';
      if (type === 'text' && !cleanContent) {
        return res.status(400).json({ message: 'Nội dung tin nhắn không được để trống' });
      }
      if (cleanContent.length > MAX_CONTENT_LENGTH) {
        return res.status(400).json({ message: `Nội dung tin nhắn vượt quá giới hạn ${MAX_CONTENT_LENGTH} ký tự` });
      }

      let cleanFileUrl = null;
      if (fileUrl !== undefined && fileUrl !== null && fileUrl !== '') {
        if (!isValidFileUrl(fileUrl)) {
          return res.status(400).json({ message: 'Đường dẫn tệp đính kèm không hợp lệ' });
        }
        cleanFileUrl = String(fileUrl).trim();
      } else if (type !== 'text') {
        return res.status(400).json({ message: 'Thiếu đường dẫn tệp đính kèm' });
      }

      // 1. Kiểm tra người nhận hợp lệ (nếu không phải ai-bot)
      if (targetReceiverId !== 'ai-bot') {
        const targetEmployee = await Employee.findOne({
          where: { id: targetReceiverId, isDeleted: false },
          attributes: ['id']
        });
        if (!targetEmployee) {
          return res.status(404).json({ message: 'Không tìm thấy người nhận tin nhắn' });
        }
      } else {
        // Rate limit cho AI chat
        const rateCheck = await checkAiRateLimit(currentUserId, 'bot');
        if (!rateCheck.allowed) {
          return res.status(429).json({
            message: 'Bạn gửi yêu cầu cho Trợ lý AI quá nhanh. Vui lòng thử lại sau ít giây.',
            retryAfter: rateCheck.retryAfter
          });
        }
      }

      // 2. Chống IDOR: Nếu có replyToId, bắt buộc tin nhắn gốc phải thuộc đúng cuộc trò chuyện này
      let parsedReplyToId = null;
      let replyToRecord = null;
      if (replyToId !== undefined && replyToId !== null && replyToId !== '') {
        parsedReplyToId = Number(replyToId);
        if (!Number.isInteger(parsedReplyToId) || parsedReplyToId <= 0) {
          return res.status(400).json({ message: 'Mã tin nhắn trích dẫn không hợp lệ' });
        }

        replyToRecord = await Message.findOne({
          where: {
            id: parsedReplyToId,
            [Op.or]: [
              { senderId: currentUserId, receiverId: targetReceiverId },
              { senderId: targetReceiverId, receiverId: currentUserId }
            ]
          },
          attributes: ['id', 'content', 'type', 'fileUrl', 'senderId']
        });

        if (!replyToRecord) {
          return res.status(403).json({
            message: 'Không có quyền trích dẫn tin nhắn không thuộc cuộc trò chuyện này'
          });
        }
      }

      // 3. Lưu tin nhắn mới vào CSDL (không cần query findByPk thừa vì đã có replyToRecord)
      const createdMessage = await Message.create({
        senderId: currentUserId,
        receiverId: targetReceiverId,
        content: cleanContent,
        type,
        fileUrl: cleanFileUrl,
        replyToId: parsedReplyToId
      });

      const sentMessage = {
        ...createdMessage.toJSON(),
        replyTo: replyToRecord ? replyToRecord.toJSON() : null
      };

      // 4. Nếu người nhận là AI Bot
      if (targetReceiverId === 'ai-bot') {
        const userRoles = req.user.roles || [req.user.role];
        const safeHistory = sanitizeAiHistory(history);
        const safePath = typeof currentPath === 'string' ? currentPath.slice(0, 200) : '';
        const safeNotifications = sanitizeAiNotifications(notifications);

        const runAIDirect = async () => {
          try {
            const aiResponse = await handleAIQuery(currentUserId, cleanContent, userRoles, safeHistory, safePath, safeNotifications);
            const aiMsg = await Message.create({
              senderId: 'ai-bot',
              receiverId: currentUserId,
              content: aiResponse
            });
            const io = req.app.get('io') || global.io;
            if (io) {
              io.to(currentUserId).emit('ai_response', aiMsg);
            }
          } catch (directErr) {
            console.error('[Chat] Lỗi xử lý AI trực tiếp:', directErr);
            const io = req.app.get('io') || global.io;
            if (io) {
              io.to(currentUserId).emit('ai_response', {
                content: '❌ Trợ lý AI hiện đang bận hoặc gặp lỗi (Rate limit). Vui lòng thử lại sau.'
              });
            }
          }
        };

        // Chống chạy trùng 2 lần (Queue + Direct) và dọn timer sạch sẽ
        let timedOut = false;
        let timeoutHandle = null;
        try {
          const queuePromise = aiQueue.add({
            source: 'web',
            userId: currentUserId,
            content: cleanContent,
            userRoles,
            history: safeHistory,
            currentPath: safePath,
            notifications: safeNotifications
          }).then((job) => {
            // Nếu job vào queue sau khi đã timeout fallback thì hủy job để không trả lời 2 lần
            if (timedOut && job && typeof job.remove === 'function') {
              job.remove().catch(() => {});
            }
            return job;
          });

          const timeoutPromise = new Promise((_, reject) => {
            timeoutHandle = setTimeout(() => {
              timedOut = true;
              reject(new Error('Redis timeout'));
            }, QUEUE_TIMEOUT_MS);
          });

          await Promise.race([queuePromise, timeoutPromise]);
        } catch (queueErr) {
          console.warn('[Chat] Redis Queue không khả dụng, chuyển sang xử lý AI trực tiếp:', queueErr.message);
          setImmediate(runAIDirect);
        } finally {
          if (timeoutHandle) clearTimeout(timeoutHandle);
        }

        return res.status(202).json({
          message: 'Tin nhắn đang được xử lý',
          sentMessage
        });
      }

      // 5. Gửi cho đồng nghiệp: bắn sự kiện realtime tới phòng của receiverId
      const io = req.app.get('io');
      if (io) {
        io.to(targetReceiverId).emit('receive_message', sentMessage);
      }

      return res.status(201).json({
        message: 'Tin nhắn đã được lưu',
        sentMessage
      });
    } catch (error) {
      console.error('[Chat] Lỗi gửi tin nhắn:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Phân tích câu lệnh giọng nói (Voice to text) thành JSON biểu mẫu qua Gemini NLP
  // POST /api/chat/parse-voice
  static async parseVoiceCommand(req, res) {
    try {
      const rawText = req.body?.text;
      if (typeof rawText !== 'string' || !rawText.trim()) {
        return res.status(400).json({ message: 'Không có dữ liệu văn bản' });
      }
      const cleanText = rawText.trim();
      if (cleanText.length > MAX_VOICE_TEXT_LENGTH) {
        return res.status(400).json({ message: `Văn bản giọng nói vượt quá giới hạn ${MAX_VOICE_TEXT_LENGTH} ký tự` });
      }

      const rateCheck = await checkAiRateLimit(String(req.user.id), 'voice');
      if (!rateCheck.allowed) {
        return res.status(429).json({
          message: 'Bạn gửi yêu cầu phân tích giọng nói quá nhanh. Vui lòng thử lại sau ít giây.',
          retryAfter: rateCheck.retryAfter
        });
      }

      const result = await parseVoiceToForm(cleanText);
      return res.json(result);
    } catch (error) {
      console.error('[Chat] Lỗi parse voice command:', error);
      if (error.message && error.message.startsWith('RATE_LIMIT:')) {
        const delay = error.message.split(':')[1];
        return res.status(429).json({ message: 'Quá tải API', retryAfter: parseInt(delay, 10) || 60 });
      }
      return res.status(500).json({ message: 'Lỗi xử lý giọng nói' });
    }
  }
}

module.exports = ChatController;
