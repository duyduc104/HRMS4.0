const express = require('express');
const multer = require('multer');
const path = require('path');
const uploadController = require('../controllers/uploadController');
const authMiddleware = require('../middleware/authMiddleware');

const router = express.Router();

// Dùng multer để nhận file (giới hạn tối đa 10MB mỗi chunk chống tràn ổ đĩa)
const upload = multer({
  dest: path.join(__dirname, '../public/uploads/temp'),
  limits: { fileSize: 10 * 1024 * 1024 }
});

router.post('/chunk', authMiddleware, upload.single('chunk'), uploadController.uploadChunk);
router.post('/merge', authMiddleware, uploadController.mergeChunks);

module.exports = router;
