const { Document, DocumentCategory, Employee } = require('../models');
const { Op } = require('sequelize');
const elasticService = require('../services/elasticService');
const elasticQueueService = require('../services/elasticQueueService');
const docAISessionService = require('../services/docAISessionService');
const redisClient = require('../config/redisClient');
const { GoogleGenAI } = require('@google/genai');
const pdfParse = require('pdf-parse');
const mammoth = require('mammoth');
const ExcelJS = require('exceljs');
const { removeAccents } = require('../utils/stringUtils');
const fs = require('fs');
const path = require('path');

const apiKey = process.env.GEMINI_API_KEY;
const AI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
let ai;
if (apiKey) {
  ai = new GoogleGenAI({ apiKey });
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_VISIBILITIES = new Set(['PUBLIC', 'PRIVATE']);
const VALID_STATUSES = new Set(['DRAFT', 'SCHEDULED', 'PUBLISHED']);
const SAFE_INLINE_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'text/plain'
]);

const STORAGE_DOCUMENTS_DIR = path.resolve(__dirname, '../storage/documents');
const PUBLIC_UPLOADS_DIR = path.resolve(__dirname, '../public/uploads');

const MAX_TITLE_LENGTH = 255;
const MAX_KEYWORD_LENGTH = 200;
const MAX_PAGE_LIMIT = 100;
const UNPAGINATED_SAFETY_LIMIT = 200;
const MAX_MULTI_DOC_COUNT = 4;
const MAX_CHARS_PER_DOC = 60000;
const MAX_QUESTION_LENGTH = 2000;
const MAX_AI_HISTORY_ITEMS = 20;
const MAX_HISTORY_MSG_CHARS = 2000;
const AI_RATE_LIMIT_MAX = 15;
const AI_RATE_LIMIT_WINDOW_SEC = 60;
const LIST_EXCLUDED_ATTRIBUTES = ['content', 'contentUnaccented'];

const isValidUuid = (value) => typeof value === 'string' && UUID_REGEX.test(value.trim());

const isPathInsideDir = (targetPath, allowedDir) => {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedDir = path.resolve(allowedDir);
  return resolvedTarget.startsWith(resolvedDir + path.sep);
};

// Phân giải đường dẫn vật lý an toàn (chặn Path Traversal, chỉ cho phép nằm trong storage/documents hoặc public/uploads)
function resolveDocumentFilePath(doc) {
  if (!doc || !doc.fileUrl) return null;

  const fileName = path.basename(String(doc.fileUrl));
  if (!fileName || fileName === '.' || fileName === '..') return null;

  // 1. Kiểm tra trong storage/documents (Thư mục bảo mật)
  const securePath = path.resolve(STORAGE_DOCUMENTS_DIR, fileName);
  if (isPathInsideDir(securePath, STORAGE_DOCUMENTS_DIR) && fs.existsSync(securePath)) {
    return securePath;
  }

  // 2. Kiểm tra trong public/uploads (File cũ tương thích ngược)
  const publicPath = path.resolve(PUBLIC_UPLOADS_DIR, fileName);
  if (isPathInsideDir(publicPath, PUBLIC_UPLOADS_DIR) && fs.existsSync(publicPath)) {
    return publicPath;
  }

  return null;
}

// Kiểm tra quyền truy cập tài liệu của người dùng
function userCanAccessDocument(doc, user) {
  if (!doc || !user) return false;

  const userRole = user.role ? user.role.toLowerCase().replace(/\s+/g, '_') : 'employee';
  const userRoles = (user.roles || []).map((r) => (typeof r === 'string' ? r : r.name || '').toLowerCase().replace(/\s+/g, '_'));
  const allUserRoles = [userRole, ...userRoles];
  const userDept = user.department ? user.department.toLowerCase().trim() : '';
  const userId = user.id ? user.id.toString() : '';

  if (allUserRoles.includes('admin')) return true;
  if (doc.senderId && doc.senderId.toString() === userId) return true;

  // Tài liệu chưa công bố (DRAFT / SCHEDULED) chỉ Admin hoặc người tạo mới được xem
  if (doc.status && doc.status !== 'PUBLISHED') return false;
  if (doc.visibility === 'PUBLIC') return true;

  const targetRoles = (doc.targetRoles || []).map((r) => (typeof r === 'string' ? r : '').toLowerCase().replace(/\s+/g, '_'));
  const targetDepartments = (doc.targetDepartments || []).map((d) => (typeof d === 'string' ? d : '').toLowerCase().trim());
  const targetEmployees = (doc.targetEmployees || []).map((e) => (typeof e === 'object' && e ? e.id : e).toString());

  if (targetEmployees.includes(userId)) return true;
  if (targetRoles.some((r) => allUserRoles.includes(r))) return true;
  if (userDept && targetDepartments.some((d) => d === userDept)) return true;

  return false;
}

// Rate limit theo user cho các endpoint hỏi đáp AI tài liệu
async function checkDocAiRateLimit(userId) {
  if (!redisClient?.isReady) return { allowed: true };
  try {
    const key = `ratelimit:doc_ai:${userId}`;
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
    console.warn('[DocumentAI] Rate limit error:', err.message);
    return { allowed: true };
  }
}

function sanitizeClientHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .slice(-MAX_AI_HISTORY_ITEMS)
    .filter((m) => m && (m.sender === 'user' || m.sender === 'ai' || m.role === 'user' || m.role === 'model'))
    .map((m, idx) => ({
      id: String(m.id || `hist-${idx}`),
      sender: m.sender === 'user' || m.role === 'user' ? 'user' : 'ai',
      text: String(m.text || m.content || '').slice(0, MAX_HISTORY_MSG_CHARS),
      createdAt: new Date().toISOString()
    }));
}

// Trích xuất văn bản thuần từ buffer tệp đính kèm (PDF, DOCX, XLSX, TXT)
async function extractTextFromBuffer(buffer, mimeType, fileName) {
  let extractedText = '';
  if (!buffer) return extractedText;
  try {
    const lowerName = String(fileName || '').toLowerCase();
    const isPDF = mimeType === 'application/pdf' || lowerName.endsWith('.pdf');
    const isDOCX = mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || lowerName.endsWith('.docx') || lowerName.endsWith('.doc');
    const isEXCEL = mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' || mimeType === 'application/vnd.ms-excel' || lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');
    const isTXT = mimeType === 'text/plain' || lowerName.endsWith('.txt');

    if (isPDF) {
      try {
        const data = await pdfParse(buffer);
        extractedText = data.text || '';
      } catch (err) {
        console.error('pdfParse error:', err.message);
      }
    } else if (isDOCX) {
      const result = await mammoth.extractRawText({ buffer });
      extractedText = result.value || '';
    } else if (isEXCEL) {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer);
      workbook.eachSheet((worksheet) => {
        worksheet.eachRow((row) => {
          extractedText += row.values.slice(1).join(' ') + '\n';
        });
      });
    } else if (isTXT) {
      extractedText = buffer.toString('utf-8');
    }
  } catch (err) {
    console.error('Lỗi khi parse file:', err.message);
  }
  return extractedText;
}

// Tạo mới tài liệu/công văn (có validate chặt & dọn file rác nếu ghi DB thất bại)
exports.createDocument = async (req, res) => {
  let writtenFilePath = null;
  try {
    const {
      title,
      visibility,
      targetDepartments,
      targetRoles,
      targetEmployees,
      status,
      scheduledPublishAt,
      categoryId
    } = req.body;

    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    if (!cleanTitle) {
      return res.status(400).json({ message: 'Vui lòng nhập tiêu đề tài liệu.' });
    }
    if (cleanTitle.length > MAX_TITLE_LENGTH) {
      return res.status(400).json({ message: `Tiêu đề tài liệu không được vượt quá ${MAX_TITLE_LENGTH} ký tự.` });
    }
    if (!req.file) {
      return res.status(400).json({ message: 'Vui lòng upload một file tài liệu.' });
    }

    const cleanVisibility = visibility ? String(visibility).trim().toUpperCase() : 'PUBLIC';
    if (!VALID_VISIBILITIES.has(cleanVisibility)) {
      return res.status(400).json({ message: 'Chế độ hiển thị (visibility) không hợp lệ.' });
    }

    const cleanStatus = status ? String(status).trim().toUpperCase() : 'PUBLISHED';
    if (!VALID_STATUSES.has(cleanStatus)) {
      return res.status(400).json({ message: 'Trạng thái tài liệu (status) không hợp lệ.' });
    }

    let cleanCategoryId = null;
    if (categoryId !== undefined && categoryId !== null && categoryId !== '') {
      if (!isValidUuid(categoryId)) {
        return res.status(400).json({ message: 'Mã danh mục tài liệu không đúng định dạng UUID.' });
      }
      cleanCategoryId = categoryId.trim();
      const catExists = await DocumentCategory.findByPk(cleanCategoryId, { attributes: ['id'] });
      if (!catExists) {
        return res.status(404).json({ message: 'Không tìm thấy danh mục tài liệu được chọn.' });
      }
    }

    let parsedScheduledAt = null;
    if (scheduledPublishAt !== undefined && scheduledPublishAt !== null && scheduledPublishAt !== '') {
      const dt = new Date(scheduledPublishAt);
      if (isNaN(dt.getTime())) {
        return res.status(400).json({ message: 'Thời điểm hẹn lịch công bố không hợp lệ.' });
      }
      parsedScheduledAt = dt;
    }

    let { originalname, mimetype, size, buffer } = req.file;
    originalname = Buffer.from(originalname, 'latin1').toString('utf8');

    const safeJsonParse = (val) => {
      if (!val) return [];
      if (Array.isArray(val)) return val;
      try {
        const parsed = JSON.parse(val);
        return Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        return typeof val === 'string' ? val.split(',').map((s) => s.trim()).filter(Boolean) : [];
      }
    };

    const safeOriginalName = path.basename(originalname).replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_');
    const fileNameOnDisk = `${Date.now()}_${safeOriginalName}`;
    const fileUrl = `/storage/documents/${fileNameOnDisk}`;

    if (!fs.existsSync(STORAGE_DOCUMENTS_DIR)) {
      fs.mkdirSync(STORAGE_DOCUMENTS_DIR, { recursive: true });
    }
    const absoluteFilePath = path.resolve(STORAGE_DOCUMENTS_DIR, fileNameOnDisk);

    if (buffer) {
      await fs.promises.writeFile(absoluteFilePath, buffer);
      writtenFilePath = absoluteFilePath;
    }

    const content = await extractTextFromBuffer(
      buffer || (fs.existsSync(absoluteFilePath) ? await fs.promises.readFile(absoluteFilePath) : null),
      mimetype,
      originalname
    );
    const contentUnaccented = removeAccents(content);
    const titleUnaccented = removeAccents(cleanTitle);

    const doc = await Document.create({
      title: cleanTitle,
      fileName: originalname,
      fileUrl,
      mimeType: mimetype,
      size,
      content,
      contentUnaccented: `${titleUnaccented} ${contentUnaccented}`,
      visibility: cleanVisibility,
      targetDepartments: safeJsonParse(targetDepartments),
      targetRoles: safeJsonParse(targetRoles),
      targetEmployees: safeJsonParse(targetEmployees),
      senderId: req.user.id,
      status: cleanStatus,
      scheduledPublishAt: parsedScheduledAt,
      categoryId: cleanCategoryId,
    });

    // Đã lưu DB thành công -> không xóa file nữa
    writtenFilePath = null;

    elasticQueueService.enqueueIndexDocument(doc.id);

    return res.status(201).json(doc);
  } catch (error) {
    // Dọn file rác nếu ghi DB thất bại
    if (writtenFilePath) {
      fs.promises.unlink(writtenFilePath).catch(() => {});
    }
    console.error('Lỗi tạo document:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// Lấy danh sách tài liệu có phân trang & tìm kiếm thông minh
// TỐI ƯU: Loại trừ cột content & contentUnaccented (TEXT) để giảm >90% dung lượng payload + lọc status PUBLISHED tại SQL
exports.getDocuments = async (req, res) => {
  try {
    const { keyword, categoryId, page, limit } = req.query;

    if (categoryId !== undefined && categoryId !== null && categoryId !== '' && !isValidUuid(categoryId)) {
      return res.status(400).json({ message: 'Mã danh mục tài liệu không đúng định dạng UUID.' });
    }

    const userRole = req.user.role ? req.user.role.toLowerCase().replace(/\s+/g, '_') : 'employee';
    const userRoles = (req.user.roles || []).map((r) => (typeof r === 'string' ? r : r.name || '').toLowerCase().replace(/\s+/g, '_'));
    const allUserRoles = [...new Set([userRole, ...userRoles])].filter(Boolean);
    const isAdmin = allUserRoles.includes('admin');
    const userDept = req.user.department ? req.user.department.trim() : '';
    const userId = req.user.id ? req.user.id.toString() : '';

    const baseConditions = [];

    // Phân quyền & trạng thái tại tầng SQL để count/totalPages chính xác
    if (!isAdmin) {
      const publishedScopeConditions = [{ visibility: 'PUBLIC' }];

      if (userDept) {
        publishedScopeConditions.push({ targetDepartments: { [Op.like]: `%"${userDept}"%` } });
        publishedScopeConditions.push({ targetDepartments: { [Op.like]: `%${userDept}%` } });
      }

      for (const r of allUserRoles) {
        publishedScopeConditions.push({ targetRoles: { [Op.like]: `%"${r}"%` } });
        publishedScopeConditions.push({ targetRoles: { [Op.like]: `%${r}%` } });
      }

      if (userId) {
        publishedScopeConditions.push({ targetEmployees: { [Op.like]: `%"${userId}"%` } });
        publishedScopeConditions.push({ targetEmployees: { [Op.like]: `%${userId}%` } });
      }

      baseConditions.push({
        [Op.or]: [
          { senderId: userId },
          {
            [Op.and]: [
              { status: 'PUBLISHED' },
              { [Op.or]: publishedScopeConditions }
            ]
          }
        ]
      });
    }

    if (categoryId) {
      baseConditions.push({ categoryId: categoryId.trim() });
    }

    if (keyword && String(keyword).trim()) {
      const cleanRawKeyword = String(keyword).trim().slice(0, MAX_KEYWORD_LENGTH);
      const matchedIds = await elasticService.searchDocuments(cleanRawKeyword);

      if (matchedIds && matchedIds.length > 0) {
        baseConditions.push({ id: { [Op.in]: matchedIds } });
      } else {
        const cleanKeyword = removeAccents(cleanRawKeyword);
        baseConditions.push({
          [Op.or]: [
            { title: { [Op.like]: `%${cleanRawKeyword}%` } },
            { contentUnaccented: { [Op.like]: `%${cleanKeyword}%` } }
          ]
        });
      }
    }

    const where = baseConditions.length > 0 ? { [Op.and]: baseConditions } : {};

    const pageNum = parseInt(page, 10);
    const rawLimitNum = parseInt(limit, 10);
    const isPaginated = !isNaN(pageNum) && pageNum > 0 && !isNaN(rawLimitNum) && rawLimitNum > 0;
    const limitNum = isPaginated ? Math.min(rawLimitNum, MAX_PAGE_LIMIT) : UNPAGINATED_SAFETY_LIMIT;

    const queryOptions = {
      where,
      attributes: { exclude: LIST_EXCLUDED_ATTRIBUTES },
      include: [
        { model: Employee, as: 'sender', attributes: ['id', 'fullName', 'email', 'department'] }
      ],
      order: [['createdAt', 'DESC']]
    };

    if (isPaginated) {
      queryOptions.limit = limitNum;
      queryOptions.offset = (pageNum - 1) * limitNum;
      const { rows, count } = await Document.findAndCountAll(queryOptions);
      const filteredRows = rows.filter((doc) => userCanAccessDocument(doc, req.user));
      return res.json({
        items: filteredRows,
        total: count,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(count / limitNum)
      });
    }

    queryOptions.limit = UNPAGINATED_SAFETY_LIMIT;
    const docs = await Document.findAll(queryOptions);
    const accessibleDocs = docs.filter((doc) => userCanAccessDocument(doc, req.user));
    return res.json(accessibleDocs);
  } catch (error) {
    console.error('Lỗi lấy tài liệu:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// Tải file tài liệu về máy tính (có kiểm tra quyền & đường dẫn an toàn)
exports.downloadDocument = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({ message: 'Mã tài liệu không đúng định dạng UUID' });
    }

    const doc = await Document.findByPk(id.trim(), {
      attributes: { exclude: LIST_EXCLUDED_ATTRIBUTES }
    });
    if (!doc) return res.status(404).json({ message: 'Không tìm thấy tài liệu' });

    if (!userCanAccessDocument(doc, req.user)) {
      return res.status(403).json({ message: 'Bạn không có quyền tải tài liệu này' });
    }

    const filePath = resolveDocumentFilePath(doc);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'File không tồn tại trên hệ thống lưu trữ' });
    }

    return res.download(filePath, doc.fileName || path.basename(filePath));
  } catch (error) {
    console.error('Lỗi tải tài liệu:', error);
    return res.status(500).json({ message: 'Lỗi server khi tải tài liệu' });
  }
};

// Xem trực tuyến file tài liệu (PDF, ảnh) trên trình duyệt — có xử lý lỗi stream an toàn
exports.previewDocument = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({ message: 'Mã tài liệu không đúng định dạng UUID' });
    }

    const doc = await Document.findByPk(id.trim(), {
      attributes: { exclude: LIST_EXCLUDED_ATTRIBUTES }
    });
    if (!doc) return res.status(404).json({ message: 'Không tìm thấy tài liệu' });

    if (!userCanAccessDocument(doc, req.user)) {
      return res.status(403).json({ message: 'Bạn không có quyền xem tài liệu này' });
    }

    const filePath = resolveDocumentFilePath(doc);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'File không tồn tại trên hệ thống lưu trữ' });
    }

    const mime = doc.mimeType || 'application/octet-stream';
    const disposition = SAFE_INLINE_MIMES.has(mime) ? 'inline' : 'attachment';
    const encodedName = encodeURIComponent(doc.fileName || 'document');

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `${disposition}; filename="${encodedName}"; filename*=UTF-8''${encodedName}`);

    const stream = fs.createReadStream(filePath);
    stream.on('error', (streamErr) => {
      console.error('Lỗi stream preview tài liệu:', streamErr);
      if (!res.headersSent) {
        res.status(500).json({ message: 'Lỗi đọc tệp tài liệu' });
      } else {
        res.destroy();
      }
    });
    return stream.pipe(res);
  } catch (error) {
    console.error('Lỗi preview tài liệu:', error);
    return res.status(500).json({ message: 'Lỗi server khi xem tài liệu' });
  }
};

// Lấy chi tiết tài liệu và tăng lượt xem (viewCount)
exports.viewDocument = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({ message: 'Mã tài liệu không đúng định dạng UUID' });
    }

    const doc = await Document.findByPk(id.trim(), {
      attributes: { exclude: ['contentUnaccented'] },
      include: [{ model: Employee, as: 'sender', attributes: ['id', 'fullName', 'department'] }]
    });

    if (!doc) return res.status(404).json({ message: 'Không tìm thấy tài liệu' });
    if (!userCanAccessDocument(doc, req.user)) {
      return res.status(403).json({ message: 'Bạn không có quyền xem tài liệu này.' });
    }

    // await doc.increment('viewCount', { by: 1 });
    // doc.viewCount = (doc.viewCount || 0) + 1;
    return res.json(doc);
  } catch (error) {
    console.error('Lỗi xem chi tiết tài liệu:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// Hỏi đáp trực tiếp với nội dung tài liệu bằng Google Gemini AI (có rate-limit & cắt giới hạn token)
exports.askAIDocument = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({ message: 'Mã tài liệu không đúng định dạng UUID.' });
    }

    const { question, history = [] } = req.body;
    const cleanQuestion = typeof question === 'string' ? question.trim() : '';
    if (!cleanQuestion) {
      return res.status(400).json({ message: 'Vui lòng nhập câu hỏi.' });
    }
    if (cleanQuestion.length > MAX_QUESTION_LENGTH) {
      return res.status(400).json({ message: `Câu hỏi vượt quá giới hạn ${MAX_QUESTION_LENGTH} ký tự.` });
    }

    const rateCheck = await checkDocAiRateLimit(String(req.user.id));
    if (!rateCheck.allowed) {
      return res.status(429).json({
        message: 'Bạn gửi yêu cầu hỏi AI quá nhanh. Vui lòng thử lại sau ít giây.',
        retryAfter: rateCheck.retryAfter
      });
    }

    const doc = await Document.findByPk(id.trim(), {
      attributes: { exclude: ['contentUnaccented'] },
      include: [{ model: Employee, as: 'sender', attributes: ['id', 'fullName'] }]
    });

    if (!doc) return res.status(404).json({ message: 'Không tìm thấy tài liệu' });
    if (!userCanAccessDocument(doc, req.user)) {
      return res.status(403).json({ message: 'Bạn không có quyền truy cập.' });
    }

    if (!ai) return res.json({ answer: 'AI chưa được cấu hình (Thiếu API Key).' });

    const rawContent = doc.content || '';
    const truncatedContent = rawContent.length > MAX_CHARS_PER_DOC
      ? `${rawContent.slice(0, MAX_CHARS_PER_DOC)}\n...[Nội dung đã được rút gọn bớt do văn bản quá dài]...`
      : rawContent;

    const systemPrompt = `Bạn là Trợ lý AI chuyên nghiệp thuộc Hệ thống Quản lý Tài Liệu HRMS.
Nhiệm vụ của bạn là giải đáp thắc mắc dựa TRỰC TIẾP và DUY NHẤT trên nội dung tài liệu sau.

THÔNG TIN TÀI LIỆU:
- Tiêu đề: ${doc.title}
- NỘI DUNG VĂN BẢN TRÍCH XUẤT:
${truncatedContent || 'Nội dung chưa trích xuất đủ, hãy giải đáp dựa trên thông tin sẵn có.'}

YÊU CẦU TRÌNH BÀY (RẤT QUAN TRỌNG):
1. BẮT BUỘC sử dụng Markdown để định dạng câu trả lời cho đẹp mắt.
2. Dùng bullet points (- hoặc 1. 2.) để liệt kê.
3. In đậm (**chữ đậm**) các từ khóa quan trọng hoặc tiêu đề phụ.
4. Trả lời súc tích, đi thẳng vào trọng tâm câu hỏi.
5. Nếu tài liệu không có thông tin để trả lời, hãy nói rõ: "Rất tiếc, tài liệu này không đề cập đến thông tin bạn hỏi." (Không bịa đặt thông tin).`;

    const formattedHistory = sanitizeClientHistory(history).map((m) => ({
      role: m.sender === 'user' ? 'user' : 'model',
      parts: [{ text: m.text }]
    }));

    const chat = ai.chats.create({
      model: AI_MODEL,
      history: formattedHistory,
      config: {
        systemInstruction: systemPrompt
      }
    });

    const response = await chat.sendMessage({ message: cleanQuestion });
    const answerText = typeof response?.text === 'string' && response.text
      ? response.text
      : 'Không nhận được phản hồi từ AI.';

    return res.json({ answer: answerText });
  } catch (error) {
    console.error('Lỗi hỏi AI tài liệu:', error);
    return res.status(500).json({ message: 'Lỗi server khi hỏi AI' });
  }
};

// Hàm hỗ trợ: truy vấn 1 lần và giữ đúng thứ tự danh sách văn bản (validate UUID tránh lỗi SQL Server)
async function loadOrderedAccessibleDocuments(rawIds, user, { includeContent = false } = {}) {
  const orderedIds = Array.from(
    new Set((Array.isArray(rawIds) ? rawIds : []).map((id) => String(id || '').trim()).filter(Boolean))
  );

  if (orderedIds.length === 0) {
    return { orderedIds: [], orderedDocs: [], missingIds: [], unauthorizedIds: [], invalidIds: [] };
  }

  const invalidIds = orderedIds.filter((id) => !isValidUuid(id));
  const validQueryIds = orderedIds.filter((id) => isValidUuid(id));

  const docs = validQueryIds.length > 0
    ? await Document.findAll({
        where: { id: { [Op.in]: validQueryIds } },
        attributes: { exclude: includeContent ? ['contentUnaccented'] : LIST_EXCLUDED_ATTRIBUTES },
        include: [{ model: Employee, as: 'sender', attributes: ['id', 'fullName', 'email', 'department'] }]
      })
    : [];

  const docMap = new Map(docs.map((d) => [String(d.id).toLowerCase(), d]));
  const orderedDocs = [];
  const missingIds = [...invalidIds];
  const unauthorizedIds = [];

  for (const id of validQueryIds) {
    const doc = docMap.get(id.toLowerCase());
    if (!doc) {
      missingIds.push(id);
    } else if (!userCanAccessDocument(doc, user)) {
      unauthorizedIds.push(id);
    } else {
      orderedDocs.push(doc);
    }
  }

  return { orderedIds: validQueryIds, orderedDocs, missingIds, unauthorizedIds, invalidIds };
}

// Lấy phiên trò chuyện AI đa văn bản hiện tại theo session đăng nhập
exports.getMultiDocAISession = async (req, res) => {
  try {
    const session = await docAISessionService.getSession(req.user);
    const { orderedDocs } = await loadOrderedAccessibleDocuments(session.documentIds, req.user, {
      includeContent: false
    });
    const validIds = orderedDocs.map((d) => String(d.id));

    if (validIds.length !== session.documentIds.length) {
      await docAISessionService.saveSession(req.user, {
        documentIds: validIds,
        messages: session.messages
      });
    }

    return res.json({
      documentIds: validIds,
      documents: orderedDocs,
      messages: session.messages,
      updatedAt: session.updatedAt
    });
  } catch (error) {
    console.error('Lỗi lấy phiên chat AI đa văn bản:', error);
    return res.status(500).json({ message: 'Lỗi server khi tải phiên trò chuyện AI' });
  }
};

// Lưu danh sách và thứ tự 0-4 văn bản đang chọn vào session đăng nhập hiện tại
exports.saveMultiDocAISelection = async (req, res) => {
  try {
    const { documentIds = [] } = req.body;
    if (!Array.isArray(documentIds)) {
      return res.status(400).json({ message: 'Danh sách tài liệu không hợp lệ.' });
    }
    if (documentIds.length > MAX_MULTI_DOC_COUNT) {
      return res.status(400).json({ message: `Chỉ được chọn tối đa ${MAX_MULTI_DOC_COUNT} văn bản cùng lúc.` });
    }

    const { orderedDocs, unauthorizedIds, invalidIds } = await loadOrderedAccessibleDocuments(
      documentIds,
      req.user,
      { includeContent: false }
    );
    if (invalidIds.length > 0) {
      return res.status(400).json({ message: 'Một hoặc nhiều mã tài liệu không đúng định dạng UUID.' });
    }
    if (unauthorizedIds.length > 0) {
      return res.status(403).json({ message: 'Bạn không có quyền truy cập một hoặc nhiều tài liệu đã chọn.' });
    }

    const validIds = orderedDocs.map((d) => String(d.id));
    const saved = await docAISessionService.updateSessionDocuments(req.user, validIds);

    return res.json({
      documentIds: saved.documentIds,
      documents: orderedDocs,
      messages: saved.messages
    });
  } catch (error) {
    console.error('Lỗi lưu danh sách tài liệu AI session:', error);
    return res.status(500).json({ message: 'Lỗi server khi lưu lựa chọn tài liệu' });
  }
};

// Xóa toàn bộ lịch sử hỏi đáp AI đa văn bản của session đăng nhập hiện tại
exports.clearMultiDocAISession = async (req, res) => {
  try {
    const keepSelection = req.query.keepSelection === 'true';
    if (keepSelection) {
      const current = await docAISessionService.getSession(req.user);
      await docAISessionService.saveSession(req.user, {
        documentIds: current.documentIds,
        messages: []
      });
    } else {
      await docAISessionService.clearSession(req.user);
    }
    return res.json({ message: 'Đã xóa phiên trò chuyện AI thành công.' });
  } catch (error) {
    console.error('Lỗi xóa phiên chat AI đa văn bản:', error);
    return res.status(500).json({ message: 'Lỗi server khi xóa phiên trò chuyện' });
  }
};

// Hỏi đáp AI đồng thời trên 1-4 văn bản theo đúng thứ tự người dùng sắp xếp
exports.askAIMultiDocuments = async (req, res) => {
  try {
    const { documentIds, question, history = [] } = req.body;

    const cleanQuestion = typeof question === 'string' ? question.trim() : '';
    if (!cleanQuestion) {
      return res.status(400).json({ message: 'Vui lòng nhập câu hỏi.' });
    }
    if (cleanQuestion.length > MAX_QUESTION_LENGTH) {
      return res.status(400).json({ message: `Câu hỏi vượt quá giới hạn ${MAX_QUESTION_LENGTH} ký tự.` });
    }
    if (!Array.isArray(documentIds) || documentIds.length === 0) {
      return res.status(400).json({ message: 'Vui lòng chọn ít nhất 1 văn bản để hỏi AI.' });
    }
    if (documentIds.length > MAX_MULTI_DOC_COUNT) {
      return res.status(400).json({ message: `Chỉ được chọn tối đa ${MAX_MULTI_DOC_COUNT} văn bản cùng lúc.` });
    }

    const rateCheck = await checkDocAiRateLimit(String(req.user.id));
    if (!rateCheck.allowed) {
      return res.status(429).json({
        message: 'Bạn gửi yêu cầu hỏi AI quá nhanh. Vui lòng thử lại sau ít giây.',
        retryAfter: rateCheck.retryAfter
      });
    }

    const { orderedIds, orderedDocs, missingIds, unauthorizedIds, invalidIds } =
      await loadOrderedAccessibleDocuments(documentIds, req.user, { includeContent: true });

    if (invalidIds.length > 0) {
      return res.status(400).json({ message: 'Một hoặc nhiều mã tài liệu không đúng định dạng UUID.' });
    }
    if (missingIds.length > 0) {
      return res.status(404).json({ message: 'Một hoặc nhiều tài liệu đã chọn không còn tồn tại.' });
    }
    if (unauthorizedIds.length > 0) {
      return res.status(403).json({ message: 'Bạn không có quyền truy cập một hoặc nhiều tài liệu đã chọn.' });
    }

    const session = await docAISessionService.getSession(req.user);

    const priorMessages =
      session.messages.length > 0
        ? session.messages.slice(-MAX_AI_HISTORY_ITEMS)
        : sanitizeClientHistory(history);

    if (!ai) {
      const noAiAnswer = 'AI chưa được cấu hình (Thiếu GEMINI_API_KEY trên máy chủ).';
      return res.json({ answer: noAiAnswer, messages: priorMessages, documentIds: orderedIds });
    }

    const docsContext = orderedDocs
      .map((doc, idx) => {
        const rawContent = doc.content || '';
        const truncatedContent =
          rawContent.length > MAX_CHARS_PER_DOC
            ? `${rawContent.slice(0, MAX_CHARS_PER_DOC)}\n...[Nội dung đã được rút gọn bớt do văn bản quá dài]...`
            : rawContent;

        return [
          `=== [VĂN BẢN #${idx + 1}] ===`,
          `- Tiêu đề: ${doc.title}`,
          `- Tên tệp: ${doc.fileName || 'Không rõ'}`,
          `- Người đăng: ${doc.sender?.fullName || 'Hệ thống'}`,
          `- Nội dung trích xuất:`,
          truncatedContent || '(Chưa trích xuất được văn bản từ tệp này)'
        ].join('\n');
      })
      .join('\n\n----------------------------------------\n\n');

    const orderedSummaryList = orderedDocs
      .map((doc, idx) => `${idx + 1}. [Văn bản #${idx + 1}] "${doc.title}"`)
      .join('\n');

    const systemPrompt = `Bạn là Trợ lý AI chuyên nghiệp thuộc Hệ thống Quản lý Tài Liệu HRMS.
Người dùng đang chọn ${orderedDocs.length} văn bản theo ĐÚNG THỨ TỰ ưu tiên/tham chiếu dưới đây để trao đổi, đối chiếu và hỏi đáp cùng lúc:
${orderedSummaryList}

CHI TIẾT NỘI DUNG CÁC VĂN BẢN (THEO THỨ TỰ TỪ #1 ĐẾN #${orderedDocs.length}):
${docsContext}

QUY TẮC TRẢ LỜI BẮT BUỘC:
1. Tôn trọng tuyệt đối THỨ TỰ VĂN BẢN (#1, #2, ...): Khi người dùng gọi "văn bản 1", "tài liệu thứ 2", "so sánh văn bản đầu và văn bản cuối", hãy ánh xạ chính xác theo số thứ tự [VĂN BẢN #k] ở trên.
2. Luôn trích dẫn rõ nguồn thông tin lấy từ văn bản nào theo dạng **[Văn bản #k - Tên tiêu đề]** để người dùng dễ kiểm chứng.
3. Trình bày bằng **Markdown** trực quan: dùng bullet points, **in đậm** ý chính, và ưu tiên dùng **bảng Markdown** khi người dùng yêu cầu so sánh/đối chiếu giữa nhiều văn bản.
4. Chỉ trả lời dựa trên nội dung có trong ${orderedDocs.length} văn bản được cung cấp. Nếu thông tin không xuất hiện trong bất kỳ văn bản nào đã chọn, hãy nêu rõ văn bản nào không đề cập, tuyệt đối không tự bịa đặt.`;

    const formattedHistory = priorMessages.map((m) => ({
      role: m.sender === 'user' ? 'user' : 'model',
      parts: [{ text: m.text }]
    }));

    const chat = ai.chats.create({
      model: AI_MODEL,
      history: formattedHistory,
      config: {
        systemInstruction: systemPrompt
      }
    });

    const response = await chat.sendMessage({ message: cleanQuestion });
    const answerText = typeof response?.text === 'string' && response.text
      ? response.text
      : 'Không nhận được phản hồi từ AI.';

    const nowIso = new Date().toISOString();
    const updatedMessages = [
      ...priorMessages,
      { id: `u-${Date.now()}`, sender: 'user', text: cleanQuestion, createdAt: nowIso },
      { id: `a-${Date.now() + 1}`, sender: 'ai', text: answerText, createdAt: nowIso }
    ];

    const savedSession = await docAISessionService.saveSession(req.user, {
      documentIds: orderedIds,
      messages: updatedMessages
    });

    return res.json({
      answer: answerText,
      messages: savedSession.messages,
      documentIds: savedSession.documentIds
    });
  } catch (error) {
    console.error('Lỗi hỏi AI đa tài liệu:', error);
    return res.status(500).json({ message: 'Lỗi server khi hỏi AI đa văn bản' });
  }
};

// Xóa tài liệu khỏi hệ thống (xóa DB trước rồi mới xóa file vật lý bất đồng bộ để tránh mất file khi DB lỗi)
exports.deleteDocument = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({ message: 'Mã tài liệu không đúng định dạng UUID' });
    }

    const doc = await Document.findByPk(id.trim(), {
      attributes: ['id', 'senderId', 'fileUrl']
    });

    if (!doc) {
      return res.status(404).json({ message: 'Không tìm thấy tài liệu' });
    }

    const userRole = req.user.role ? req.user.role.toLowerCase().replace(/\s+/g, '_') : 'employee';
    const userRoles = (req.user.roles || []).map((r) => (typeof r === 'string' ? r : r.name || '').toLowerCase().replace(/\s+/g, '_'));
    const allUserRoles = [userRole, ...userRoles];
    const isAdmin = allUserRoles.includes('admin') || allUserRoles.includes('hr_manager');
    const isOwner = doc.senderId && doc.senderId.toString() === req.user.id.toString();

    if (!isAdmin && !isOwner) {
      return res.status(403).json({ message: 'Bạn không có quyền xóa tài liệu này' });
    }

    const docId = doc.id;
    const filePath = resolveDocumentFilePath(doc);

    // Xóa bản ghi DB trước để đảm bảo không mất file vật lý nếu destroy() gặp lỗi
    await doc.destroy();

    if (filePath) {
      fs.promises.unlink(filePath).catch((unlinkErr) => {
        console.error('Lỗi xóa file vật lý:', unlinkErr.message);
      });
    }

    elasticQueueService.enqueueDeleteDocument(docId);

    return res.json({ message: 'Xóa tài liệu thành công' });
  } catch (error) {
    console.error('Lỗi xóa tài liệu:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};
