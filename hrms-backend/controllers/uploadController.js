const fs = require('fs');
const path = require('path');

const TEMP_DIR = path.resolve(__dirname, '../public/uploads/temp');
const ATTACH_DIR = path.resolve(__dirname, '../public/uploads/attachments');

const MAX_CHUNKS = 50;
const MAX_FILE_ID_LENGTH = 80;
const MAX_TOTAL_FILE_SIZE = 50 * 1024 * 1024; // Tối đa 50MB sau khi ghép

// Whitelist định dạng file được phép ghép (chặn triệt để HTML/SVG/JS/PHP/EXE/PS1/...)
const ALLOWED_UPLOAD_EXTS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.txt', '.csv',
  '.jpg', '.jpeg', '.png', '.gif', '.webp',
  '.zip', '.rar', '.7z',
  '.mp3', '.mp4'
]);

if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });
if (!fs.existsSync(ATTACH_DIR)) fs.mkdirSync(ATTACH_DIR, { recursive: true });

const sanitizeIdSegment = (raw) =>
  String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, MAX_FILE_ID_LENGTH);

const isPathInsideDir = (targetPath, baseDir) => {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedBase = path.resolve(baseDir);
  return resolvedTarget.startsWith(resolvedBase + path.sep);
};

const safeUnlink = async (filePath) => {
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch {
    // Bỏ qua nếu file đã không còn tồn tại
  }
};

// Lấy thư mục chunk cô lập theo từng userId + fileId (chống IDOR / ghi đè chéo giữa các nhân viên)
const resolveUserChunkDir = (userId, fileId) => {
  const safeUserId = sanitizeIdSegment(userId);
  const safeFileId = sanitizeIdSegment(fileId);
  if (!safeUserId || !safeFileId) return null;
  const dir = path.resolve(TEMP_DIR, safeUserId, safeFileId);
  if (!isPathInsideDir(dir, TEMP_DIR)) return null;
  return dir;
};

// === 1. Tiếp nhận và lưu từng mảnh file (chunk) vào thư mục tạm cô lập theo userId & fileId ===
// POST /api/upload/chunk
exports.uploadChunk = async (req, res) => {
  const tempUploadPath = req.file?.path || null;
  try {
    const { fileId, chunkIndex } = req.body || {};
    const chunk = req.file;

    if (!fileId || chunkIndex === undefined || !chunk) {
      await safeUnlink(tempUploadPath);
      return res.status(400).json({ message: 'Thiếu dữ liệu chunk.' });
    }

    const safeChunkIdx = Number(chunkIndex);
    const fileDir = resolveUserChunkDir(req.user?.id, fileId);
    if (!fileDir || !Number.isInteger(safeChunkIdx) || safeChunkIdx < 0 || safeChunkIdx >= MAX_CHUNKS) {
      await safeUnlink(tempUploadPath);
      return res.status(400).json({ message: `Tham số fileId hoặc chunkIndex không hợp lệ (0-${MAX_CHUNKS - 1}).` });
    }

    await fs.promises.mkdir(fileDir, { recursive: true });

    const chunkPath = path.resolve(fileDir, String(safeChunkIdx));
    if (!isPathInsideDir(chunkPath, fileDir)) {
      await safeUnlink(tempUploadPath);
      return res.status(400).json({ message: 'Đường dẫn chunk không hợp lệ.' });
    }

    // Di chuyển file chunk vào đúng thư mục (fallback copy + unlink nếu khác phân vùng ổ đĩa)
    try {
      await fs.promises.rename(chunk.path, chunkPath);
    } catch (renameErr) {
      if (renameErr.code === 'EXDEV') {
        await fs.promises.copyFile(chunk.path, chunkPath);
        await safeUnlink(chunk.path);
      } else {
        throw renameErr;
      }
    }

    return res.json({ message: `Đã tải lên chunk ${safeChunkIdx}` });
  } catch (error) {
    await safeUnlink(tempUploadPath);
    console.error('Lỗi upload chunk:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// === 2. Ghép toàn bộ mảnh chunk thành 1 file hoàn chỉnh bằng Stream bất đồng bộ và dọn sạch thư mục tạm ===
// POST /api/upload/merge
exports.mergeChunks = async (req, res) => {
  let finalFilePath = null;
  try {
    const { fileId, fileName, totalChunks } = req.body || {};

    if (!fileId || !fileName || totalChunks === undefined) {
      return res.status(400).json({ message: 'Thiếu tham số để ghép file.' });
    }

    const total = Number(totalChunks);
    const fileDir = resolveUserChunkDir(req.user?.id, fileId);
    if (!fileDir || !Number.isInteger(total) || total <= 0 || total > MAX_CHUNKS) {
      return res.status(400).json({ message: `Tham số ghép file không hợp lệ (tối đa ${MAX_CHUNKS} chunks).` });
    }

    const originalBaseName = path.basename(String(fileName).trim());
    const ext = path.extname(originalBaseName).toLowerCase();
    if (!ext || !ALLOWED_UPLOAD_EXTS.has(ext)) {
      return res.status(400).json({
        message: `Định dạng file "${ext || '(không có đuôi)'}" không được phép tải lên vì lý do bảo mật.`
      });
    }

    // Bước kiểm tra trước (Pre-flight): Xác nhận ĐỦ toàn bộ chunks 0..total-1 và tổng dung lượng <= 50MB
    // Tránh việc xóa mất chunk đầu rồi mới phát hiện thiếu chunk sau hoặc để lại file đích dở dang
    const chunkPaths = [];
    let totalBytes = 0;
    for (let i = 0; i < total; i++) {
      const chunkPath = path.resolve(fileDir, String(i));
      if (!isPathInsideDir(chunkPath, fileDir)) {
        return res.status(400).json({ message: 'Đường dẫn chunk không hợp lệ.' });
      }
      try {
        const stat = await fs.promises.stat(chunkPath);
        totalBytes += stat.size;
        if (totalBytes > MAX_TOTAL_FILE_SIZE) {
          return res.status(400).json({
            message: `Tổng dung lượng file vượt quá giới hạn cho phép (${MAX_TOTAL_FILE_SIZE / (1024 * 1024)}MB).`
          });
        }
        chunkPaths.push(chunkPath);
      } catch {
        return res.status(400).json({ message: `Thiếu chunk ${i}. Vui lòng thử lại.` });
      }
    }

    const safeFileName = `${Date.now()}-${originalBaseName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    finalFilePath = path.resolve(ATTACH_DIR, safeFileName);
    if (!isPathInsideDir(finalFilePath, ATTACH_DIR)) {
      return res.status(400).json({ message: 'Tên file đích không hợp lệ.' });
    }

    const writeStream = fs.createWriteStream(finalFilePath);
    const streamErrorPromise = new Promise((_, reject) => {
      writeStream.once('error', reject);
    });

    // Nối tuần tự từng chunk bất đồng bộ có kiểm soát backpressure (drain)
    for (const chunkPath of chunkPaths) {
      const chunkData = await fs.promises.readFile(chunkPath);
      const canContinue = writeStream.write(chunkData);
      if (!canContinue) {
        await Promise.race([
          new Promise((resolve) => writeStream.once('drain', resolve)),
          streamErrorPromise
        ]);
      }
    }

    await new Promise((resolve, reject) => {
      writeStream.once('finish', resolve);
      writeStream.once('error', reject);
      writeStream.end();
    });

    // Đã ghép thành công -> bỏ đánh dấu dọn file đích và xóa sạch thư mục tạm
    const completedPath = finalFilePath;
    finalFilePath = null;

    await fs.promises.rm(fileDir, { recursive: true, force: true }).catch(() => {});

    return res.json({
      message: 'Ghép file thành công',
      file: {
        filename: originalBaseName,
        path: completedPath,
        url: `/uploads/attachments/${safeFileName}`
      }
    });
  } catch (error) {
    // Nếu ghép thất bại giữa chừng -> xóa file đích dở dang
    if (finalFilePath) {
      await safeUnlink(finalFilePath);
    }
    console.error('Lỗi merge chunk:', error);
    return res.status(500).json({ message: 'Lỗi ghép file' });
  }
};
