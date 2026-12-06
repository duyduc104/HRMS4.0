const express = require('express');
const PayrollController = require('../controllers/payrollController');
const authMiddleware = require('../middleware/authMiddleware');
const roleMiddleware = require('../middleware/roleMiddleware');

const router = express.Router();

// Lấy danh sách lương cá nhân
router.get('/me', authMiddleware, PayrollController.getMyPayrolls);

// Lấy danh sách lương của toàn bộ nhân viên (Admin / HR / Kế toán)
router.get('/', authMiddleware, roleMiddleware('admin', 'hr_manager', 'accountant'), PayrollController.getAllPayrolls);

// Xuất Excel bảng lương (Admin / HR / Kế toán)
router.get('/export-excel', authMiddleware, roleMiddleware('admin', 'hr_manager', 'accountant'), PayrollController.exportExcel);

// Tính lương (Admin / HR / Kế toán)
router.post('/calculate', authMiddleware, roleMiddleware('admin', 'hr_manager', 'accountant'), PayrollController.calculatePayroll);

// Cập nhật trạng thái bảng lương (Admin / HR / Kế toán)
router.put('/:id/status', authMiddleware, roleMiddleware('admin', 'hr_manager', 'accountant'), PayrollController.updateStatus);

// Cập nhật ứng lương (Admin / HR / Kế toán)
router.put('/:id/advance', authMiddleware, roleMiddleware('admin', 'hr_manager', 'accountant'), PayrollController.updateAdvancePayment);

// Duyệt và gửi toàn bộ bảng lương (Admin / HR / Kế toán)
router.post('/approve-all', authMiddleware, roleMiddleware('admin', 'hr_manager', 'accountant'), PayrollController.approveAll);

module.exports = router;
