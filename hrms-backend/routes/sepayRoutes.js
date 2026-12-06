const express = require('express');
const router = express.Router();
const sepayController = require('../controllers/sepayController');
const authMiddleware = require('../middleware/authMiddleware');
const roleMiddleware = require('../middleware/roleMiddleware');

// Webhook nhận biến động số dư từ SePay (hoặc từ trình giả lập Sandbox)
router.post('/webhook', sepayController.handleWebhook);

// Các API hỗ trợ môi trường giả lập / test dành cho Admin, HR Manager, Kế toán
router.get(
  '/sandbox/config',
  authMiddleware,
  roleMiddleware('admin', 'hr_manager', 'accountant'),
  sepayController.getSandboxConfig
);

router.post(
  '/sandbox/reset',
  authMiddleware,
  roleMiddleware('admin', 'hr_manager', 'accountant'),
  sepayController.resetSandboxPayments
);

module.exports = router;
