const {
  AdvanceRequest,
  Employee,
  OnboardingRecord,
  Payroll,
  Salary,
  ScheduledEvent,
  sequelize
} = require('../models');
const { Op } = require('sequelize');
const { getPagination, formatPaginatedResponse } = require('../utils/pagination');
const { getVietnamDate } = require('../utils/dateUtils');

const ALLOWED_FINANCE_ROLES = new Set(['admin', 'hr_manager', 'accountant']);
const VALID_STATUSES = new Set(['Pending', 'Approved', 'Rejected']);
const UNPAGINATED_SAFETY_LIMIT = 500;
const MAX_REASON_LENGTH = 500;
const VND_FORMATTER = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

const createHttpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const roundCurrency = (value) => Math.round(value * 100) / 100;

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const hasFinancePermission = (user) => {
  if (!user) return false;
  const normalizedPrimary = (user.role || '').toLowerCase().replace(/\s+/g, '_');
  if (ALLOWED_FINANCE_ROLES.has(normalizedPrimary)) return true;

  const roles = Array.isArray(user.roles) ? user.roles : [];
  return roles.some((r) => {
    const roleName = (typeof r === 'string' ? r : r?.name || '').toLowerCase().replace(/\s+/g, '_');
    return ALLOWED_FINANCE_ROLES.has(roleName);
  });
};

const parseOptionalPeriod = (monthRaw, yearRaw) => {
  const result = {};
  if (monthRaw !== undefined && monthRaw !== null && monthRaw !== '') {
    const parsedMonth = Number(monthRaw);
    if (!Number.isInteger(parsedMonth) || parsedMonth < 1 || parsedMonth > 12) {
      return { error: 'Tháng kỳ lương không hợp lệ (phải là số nguyên từ 1 đến 12)' };
    }
    result.periodMonth = parsedMonth;
  }
  if (yearRaw !== undefined && yearRaw !== null && yearRaw !== '') {
    const parsedYear = Number(yearRaw);
    if (!Number.isInteger(parsedYear) || parsedYear < 2000 || parsedYear > 2100) {
      return { error: 'Năm kỳ lương không hợp lệ (phải là số nguyên từ 2000 đến 2100)' };
    }
    result.periodYear = parsedYear;
  }
  return result;
};

class AdvanceRequestController {
  // Lấy danh sách các yêu cầu tạm ứng lương của chính nhân viên đang đăng nhập (Hỗ trợ phân trang)
  // GET /api/advance-requests/me
  static async getMyRequests(req, res) {
    try {
      const { month, year, status } = req.query;
      const periodFilter = parseOptionalPeriod(month, year);
      if (periodFilter.error) {
        return res.status(400).json({ message: periodFilter.error });
      }

      const where = {
        employeeId: req.user.id,
        ...periodFilter
      };
      if (status) {
        if (!VALID_STATUSES.has(status)) {
          return res.status(400).json({ message: 'Trạng thái lọc không hợp lệ' });
        }
        where.status = status;
      }

      const { isPaginated, page, limit, offset } = getPagination(req, 10, 100);
      const queryOptions = {
        where,
        order: [['createdAt', 'DESC']]
      };

      if (isPaginated) {
        queryOptions.limit = limit;
        queryOptions.offset = offset;
        const { count, rows } = await AdvanceRequest.findAndCountAll(queryOptions);
        return formatPaginatedResponse(res, count, rows, page, limit);
      }

      queryOptions.limit = UNPAGINATED_SAFETY_LIMIT;
      const requests = await AdvanceRequest.findAll(queryOptions);
      return res.json(requests);
    } catch (error) {
      console.error('[AdvanceRequest getMyRequests]', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Kế toán / HR / Admin xem toàn bộ danh sách yêu cầu tạm ứng lương trong công ty (Hỗ trợ phân trang)
  // GET /api/advance-requests
  static async getAllRequests(req, res) {
    try {
      if (!hasFinancePermission(req.user)) {
        return res.status(403).json({
          message: 'Từ chối truy cập: Chỉ Quản trị viên hoặc Bộ phận Kế toán / Nhân sự mới có quyền xem danh sách tạm ứng lương toàn công ty!'
        });
      }

      const { month, year, employeeId, status } = req.query;
      const periodFilter = parseOptionalPeriod(month, year);
      if (periodFilter.error) {
        return res.status(400).json({ message: periodFilter.error });
      }

      const where = { ...periodFilter };
      if (employeeId) where.employeeId = String(employeeId).trim();
      if (status) {
        if (!VALID_STATUSES.has(status)) {
          return res.status(400).json({ message: 'Trạng thái lọc không hợp lệ' });
        }
        where.status = status;
      }

      const { isPaginated, page, limit, offset } = getPagination(req, 10, 100);
      const queryOptions = {
        where,
        include: [{
          model: Employee,
          as: 'employee',
          attributes: ['id', 'fullName', 'code'],
          include: [
            { model: Salary, as: 'salaryInfo', attributes: ['bankAccount', 'bankName', 'baseSalary'] },
            { model: OnboardingRecord, as: 'onboarding', attributes: ['bankAccountNumber', 'bankName'] }
          ]
        }],
        order: [['createdAt', 'DESC']]
      };

      if (isPaginated) {
        queryOptions.limit = limit;
        queryOptions.offset = offset;
        queryOptions.distinct = true;
        const { count, rows } = await AdvanceRequest.findAndCountAll(queryOptions);
        return formatPaginatedResponse(res, count, rows, page, limit);
      }

      queryOptions.limit = UNPAGINATED_SAFETY_LIMIT;
      const requests = await AdvanceRequest.findAll(queryOptions);
      return res.json(requests);
    } catch (error) {
      console.error('[AdvanceRequest getAllRequests]', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Nhân viên tạo yêu cầu xin tạm ứng cho kỳ lương tháng/năm
  // CHUAN DOANH NGHIEP:
  // - Validate số tiền dương, tháng/năm hợp lệ, lý do giới hạn độ dài
  // - Khóa theo nhân viên trong Transaction để chống race condition (double-submit)
  // - Chặn tạo đơn cho kỳ lương đã chi trả (Paid)
  // - Chặn tạo nhiều đơn Pending trong cùng kỳ
  // - Giới hạn tổng tạm ứng không quá 50% lương cơ bản (bắt buộc có cấu hình Salary hợp lệ)
  // POST /api/advance-requests
  static async createRequest(req, res) {
    try {
      const { amount, reason, periodMonth, periodYear } = req.body;
      const rawAmount = Number(amount);

      if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
        return res.status(400).json({ message: 'Số tiền tạm ứng phải là một số dương hợp lệ' });
      }
      const parsedAmount = roundCurrency(rawAmount);

      const todayVN = getVietnamDate();
      const [vnYearStr, vnMonthStr] = todayVN.split('-');
      const periodInput = parseOptionalPeriod(periodMonth, periodYear);
      if (periodInput.error) {
        return res.status(400).json({ message: periodInput.error });
      }

      const targetMonth = periodInput.periodMonth ?? parseInt(vnMonthStr, 10);
      const targetYear = periodInput.periodYear ?? parseInt(vnYearStr, 10);

      const cleanReason = typeof reason === 'string' && reason.trim().length > 0
        ? reason.trim().slice(0, MAX_REASON_LENGTH)
        : 'Tạm ứng lương định kỳ';

      // Khóa theo từng nhân viên (row-level UPDLOCK) để chống tạo trùng đơn Pending / vượt hạn mức khi gửi đồng thời
      const request = await sequelize.transaction(async (t) => {
        const lockedEmployee = await Employee.findByPk(req.user.id, {
          attributes: ['id'],
          transaction: t,
          lock: t.LOCK.UPDATE
        });
        if (!lockedEmployee) {
          throw createHttpError(404, 'Không tìm thấy thông tin nhân viên');
        }

        const [existingRequests, salaryRecord, existingPayroll] = await Promise.all([
          AdvanceRequest.findAll({
            where: {
              employeeId: req.user.id,
              periodMonth: targetMonth,
              periodYear: targetYear,
              status: { [Op.in]: ['Pending', 'Approved'] }
            },
            attributes: ['id', 'status', 'amount'],
            transaction: t
          }),
          Salary.findOne({
            where: { employeeId: req.user.id },
            attributes: ['baseSalary'],
            transaction: t
          }),
          Payroll.findOne({
            where: {
              employeeId: req.user.id,
              periodMonth: targetMonth,
              periodYear: targetYear
            },
            attributes: ['id', 'status'],
            transaction: t
          })
        ]);

        if (existingPayroll && existingPayroll.status === 'Paid') {
          throw createHttpError(
            400,
            `Bảng lương tháng ${targetMonth}/${targetYear} đã được chi trả (Paid), không thể tạo yêu cầu tạm ứng cho kỳ này.`
          );
        }

        const hasPending = existingRequests.some((r) => r.status === 'Pending');
        if (hasPending) {
          throw createHttpError(
            400,
            `Bạn đang có một yêu cầu tạm ứng lương tháng ${targetMonth}/${targetYear} đang chờ duyệt. Vui lòng chờ phê duyệt trước khi tạo yêu cầu mới.`
          );
        }

        const baseSalary = salaryRecord ? Number(salaryRecord.baseSalary) : 0;
        if (!Number.isFinite(baseSalary) || baseSalary <= 0) {
          throw createHttpError(
            400,
            'Tài khoản của bạn chưa được cấu hình mức lương cơ bản hợp lệ. Vui lòng liên hệ phòng Nhân sự / Kế toán.'
          );
        }

        const maxAdvanceLimit = roundCurrency(baseSalary * 0.5);
        const alreadyApprovedAmount = roundCurrency(
          existingRequests
            .filter((r) => r.status === 'Approved')
            .reduce((sum, r) => sum + Number(r.amount || 0), 0)
        );

        if (roundCurrency(alreadyApprovedAmount + parsedAmount) > maxAdvanceLimit) {
          const remainingLimit = Math.max(0, roundCurrency(maxAdvanceLimit - alreadyApprovedAmount));
          throw createHttpError(
            400,
            `Tổng số tiền tạm ứng tháng ${targetMonth}/${targetYear} vượt quá hạn mức 50% lương cơ bản. Hạn mức còn lại có thể ứng: ${VND_FORMATTER.format(remainingLimit)}`
          );
        }

        return AdvanceRequest.create({
          employeeId: req.user.id,
          amount: parsedAmount,
          reason: cleanReason,
          periodMonth: targetMonth,
          periodYear: targetYear,
          status: 'Pending'
        }, { transaction: t });
      });

      return res.status(201).json({ message: 'Tạo yêu cầu ứng lương thành công', request });
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({ message: error.message });
      }
      console.error('[AdvanceRequest createRequest]', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Kế toán / HR / Admin cập nhật trạng thái đơn tạm ứng (Approved / Rejected)
  // CHUAN DOANH NGHIEP:
  // - Kiểm tra role nghiêm ngặt: Admin / HR Manager / Accountant
  // - Chặn tự duyệt (Self-approval prevention)
  // - Dùng Transaction + Row-level UPDLOCK trên AdvanceRequest & Payroll để chống Race Condition / Lost Update
  // - Loại bỏ query thừa (không query Payroll 2 lần, không reload thừa)
  // - Tách việc tạo email thông báo ra ngoài transaction & bọc try/catch riêng
  // PUT /api/advance-requests/:id/status
  static async updateStatus(req, res) {
    try {
      if (!hasFinancePermission(req.user)) {
        return res.status(403).json({
          message: 'Từ chối truy cập: Chỉ Quản trị viên hoặc Bộ phận Kế toán / Nhân sự mới có thẩm quyền phê duyệt yêu cầu tạm ứng lương!'
        });
      }

      const requestId = Number(req.params.id);
      if (!Number.isInteger(requestId) || requestId <= 0) {
        return res.status(400).json({ message: 'Mã yêu cầu tạm ứng không hợp lệ' });
      }

      const { status, reason: rejectionReason } = req.body;
      if (status !== 'Approved' && status !== 'Rejected') {
        return res.status(400).json({ message: 'Trạng thái không hợp lệ. Chỉ chấp nhận Approved hoặc Rejected' });
      }

      const updateData = {
        status,
        approvedBy: req.user.id,
        approvedAt: new Date()
      };

      if (status === 'Rejected') {
        updateData.rejectionReason = typeof rejectionReason === 'string' && rejectionReason.trim().length > 0
          ? rejectionReason.trim().slice(0, MAX_REASON_LENGTH)
          : 'Cấp quản lý từ chối yêu cầu tạm ứng';
      }

      const updatedRequest = await sequelize.transaction(async (t) => {
        // 1. Khóa dòng AdvanceRequest để chống duyệt đồng thời
        const request = await AdvanceRequest.findByPk(requestId, {
          transaction: t,
          lock: t.LOCK.UPDATE
        });
        if (!request) {
          throw createHttpError(404, 'Không tìm thấy yêu cầu');
        }

        // 2. Chặn tự duyệt (Self-approval prevention)
        if (request.employeeId === req.user.id) {
          throw createHttpError(
            403,
            'Theo quy chế kiểm soát nội bộ doanh nghiệp, bạn không thể tự phê duyệt đơn tạm ứng lương của chính mình!'
          );
        }

        // 3. Chặn xử lý lặp / sửa đơn đã chốt
        if (request.status !== 'Pending') {
          throw createHttpError(
            400,
            `Yêu cầu ứng lương này đã ở trạng thái ${request.status}, không thể xử lý lại`
          );
        }

        // 4. Nếu duyệt: khóa dòng Payroll kỳ đó để tránh Lost Update khi cập nhật song song
        if (status === 'Approved') {
          const lockedPayroll = await Payroll.findOne({
            where: {
              employeeId: request.employeeId,
              periodMonth: request.periodMonth,
              periodYear: request.periodYear
            },
            attributes: ['id', 'status', 'advancePayment', 'netSalary'],
            transaction: t,
            lock: t.LOCK.UPDATE
          });

          if (lockedPayroll && lockedPayroll.status === 'Paid') {
            throw createHttpError(
              400,
              `Bảng lương tháng ${request.periodMonth}/${request.periodYear} của nhân viên này đã được chi trả (Paid), không thể duyệt tạm ứng vào kỳ đã chốt!`
            );
          }

          if (lockedPayroll) {
            const requestAmount = Number(request.amount);
            const currentAdvance = Number(lockedPayroll.advancePayment || 0);
            const newAdvance = roundCurrency(currentAdvance + requestAmount);
            const newNetSalary = Math.max(0, roundCurrency(Number(lockedPayroll.netSalary) - requestAmount));

            await lockedPayroll.update(
              {
                advancePayment: newAdvance,
                netSalary: newNetSalary
              },
              { transaction: t }
            );
          }
        }

        // 5. Cập nhật nguyên tử có điều kiện status = 'Pending'
        const [affected] = await AdvanceRequest.update(updateData, {
          where: { id: request.id, status: 'Pending' },
          transaction: t
        });
        if (affected === 0) {
          throw createHttpError(400, 'Yêu cầu ứng lương này đã được xử lý trước đó, không thể duyệt lặp');
        }

        // Cập nhật trực tiếp trên instance để không cần query reload() thừa
        request.set(updateData);
        return request;
      });

      // 6. Xếp lịch gửi email thông báo bên ngoài transaction (không làm fail API nếu lỗi queue email)
      if (status === 'Approved') {
        try {
          const employee = await Employee.findByPk(updatedRequest.employeeId, {
            attributes: ['id', 'fullName', 'email']
          });

          if (employee && employee.email) {
            const safeFullName = escapeHtml(employee.fullName);
            const safeReason = escapeHtml(updatedRequest.reason || 'Không có');
            await ScheduledEvent.create({
              creatorId: req.user.id,
              title: 'Phê duyệt Ứng lương',
              type: 'EMAIL',
              scheduledAt: new Date(),
              status: 'PENDING',
              payload: {
                to: employee.email,
                subject: 'HRMS - Yêu cầu ứng lương đã được phê duyệt',
                body: `
                  <div style="font-family: Arial, sans-serif; padding: 20px;">
                    <h2>Xin chào ${safeFullName},</h2>
                    <p>Yêu cầu ứng lương của bạn đã được phê duyệt.</p>
                    <ul>
                      <li><strong>Kỳ lương:</strong> Tháng ${updatedRequest.periodMonth}/${updatedRequest.periodYear}</li>
                      <li><strong>Số tiền:</strong> ${VND_FORMATTER.format(updatedRequest.amount)}</li>
                      <li><strong>Lý do:</strong> ${safeReason}</li>
                    </ul>
                    <p>Số tiền này sẽ được tự động cộng dồn và khấu trừ vào khoản "Thực nhận" trong phiếu lương tháng ${updatedRequest.periodMonth}/${updatedRequest.periodYear} của bạn.</p>
                    <p>Trân trọng,</p>
                    <p><strong>Phòng Nhân Sự HRMS</strong></p>
                  </div>
                `
              }
            });
          }
        } catch (emailError) {
          console.error('[AdvanceRequest updateStatus][EmailNotification]', emailError);
        }
      }

      return res.json({ message: `Đã cập nhật trạng thái thành ${status}`, request: updatedRequest });
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({ message: error.message });
      }
      console.error('[AdvanceRequest updateStatus]', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }
}

module.exports = AdvanceRequestController;
