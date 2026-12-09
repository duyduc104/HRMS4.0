const express = require('express');
const router = express.Router();
const sepayController = require('../controllers/sepayController');
const authMiddleware = require('../middleware/authMiddleware');
const roleMiddleware = require('../middleware/roleMiddleware');

// Webhook nhận biến động số dư từ SePay (hoặc từ trình giả lập khi SEPAY_SANDBOX_MODE=true)
router.post('/webhook', sepayController.handleWebhook);

// Cho Frontend kiểm tra server đang ở chế độ Production hay Sandbox
router.get('/mode', authMiddleware, sepayController.getMode);

// Các API hỗ trợ môi trường giả lập / test dành cho Admin, HR Manager, Kế toán (bị khóa 403 ở Production)
router.get(
  '/sandbox/config',
  authMiddleware,
  roleMiddleware('admin', 'hr_manager', 'accountant'),
  sepayController.requireSandboxMode,
  sepayController.getSandboxConfig
);

router.post(
  '/sandbox/reset',
  authMiddleware,
  roleMiddleware('admin', 'hr_manager', 'accountant'),
  sepayController.requireSandboxMode,
  sepayController.resetSandboxPayments
);

module.exports = router;
