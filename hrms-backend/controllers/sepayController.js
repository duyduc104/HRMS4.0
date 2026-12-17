const crypto = require('crypto');
const { Op } = require('sequelize');
const { AdvanceRequest, Employee, Payroll, sequelize } = require('../models');

const DEMO_FALLBACK_TOKEN = 'SEPAY_SANDBOX_DEMO_TOKEN';
const MAX_CONTENT_LENGTH = 2000;
const MAX_TRANSACTION_REF_LENGTH = 100;
const MAX_CODES_PER_WEBHOOK = 200;
const VND_FORMATTER = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

function isSandboxMode() {
  return String(process.env.SEPAY_SANDBOX_MODE || '').trim().toLowerCase() === 'true';
}

function safeCompareToken(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !provided || !expected) {
    return false;
  }
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function formatVnd(amount) {
  return VND_FORMATTER.format(Number(amount || 0));
}

function extractCodes(content, prefix) {
  if (!content || typeof content !== 'string') return [];
  const safeContent = content.slice(0, MAX_CONTENT_LENGTH);
  const regex = new RegExp(`(?<![A-Za-z0-9])${prefix}(\\d+)(?![0-9])`, 'gi');
  const ids = new Set();
  let match;
  while ((match = regex.exec(safeContent)) !== null) {
    const parsed = parseInt(match[1], 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      ids.add(parsed);
      if (ids.size >= MAX_CODES_PER_WEBHOOK) break;
    }
  }
  return Array.from(ids);
}

function parsePositiveIntArray(arr) {
  if (!Array.isArray(arr)) return [];
  return [...new Set(arr.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
}

class SepayController {
  // Tiếp nhận và xử lý webhook biến động số dư ngân hàng từ cổng thanh toán SePay (hoặc Sandbox Simulator)
  // POST /api/sepay/webhook
  static async handleWebhook(req, res) {
    try {
      const authHeader = req.headers.authorization;
      const expectedEnvToken = (process.env.SEPAY_WEBHOOK_TOKEN || '').trim();
      const sandboxEnabled = isSandboxMode();

      // Chỉ cho phép bypass xác thực bằng isSimulation khi server đang bật SEPAY_SANDBOX_MODE=true
      const isSimulation = sandboxEnabled && req.body?.isSimulation === true;
      const simulateAuthCheck = sandboxEnabled && req.body?.simulateAuthCheck === true;

      // Ở chế độ Production, BẮT BUỘC phải cấu hình SEPAY_WEBHOOK_TOKEN
      if (!sandboxEnabled && !expectedEnvToken) {
        console.error('[SePay Webhook] Thiếu SEPAY_WEBHOOK_TOKEN trong chế độ Production!');
        return res.status(500).json({
          success: false,
          code: 'SERVER_MISCONFIGURED',
          message: 'Server chưa cấu hình SEPAY_WEBHOOK_TOKEN cho chế độ Production.',
          processedItems: [],
          skippedItems: []
        });
      }

      // Kiểm tra xác thực Token (hỗ trợ cả "Apikey <token>" và "Bearer <token>")
      if (!sandboxEnabled || simulateAuthCheck || (expectedEnvToken && !isSimulation)) {
        const activeSecret = expectedEnvToken || (sandboxEnabled ? DEMO_FALLBACK_TOKEN : '');
        const authMatch = typeof authHeader === 'string'
          ? authHeader.match(/^(?:Apikey|Bearer)\s+(.+)$/i)
          : null;
        const providedToken = authMatch ? authMatch[1].trim() : '';

        if (!safeCompareToken(providedToken, activeSecret)) {
          return res.status(401).json({
            success: false,
            code: 'INVALID_TOKEN',
            message: 'Unauthorized: API Token SePay không hợp lệ hoặc bị thiếu.',
            processedItems: [],
            skippedItems: []
          });
        }
      }

      const {
        transferType,
        transferAmount,
        content = '',
        gateway = 'SePay',
        referenceCode = ''
      } = req.body || {};

      console.log('[SePay Webhook] Received:', {
        gateway: String(gateway || 'SePay').slice(0, 30),
        transferType,
        transferAmount,
        referenceCode: String(referenceCode || '').slice(0, 60),
        content: String(content || '').slice(0, 200)
      });

      if (transferType !== 'out') {
        return res.status(200).json({
          success: true,
          code: 'IGNORED_INBOUND',
          message: 'Bỏ qua giao dịch chiều nhận tiền (chỉ xử lý giải ngân chiều ra transferType = "out").',
          processedItems: [],
          skippedItems: []
        });
      }

      const advanceIds = extractCodes(content, 'TU');
      const payrollIds = extractCodes(content, 'L');

      if (advanceIds.length === 0 && payrollIds.length === 0) {
        return res.status(200).json({
          success: false,
          code: 'NO_MATCHING_CODE',
          message: 'Nội dung chuyển khoản không chứa mã phiếu lương (L<id>) hoặc mã tạm ứng (TU<id>) hợp lệ.',
          processedItems: [],
          skippedItems: []
        });
      }

      const processedItems = [];
      const skippedItems = [];
      const validAdvances = [];
      const validPayrolls = [];

      // 1 & 2. Truy vấn song song Tạm ứng (TU<id>) và Bảng lương (L<id>), chỉ lấy cột cần thiết của Employee
      const [foundAdvances, foundPayrolls] = await Promise.all([
        advanceIds.length > 0
          ? AdvanceRequest.findAll({
              where: { id: { [Op.in]: advanceIds } },
              include: [{ model: Employee, as: 'employee', attributes: ['id', 'fullName'] }]
            })
          : Promise.resolve([]),
        payrollIds.length > 0
          ? Payroll.findAll({
              where: { id: { [Op.in]: payrollIds } },
              include: [{ model: Employee, as: 'employee', attributes: ['id', 'fullName'] }]
            })
          : Promise.resolve([])
      ]);

      if (advanceIds.length > 0) {
        const advMap = new Map(foundAdvances.map((a) => [Number(a.id), a]));
        for (const id of advanceIds) {
          const reqItem = advMap.get(id);
          const code = `TU${id}`;
          if (!reqItem) {
            skippedItems.push({ code, type: 'advance', reason: 'Không tìm thấy đơn tạm ứng trong hệ thống' });
          } else if (reqItem.isPaid) {
            skippedItems.push({ code, type: 'advance', employeeName: reqItem.employee?.fullName, reason: 'Đơn tạm ứng này đã được giải ngân trước đó' });
          } else if (reqItem.status !== 'Approved') {
            skippedItems.push({ code, type: 'advance', employeeName: reqItem.employee?.fullName, reason: `Đơn đang ở trạng thái "${reqItem.status}" (cần Approved)` });
          } else {
            validAdvances.push(reqItem);
          }
        }
      }

      if (payrollIds.length > 0) {
        const payMap = new Map(foundPayrolls.map((p) => [Number(p.id), p]));
        for (const id of payrollIds) {
          const payItem = payMap.get(id);
          const code = `L${id}`;
          if (!payItem) {
            skippedItems.push({ code, type: 'payroll', reason: 'Không tìm thấy phiếu lương trong hệ thống' });
          } else if (payItem.status === 'Paid') {
            skippedItems.push({ code, type: 'payroll', employeeName: payItem.employee?.fullName, reason: 'Phiếu lương đã được thanh toán trước đó (chống gạch nợ trùng)' });
          } else if (payItem.status !== 'Approved') {
            skippedItems.push({ code, type: 'payroll', employeeName: payItem.employee?.fullName, reason: `Phiếu lương đang ở trạng thái "${payItem.status}" (cần Approved)` });
          } else {
            validPayrolls.push(payItem);
          }
        }
      }

      if (validAdvances.length === 0 && validPayrolls.length === 0) {
        return res.status(200).json({
          success: false,
          code: 'NO_ELIGIBLE_ITEMS',
          message: 'Không có phiếu nào đủ điều kiện giải ngân.',
          processedItems: [],
          skippedItems
        });
      }

      // 3. Đối soát tổng số tiền chuyển khoản
      const expectedTotal = Math.round(
        validAdvances.reduce((s, a) => s + Number(a.amount || 0), 0) +
          validPayrolls.reduce((s, p) => s + Number(p.netSalary || 0), 0)
      );

      const hasTransferAmount = transferAmount !== undefined && transferAmount !== null && transferAmount !== '';
      if (!sandboxEnabled && !hasTransferAmount) {
        return res.status(400).json({
          success: false,
          code: 'MISSING_TRANSFER_AMOUNT',
          message: 'Thiếu số tiền chuyển khoản (transferAmount) trong payload Webhook.',
          processedItems: [],
          skippedItems
        });
      }
      const numericTransferAmount = hasTransferAmount ? Math.round(Number(transferAmount)) : expectedTotal;

      if ((hasTransferAmount || !sandboxEnabled) && (!Number.isFinite(numericTransferAmount) || numericTransferAmount !== expectedTotal)) {
        const isOverpaid = Number.isFinite(numericTransferAmount) && numericTransferAmount > expectedTotal;
        const mismatchLabel = isOverpaid ? 'vượt quá' : 'thấp hơn';
        const errorCode = isOverpaid ? 'OVERPAID_AMOUNT' : 'INSUFFICIENT_AMOUNT';

        for (const a of validAdvances) {
          skippedItems.push({
            code: `TU${a.id}`,
            type: 'advance',
            employeeName: a.employee?.fullName,
            reason: `Số tiền chuyển (${formatVnd(numericTransferAmount)}) ${mismatchLabel} tổng cần giải ngân (${formatVnd(expectedTotal)})`
          });
        }
        for (const p of validPayrolls) {
          skippedItems.push({
            code: `L${p.id}`,
            type: 'payroll',
            employeeName: p.employee?.fullName,
            reason: `Số tiền chuyển (${formatVnd(numericTransferAmount)}) ${mismatchLabel} tổng cần thanh toán (${formatVnd(expectedTotal)})`
          });
        }

        return res.status(200).json({
          success: false,
          code: errorCode,
          expectedTotal,
          transferAmount: numericTransferAmount,
          message: `Từ chối gạch nợ: Số tiền chuyển khoản (${formatVnd(numericTransferAmount)}) không khớp chính xác với số tiền cần thanh toán (${formatVnd(expectedTotal)}).`,
          processedItems: [],
          skippedItems
        });
      }

      // 4. Cập nhật trạng thái Paid nguyên tử trong Transaction (chống gạch nợ trùng khi retry song song)
      const now = new Date();
      const rawTxRef = referenceCode
        ? `${String(gateway).trim()}-${String(referenceCode).trim()}`
        : `${String(gateway).trim()}-SIM-${Date.now()}`;
      const txRef = rawTxRef.slice(0, MAX_TRANSACTION_REF_LENGTH);
      const io = req.app.get('io') || global.io;
      const updatedAdvances = [];
      const updatedPayrolls = [];

      await sequelize.transaction(async (t) => {
        for (const reqItem of validAdvances) {
          const [affected] = await AdvanceRequest.update(
            { isPaid: true, paymentDate: now },
            { where: { id: reqItem.id, isPaid: false, status: 'Approved' }, transaction: t }
          );
          if (affected > 0) {
            updatedAdvances.push(reqItem);
          } else {
            skippedItems.push({ code: `TU${reqItem.id}`, type: 'advance', employeeName: reqItem.employee?.fullName, reason: 'Đã được xử lý bởi giao dịch đồng thời khác' });
          }
        }

        for (const payItem of validPayrolls) {
          const [affected] = await Payroll.update(
            { status: 'Paid', paymentDate: now, transactionRef: txRef },
            { where: { id: payItem.id, status: 'Approved' }, transaction: t }
          );
          if (affected > 0) {
            updatedPayrolls.push(payItem);
          } else {
            skippedItems.push({ code: `L${payItem.id}`, type: 'payroll', employeeName: payItem.employee?.fullName, reason: 'Đã được xử lý bởi giao dịch đồng thời khác' });
          }
        }
      });

      // 5. Bắn thông báo Realtime Socket cho các khoản vừa gạch nợ thành công
      for (const reqItem of updatedAdvances) {
        const formattedAmt = formatVnd(reqItem.amount);
        const msg = `Ting ting! Kế toán đã chuyển khoản giải ngân ${formattedAmt} cho Tạm ứng Tháng ${reqItem.periodMonth}/${reqItem.periodYear}.`;

        if (io && reqItem.employeeId) {
          const room = reqItem.employeeId.toString();
          io.to(room).emit('advance_payment_success', {
            message: msg,
            requestId: reqItem.id,
            amount: Number(reqItem.amount),
            paymentDate: now.toISOString()
          });
          io.to(room).emit('new_notification', {
            type: 'PAYROLL',
            title: '💸 Đã giải ngân tạm ứng',
            message: msg,
            link: '/payroll'
          });
        }

        processedItems.push({
          code: `TU${reqItem.id}`,
          type: 'advance',
          id: reqItem.id,
          employeeName: reqItem.employee?.fullName || 'Nhân viên',
          amount: Number(reqItem.amount),
          transactionRef: txRef
        });
      }

      for (const payItem of updatedPayrolls) {
        const formattedNet = formatVnd(payItem.netSalary);
        const msg = `Ting ting! Kế toán đã chuyển khoản Lương Tháng ${payItem.periodMonth}/${payItem.periodYear} (${formattedNet}). Mã GD: ${txRef}.`;

        if (io && payItem.employeeId) {
          const room = payItem.employeeId.toString();
          io.to(room).emit('payroll_payment_success', {
            message: msg,
            payrollId: payItem.id,
            amount: Number(payItem.netSalary),
            transactionRef: txRef,
            paymentDate: now.toISOString()
          });
          io.to(room).emit('new_notification', {
            type: 'PAYROLL',
            title: '💰 Lương đã về tài khoản!',
            message: msg,
            link: '/payroll'
          });
        }

        processedItems.push({
          code: `L${payItem.id}`,
          type: 'payroll',
          id: payItem.id,
          employeeName: payItem.employee?.fullName || 'Nhân viên',
          amount: Number(payItem.netSalary),
          transactionRef: txRef
        });
      }

      if (processedItems.length === 0) {
        return res.status(200).json({
          success: false,
          code: 'ALREADY_PROCESSED',
          transactionRef: txRef,
          expectedTotal,
          transferAmount: numericTransferAmount,
          processedItems,
          skippedItems,
          message: 'Tất cả khoản trong giao dịch này đã được xử lý bởi yêu cầu đồng thời khác.'
        });
      }

      return res.status(200).json({
        success: true,
        code: 'PAYMENT_PROCESSED',
        transactionRef: txRef,
        expectedTotal,
        transferAmount: numericTransferAmount,
        processedItems,
        skippedItems,
        message: `Đã giải ngân thành công ${processedItems.length} khoản (${formatVnd(expectedTotal)}).`
      });
    } catch (error) {
      console.error('[SePay Webhook] Lỗi:', error);
      return res.status(500).json({ success: false, message: 'Internal Server Error' });
    }
  }

  // Middleware khóa các API Sandbox khi chạy Production (SEPAY_SANDBOX_MODE !== 'true')
  static requireSandboxMode(req, res, next) {
    if (!isSandboxMode()) {
      return res.status(403).json({
        success: false,
        code: 'SANDBOX_DISABLED',
        message: 'Chế độ SePay Sandbox đang tắt (Production Mode). Không thể thực hiện thao tác giả lập.'
      });
    }
    return next();
  }

  // Cho Frontend biết server đang ở chế độ Sandbox hay Production (không lộ token)
  // GET /api/sepay/mode
  static getMode(req, res) {
    return res.json({
      sandboxMode: isSandboxMode()
    });
  }

  // Lấy thông tin cấu hình Sandbox hiện tại cho giao diện Simulator
  // GET /api/sepay/sandbox/config
  static async getSandboxConfig(req, res) {
    const hasEnvToken = Boolean((process.env.SEPAY_WEBHOOK_TOKEN || '').trim());
    return res.json({
      sandboxMode: isSandboxMode(),
      hasEnvToken,
      tokenDescription: hasEnvToken
        ? 'Server đang cấu hình biến SEPAY_WEBHOOK_TOKEN trong .env'
        : `Chưa đặt SEPAY_WEBHOOK_TOKEN trong .env — dùng mã mặc định "${DEMO_FALLBACK_TOKEN}" khi bật test xác thực Token`,
      demoToken: hasEnvToken ? '' : DEMO_FALLBACK_TOKEN,
      webhookEndpoint: '/api/sepay/webhook'
    });
  }

  // Công cụ Sandbox: Reset phiếu lương Paid về Approved & tạm ứng isPaid về false để test lại
  // POST /api/sepay/sandbox/reset
  static async resetSandboxPayments(req, res) {
    try {
      const { payrollIds, month, year, advanceIds } = req.body || {};
      const validPayrollIds = parsePositiveIntArray(payrollIds);
      const validAdvanceIds = parsePositiveIntArray(advanceIds);

      let resetPayrollCount = 0;
      let resetAdvanceCount = 0;

      if (validPayrollIds.length > 0) {
        const [updated] = await Payroll.update(
          { status: 'Approved', paymentDate: null, transactionRef: null },
          { where: { id: { [Op.in]: validPayrollIds }, status: 'Paid' } }
        );
        resetPayrollCount = updated;
      } else if (month !== undefined && year !== undefined && month !== '' && year !== '') {
        const m = Number(month);
        const y = Number(year);
        if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < 2000 || y > 2100) {
          return res.status(400).json({ success: false, message: 'Tháng hoặc năm reset không hợp lệ' });
        }
        const [updated] = await Payroll.update(
          { status: 'Approved', paymentDate: null, transactionRef: null },
          { where: { periodMonth: m, periodYear: y, status: 'Paid' } }
        );
        resetPayrollCount = updated;
      }

      if (validAdvanceIds.length > 0) {
        const [updatedAdv] = await AdvanceRequest.update(
          { isPaid: false, paymentDate: null },
          { where: { id: { [Op.in]: validAdvanceIds }, isPaid: true } }
        );
        resetAdvanceCount = updatedAdv;
      }

      return res.json({
        success: true,
        resetPayrollCount,
        resetAdvanceCount,
        message: `Đã khôi phục ${resetPayrollCount} phiếu lương về trạng thái "Đã duyệt" để test lại.`
      });
    } catch (error) {
      console.error('[SePay Sandbox Reset] Lỗi:', error);
      return res.status(500).json({ success: false, message: 'Không thể reset trạng thái Sandbox' });
    }
  }
}

module.exports = SepayController;
