const {
  Payroll,
  Employee,
  Attendance,
  Leave,
  Salary,
  AdvanceRequest,
  OnboardingRecord,
  sequelize
} = require('../models');
const { Op } = require('sequelize');
const ExcelJS = require('exceljs');
const EmailService = require('../services/emailService');
const { calculateLeaveDays } = require('../utils/leaveUtils');
const { getPagination, formatPaginatedResponse } = require('../utils/pagination');

const ALLOWED_PAYROLL_STATUSES = new Set(['Pending', 'Approved', 'Paid']);
const UNPAGINATED_SAFETY_LIMIT = 500;
const VND_FORMATTER = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

const createHttpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const parsePositiveIntId = (raw) => {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
};

const parseMonthYear = (monthRaw, yearRaw, required = true) => {
  const result = {};
  if (monthRaw === undefined || monthRaw === null || monthRaw === '') {
    if (required) return { error: 'Vui lòng cung cấp tháng và năm hợp lệ' };
  } else {
    const m = Number(monthRaw);
    if (!Number.isInteger(m) || m < 1 || m > 12) {
      return { error: 'Tháng không hợp lệ (phải là số nguyên từ 1 đến 12)' };
    }
    result.month = m;
  }

  if (yearRaw === undefined || yearRaw === null || yearRaw === '') {
    if (required) return { error: 'Vui lòng cung cấp tháng và năm hợp lệ' };
  } else {
    const y = Number(yearRaw);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) {
      return { error: 'Năm không hợp lệ (phải là số nguyên từ 2000 đến 2100)' };
    }
    result.year = y;
  }

  return result;
};

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

// Chống Excel Formula Injection (=, +, -, @, tab, newline ở đầu chuỗi)
const sanitizeExcelCell = (value) => {
  const str = String(value ?? '');
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
};

class PayrollController {
  // Nhân viên xem lịch sử bảng lương cá nhân (Hỗ trợ phân trang)
  // GET /api/payroll/me
  static async getMyPayrolls(req, res) {
    try {
      const { isPaginated, page, limit, offset } = getPagination(req, 10, 100);
      const queryOptions = {
        where: { employeeId: req.user.id },
        include: [{
          model: Employee,
          as: 'employee',
          attributes: ['id', 'fullName', 'code', 'department'],
          include: [
            { model: Salary, as: 'salaryInfo', attributes: ['bankAccount', 'bankName'] },
            { model: OnboardingRecord, as: 'onboarding', attributes: ['bankAccountNumber', 'bankName'] }
          ]
        }],
        order: [['periodYear', 'DESC'], ['periodMonth', 'DESC']]
      };

      if (isPaginated) {
        queryOptions.limit = limit;
        queryOptions.offset = offset;
        queryOptions.distinct = true;
        const { count, rows } = await Payroll.findAndCountAll(queryOptions);
        return formatPaginatedResponse(res, count, rows, page, limit);
      }

      queryOptions.limit = UNPAGINATED_SAFETY_LIMIT;
      const payrolls = await Payroll.findAll(queryOptions);
      return res.json(payrolls);
    } catch (error) {
      console.error('Error fetching my payrolls:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Kế toán / HR / Admin xem toàn bộ bảng lương theo tháng/năm (Hỗ trợ phân trang)
  // GET /api/payroll
  static async getAllPayrolls(req, res) {
    try {
      const periodCheck = parseMonthYear(req.query.month, req.query.year, false);
      if (periodCheck.error) {
        return res.status(400).json({ message: periodCheck.error });
      }

      const where = {};
      if (periodCheck.month !== undefined) where.periodMonth = periodCheck.month;
      if (periodCheck.year !== undefined) where.periodYear = periodCheck.year;

      const { isPaginated, page, limit, offset } = getPagination(req, 10, 100);
      const queryOptions = {
        where,
        include: [{
          model: Employee,
          as: 'employee',
          attributes: ['id', 'fullName', 'code', 'department'],
          where: { isDeleted: false },
          required: true,
          include: [
            { model: Salary, as: 'salaryInfo', attributes: ['bankAccount', 'bankName'] },
            { model: OnboardingRecord, as: 'onboarding', attributes: ['bankAccountNumber', 'bankName'] }
          ]
        }],
        order: [['periodYear', 'DESC'], ['periodMonth', 'DESC']]
      };

      if (isPaginated) {
        queryOptions.limit = limit;
        queryOptions.offset = offset;
        queryOptions.distinct = true;
        const { count, rows } = await Payroll.findAndCountAll(queryOptions);
        return formatPaginatedResponse(res, count, rows, page, limit);
      }

      queryOptions.limit = UNPAGINATED_SAFETY_LIMIT;
      const payrolls = await Payroll.findAll(queryOptions);
      return res.json(payrolls);
    } catch (error) {
      console.error('Error fetching all payrolls:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Tính toán tự động bảng lương cho nhân viên trong kỳ tháng/năm
  // FIX: Validate chặt month/year, loại bản ghi chấm công ảo nghỉ phép, ép kiểu số an toàn, Transaction + UPDLOCK chống tạo đúp / ghi đè Paid
  // POST /api/payroll/calculate
  static async calculatePayroll(req, res) {
    try {
      const periodCheck = parseMonthYear(req.body?.month, req.body?.year, true);
      if (periodCheck.error) {
        return res.status(400).json({ message: periodCheck.error });
      }
      const { month, year } = periodCheck;
      const { employeeIds } = req.body;

      const whereClause = { status: 'active', isDeleted: false };
      if (employeeIds !== undefined) {
        if (!Array.isArray(employeeIds)) {
          return res.status(400).json({ message: 'employeeIds phải là một mảng' });
        }
        const cleanIds = [...new Set(employeeIds.map((id) => String(id || '').trim()).filter(Boolean))];
        if (cleanIds.length > 0) {
          whereClause.id = { [Op.in]: cleanIds };
        }
      }

      const employees = await Employee.findAll({
        where: whereClause,
        attributes: ['id', 'fullName', 'code', 'department'],
        include: [{ model: Salary, as: 'salaryInfo' }]
      });

      const empIds = employees.map((e) => e.id);
      if (empIds.length === 0) {
        return res.json({ message: 'Không có nhân viên hợp lệ để tính lương', count: 0, data: [] });
      }

      const padMonth = String(month).padStart(2, '0');
      const lastDay = new Date(year, month, 0).getDate();
      const startDateStr = `${year}-${padMonth}-01`;
      const endDateStr = `${year}-${padMonth}-${String(lastDay).padStart(2, '0')}`;
      const startDate = new Date(year, month - 1, 1, 0, 0, 0);
      const endDate = new Date(year, month, 0, 23, 59, 59);

      // Số ngày làm việc tiêu chuẩn trong tháng (trừ T7, CN)
      let standardWorkingDays = 0;
      for (let day = 1; day <= lastDay; day++) {
        const d = new Date(year, month - 1, day, 12, 0, 0);
        if (d.getDay() !== 0 && d.getDay() !== 6) standardWorkingDays++;
      }
      const validStandardDays = standardWorkingDays > 0 ? standardWorkingDays : 22;

      // 4 query song song cho toàn bộ nhân viên (không N+1 khi đọc)
      const [allAttendances, allLeaves, allPayrolls, allAdvanceRequests] = await Promise.all([
        Attendance.findAll({
          where: {
            employeeId: { [Op.in]: empIds },
            date: { [Op.between]: [startDateStr, endDateStr] },
            status: { [Op.in]: ['Present', 'Late', 'Half-day'] },
            [Op.or]: [
              { notes: null },
              { notes: { [Op.notLike]: 'Nghỉ phép được duyệt%' } }
            ]
          },
          attributes: ['employeeId', 'date', 'status', 'checkInTime', 'checkOutTime']
        }),
        Leave.findAll({
          where: {
            employeeId: { [Op.in]: empIds },
            status: 'Approved',
            leaveType: { [Op.ne]: 'Unpaid' },
            startDate: { [Op.lte]: endDateStr },
            endDate: { [Op.gte]: startDateStr }
          },
          attributes: ['employeeId', 'startDate', 'endDate']
        }),
        Payroll.findAll({
          where: { employeeId: { [Op.in]: empIds }, periodMonth: month, periodYear: year }
        }),
        AdvanceRequest.findAll({
          where: { employeeId: { [Op.in]: empIds }, periodMonth: month, periodYear: year, status: 'Approved' },
          attributes: ['employeeId', 'amount']
        })
      ]);

      const attByEmp = {};
      for (const a of allAttendances) {
        if (!attByEmp[a.employeeId]) attByEmp[a.employeeId] = [];
        attByEmp[a.employeeId].push(a);
      }
      const leavesByEmp = {};
      for (const l of allLeaves) {
        if (!leavesByEmp[l.employeeId]) leavesByEmp[l.employeeId] = [];
        leavesByEmp[l.employeeId].push(l);
      }
      const payrollByEmp = {};
      for (const p of allPayrolls) {
        payrollByEmp[p.employeeId] = p;
      }
      const advanceByEmp = {};
      for (const ar of allAdvanceRequests) {
        advanceByEmp[ar.employeeId] = (advanceByEmp[ar.employeeId] || 0) + Number(ar.amount || 0);
      }

      const results = [];

      for (const emp of employees) {
        const preloadedPayroll = payrollByEmp[emp.id];
        if (preloadedPayroll && preloadedPayroll.status === 'Paid') {
          results.push(preloadedPayroll);
          continue;
        }

        const attendances = attByEmp[emp.id] || [];
        const leaves = leavesByEmp[emp.id] || [];
        const approvedLeaveDays = calculateLeaveDays(leaves, startDate, endDate);

        const baseSalary = emp.salaryInfo ? Number(emp.salaryInfo.baseSalary || 0) : 15000000;
        const allowance = emp.salaryInfo ? Number(emp.salaryInfo.allowance || 0) : 0;
        const otMultiplier = emp.salaryInfo ? Number(emp.salaryInfo.otMultiplier || 1.5) : 1.5;

        const dailyRate = baseSalary / validStandardDays;
        const dynamicHourlyRate = dailyRate / 8;

        let totalRegularHours = 0;
        let totalWeekdayOvertimeHours = 0;
        let totalWeekendOvertimeHours = 0;
        let lateCount = 0;

        for (const att of attendances) {
          if (att.status === 'Late') lateCount++;

          if (att.checkInTime && att.checkOutTime) {
            const checkIn = new Date(att.checkInTime);
            const checkOut = new Date(att.checkOutTime);
            let hours = (checkOut - checkIn) / (1000 * 60 * 60);

            const noonStart = new Date(`${att.date}T12:00:00+07:00`);
            const noonEnd = new Date(`${att.date}T13:00:00+07:00`);
            if (checkIn <= noonStart && checkOut >= noonEnd) {
              hours -= 1;
            }
            if (hours <= 0) continue;

            const attendanceDay = new Date(`${att.date}T12:00:00+07:00`).getDay();

            if (attendanceDay === 0) {
              // Chủ nhật -> OT 200%
              totalWeekendOvertimeHours += hours;
            } else if (attendanceDay === 6) {
              // Thứ 7: Sáng tối đa 4h giờ thường, chiều OT 200%
              let morningHours = 0;
              let afternoonHours = 0;
              if (checkOut <= noonStart) {
                morningHours = hours;
              } else if (checkIn >= noonEnd) {
                afternoonHours = hours;
              } else {
                morningHours = Math.max(0, (noonStart - checkIn) / (1000 * 60 * 60));
                afternoonHours = Math.max(0, (checkOut - noonEnd) / (1000 * 60 * 60));
              }
              totalRegularHours += Math.min(morningHours, 4);
              totalWeekendOvertimeHours += Math.max(0, afternoonHours);
            } else {
              // Ngày thường: tối đa 8h giờ thường, phần dư OT ngày thường
              totalRegularHours += Math.min(hours, 8);
              if (hours > 8) {
                totalWeekdayOvertimeHours += (hours - 8);
              }
            }
          }
        }

        const leaveHours = approvedLeaveDays * 8;
        const weekdayOtRate = dynamicHourlyRate * Math.max(1.5, otMultiplier);
        const weekendOtRate = dynamicHourlyRate * 2.0;
        const overtimePay = (totalWeekdayOvertimeHours * weekdayOtRate) + (totalWeekendOvertimeHours * weekendOtRate);

        const grossWorkSalary = (totalRegularHours + leaveHours) * dynamicHourlyRate + overtimePay;
        const lateDeductions = lateCount * 50000;
        const insuranceDeduction = baseSalary * 0.105; // 8% BHXH + 1.5% BHYT + 1% BHTN
        const totalDeductions = lateDeductions + insuranceDeduction;

        // Thuế TNCN lũy tiến từng phần (giảm trừ bản thân 11 triệu/tháng)
        const PERSONAL_DEDUCTION = 11000000;
        const taxableIncome = Math.max(0, grossWorkSalary + allowance - lateDeductions - insuranceDeduction - PERSONAL_DEDUCTION);
        let tax = 0;
        if (taxableIncome > 0) {
          if (taxableIncome <= 5000000) tax = taxableIncome * 0.05;
          else if (taxableIncome <= 10000000) tax = taxableIncome * 0.10 - 250000;
          else if (taxableIncome <= 18000000) tax = taxableIncome * 0.15 - 750000;
          else if (taxableIncome <= 32000000) tax = taxableIncome * 0.20 - 1650000;
          else if (taxableIncome <= 52000000) tax = taxableIncome * 0.25 - 3250000;
          else if (taxableIncome <= 80000000) tax = taxableIncome * 0.30 - 5850000;
          else tax = taxableIncome * 0.35 - 9850000;
        }
        tax = Math.max(0, Math.round(tax));

        const totalGrossIncome = Math.round(grossWorkSalary + allowance);
        const totalWorkedHours = totalRegularHours + totalWeekdayOvertimeHours + totalWeekendOvertimeHours;
        const totalAdvanceApproved = advanceByEmp[emp.id] || 0;

        // Bọc Transaction + khóa dòng theo nhân viên để chống tạo đúp bảng lương hoặc ghi đè bảng lương vừa Paid
        const savedPayroll = await sequelize.transaction(async (t) => {
          await Employee.findByPk(emp.id, {
            attributes: ['id'],
            transaction: t,
            lock: t.LOCK.UPDATE
          });

          let existingPayroll = await Payroll.findOne({
            where: { employeeId: emp.id, periodMonth: month, periodYear: year },
            transaction: t,
            lock: t.LOCK.UPDATE
          });

          if (existingPayroll && existingPayroll.status === 'Paid') {
            return existingPayroll;
          }

          const manualAdvance = existingPayroll && existingPayroll.advancePayment
            ? Number(existingPayroll.advancePayment)
            : 0;
          const advancePayment = Math.round(Math.max(manualAdvance, totalAdvanceApproved));
          const netSalary = Math.max(
            0,
            totalGrossIncome - Math.round(totalDeductions) - tax - advancePayment
          );

          const payrollData = {
            baseSalary,
            allowance,
            workedHours: Math.round(totalWorkedHours * 10) / 10,
            overtimePay: Math.round(overtimePay),
            grossSalary: totalGrossIncome,
            deductions: Math.round(totalDeductions),
            tax,
            advancePayment,
            netSalary: Math.round(netSalary),
            status: 'Pending'
          };

          if (existingPayroll) {
            await existingPayroll.update(payrollData, { transaction: t });
            return existingPayroll;
          }

          return Payroll.create(
            { ...payrollData, employeeId: emp.id, periodMonth: month, periodYear: year },
            { transaction: t }
          );
        });

        results.push(savedPayroll);
      }

      return res.json({ message: 'Đã tính lương thành công', count: results.length, data: results });
    } catch (error) {
      console.error('Error calculating payroll:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Cập nhật trạng thái bảng lương (Pending, Approved, Paid) — bọc Transaction + UPDLOCK chống ghi đè Paid
  // PUT /api/payroll/:id/status
  static async updateStatus(req, res) {
    try {
      const payrollId = parsePositiveIntId(req.params.id);
      if (!payrollId) {
        return res.status(400).json({ message: 'Mã bảng lương không hợp lệ' });
      }

      const { status } = req.body;
      if (!ALLOWED_PAYROLL_STATUSES.has(status)) {
        return res.status(400).json({ message: 'Trạng thái không hợp lệ. Chỉ chấp nhận: Pending, Approved, Paid' });
      }

      const payroll = await sequelize.transaction(async (t) => {
        const locked = await Payroll.findByPk(payrollId, {
          transaction: t,
          lock: t.LOCK.UPDATE
        });
        if (!locked) {
          throw createHttpError(404, 'Không tìm thấy bảng lương');
        }
        if (locked.status === 'Paid') {
          throw createHttpError(400, 'Bảng lương này đã được thanh toán (Paid), không thể thay đổi trạng thái nữa');
        }

        const updatePayload = { status };
        if (status === 'Paid' && !locked.paymentDate) {
          updatePayload.paymentDate = new Date();
        }
        await locked.update(updatePayload, { transaction: t });
        return locked;
      });

      return res.json({ message: 'Đã cập nhật trạng thái', payroll });
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({ message: error.message });
      }
      console.error('Error updating payroll status:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Điều chỉnh tạm ứng bằng tay trên bảng lương — Transaction + UPDLOCK + tính lại netSalary chính xác từ Gross
  // PUT /api/payroll/:id/advance
  static async updateAdvancePayment(req, res) {
    try {
      const payrollId = parsePositiveIntId(req.params.id);
      if (!payrollId) {
        return res.status(400).json({ message: 'Mã bảng lương không hợp lệ' });
      }

      const newAdvance = Number(req.body?.advancePayment);
      if (!Number.isFinite(newAdvance) || newAdvance < 0) {
        return res.status(400).json({ message: 'Số tiền tạm ứng không hợp lệ (phải lớn hơn hoặc bằng 0)' });
      }
      const roundedAdvance = Math.round(newAdvance);

      const payroll = await sequelize.transaction(async (t) => {
        const locked = await Payroll.findByPk(payrollId, {
          transaction: t,
          lock: t.LOCK.UPDATE
        });
        if (!locked) {
          throw createHttpError(404, 'Không tìm thấy bảng lương');
        }
        if (locked.status === 'Paid') {
          throw createHttpError(400, 'Bảng lương này đã được thanh toán (Paid), không thể chỉnh sửa tạm ứng nữa');
        }

        // Tính lại netSalary từ Gross - Khấu trừ - Thuế - Tạm ứng mới (tránh sai lệch khi netSalary cũ từng bị chạm sàn 0)
        const resolvedGross = PayrollController.resolveGrossSalary(locked);
        const totalDeductionsAndTax = Number(locked.deductions || 0) + Number(locked.tax || 0);
        const newNetSalary = Math.max(0, Math.round(resolvedGross - totalDeductionsAndTax - roundedAdvance));

        await locked.update(
          { advancePayment: roundedAdvance, netSalary: newNetSalary },
          { transaction: t }
        );
        return locked;
      });

      return res.json({ message: 'Đã cập nhật tạm ứng lương', payroll });
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({ message: error.message });
      }
      console.error('Error updating advance payment:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Phê duyệt hàng loạt bảng lương của cả tháng & gửi email phiếu lương
  // FIX N+1: 1 bulk UPDATE + 1 query Attendance cho toàn bộ nhân viên + EmailService singleton + escapeHtml + chỉ load cột cần thiết của Employee
  // POST /api/payroll/approve-all
  static async approveAll(req, res) {
    try {
      const periodCheck = parseMonthYear(req.body?.month, req.body?.year, true);
      if (periodCheck.error) {
        return res.status(400).json({ message: periodCheck.error });
      }
      const { month, year } = periodCheck;
      const { payrollIds } = req.body;

      const whereClause = { periodMonth: month, periodYear: year };
      if (payrollIds !== undefined) {
        if (!Array.isArray(payrollIds)) {
          return res.status(400).json({ message: 'payrollIds phải là một mảng' });
        }
        const validIds = payrollIds.map(parsePositiveIntId).filter(Boolean);
        if (validIds.length > 0) {
          whereClause.id = { [Op.in]: validIds };
        }
      }

      const payrolls = await Payroll.findAll({
        where: whereClause,
        include: [{
          model: Employee,
          as: 'employee',
          where: { isDeleted: false },
          attributes: ['id', 'fullName', 'code', 'email', 'department'],
          required: true
        }]
      });

      if (payrolls.length === 0) {
        return res.status(404).json({ message: 'Không tìm thấy bảng lương nào cho kỳ này' });
      }

      // Lọc các bảng lương chưa Paid (bảo vệ bảng lương đã thanh toán)
      const approvablePayrolls = payrolls.filter((p) => p.status !== 'Paid');
      if (approvablePayrolls.length === 0) {
        return res.json({ message: 'Tất cả bảng lương trong kỳ này đã được thanh toán (Paid).' });
      }

      const approvableIds = approvablePayrolls.map((p) => p.id);
      const approvableEmpIds = [...new Set(approvablePayrolls.map((p) => p.employeeId))];

      const padMonth = String(month).padStart(2, '0');
      const lastDay = new Date(year, month, 0).getDate();
      const startDate = `${year}-${padMonth}-01`;
      const endDate = `${year}-${padMonth}-${String(lastDay).padStart(2, '0')}`;

      // 1 Bulk UPDATE + 1 Query Attendance duy nhất cho toàn bộ nhân viên (triệt tiêu hoàn toàn N+1)
      const [, allAttendances] = await Promise.all([
        Payroll.update(
          { status: 'Approved' },
          { where: { id: { [Op.in]: approvableIds }, status: { [Op.ne]: 'Paid' } } }
        ),
        Attendance.findAll({
          where: {
            employeeId: { [Op.in]: approvableEmpIds },
            date: { [Op.between]: [startDate, endDate] },
            status: { [Op.in]: ['Present', 'Late', 'Half-day'] },
            [Op.or]: [
              { notes: null },
              { notes: { [Op.notLike]: 'Nghỉ phép được duyệt%' } }
            ]
          },
          attributes: ['employeeId', 'date', 'checkInTime', 'checkOutTime'],
          order: [['date', 'ASC']]
        })
      ]);

      const attByEmp = {};
      for (const att of allAttendances) {
        if (!attByEmp[att.employeeId]) attByEmp[att.employeeId] = [];
        attByEmp[att.employeeId].push(att);
      }

      const formatCurrency = (val) => VND_FORMATTER.format(val || 0);
      let sentCount = 0;

      for (const payroll of approvablePayrolls) {
        if (!payroll.employee?.email) continue;

        const attendances = attByEmp[payroll.employeeId] || [];
        let attendanceHtml = `
          <table border="1" cellpadding="5" cellspacing="0" style="width: 100%; border-collapse: collapse; margin-top: 15px;">
            <tr style="background-color: #f3f4f6;">
              <th>Ngày</th>
              <th>Giờ vào</th>
              <th>Giờ ra</th>
              <th>Số giờ</th>
            </tr>
        `;

        for (const att of attendances) {
          let hours = 0;
          const inTime = att.checkInTime ? new Date(att.checkInTime).toLocaleTimeString('vi-VN') : '-';
          const outTime = att.checkOutTime ? new Date(att.checkOutTime).toLocaleTimeString('vi-VN') : '-';

          if (att.checkInTime && att.checkOutTime) {
            const checkIn = new Date(att.checkInTime);
            const checkOut = new Date(att.checkOutTime);
            hours = (checkOut - checkIn) / (1000 * 60 * 60);
            const noonStart = new Date(`${att.date}T12:00:00+07:00`);
            const noonEnd = new Date(`${att.date}T13:00:00+07:00`);
            if (checkIn <= noonStart && checkOut >= noonEnd) hours -= 1;
            if (hours < 0) hours = 0;
          }

          attendanceHtml += `
            <tr>
              <td style="text-align: center;">${new Date(`${att.date}T12:00:00+07:00`).toLocaleDateString('vi-VN')}</td>
              <td style="text-align: center;">${inTime}</td>
              <td style="text-align: center;">${outTime}</td>
              <td style="text-align: center;">${hours > 0 ? `${hours.toFixed(2)} h` : '-'}</td>
            </tr>
          `;
        }
        attendanceHtml += '</table>';

        const resolvedGross = PayrollController.resolveGrossSalary(payroll);
        const totalDeductionsAndTax = Number(payroll.deductions || 0) + Number(payroll.tax || 0);
        const safeFullName = escapeHtml(payroll.employee.fullName);
        const safeCode = escapeHtml(payroll.employee.code);

        // Gửi bất đồng bộ qua EmailService singleton
        EmailService.sendMail(
          payroll.employee.email,
          `Phiếu lương tháng ${month}/${year} - HRMS 4.0`,
          `
            <div style="font-family: Arial, sans-serif; color: #333;">
              <h2>Phiếu lương tháng ${month}/${year}</h2>
              <p>Xin chào <strong>${safeFullName}</strong> (${safeCode}),</p>
              <p>Phòng Hành chính Nhân sự xin gửi bạn chi tiết bảng lương tháng này:</p>
              <ul style="list-style: none; padding-left: 0; line-height: 1.7;">
                <li><strong>Lương cơ bản (định mức tháng):</strong> ${formatCurrency(payroll.baseSalary)}</li>
                <li><strong>Tổng giờ làm thực tế:</strong> ${Number(payroll.workedHours || 0).toFixed(2)} giờ</li>
                <li><strong>Phụ cấp:</strong> ${formatCurrency(payroll.allowance)}</li>
                <li><strong>Thưởng OT:</strong> <span style="color: green;">${formatCurrency(payroll.overtimePay)}</span></li>
                <li style="margin-top: 6px; padding-top: 6px; border-top: 1px dashed #d1d5db;">
                  <strong>Tổng thu nhập tháng (Gross thực tế):</strong> <span style="color: #1d4ed8; font-weight: bold;">${formatCurrency(resolvedGross)}</span>
                </li>
                <li><strong>Khấu trừ (BHXH 10.5%, đi trễ) &amp; Thuế TNCN:</strong> <span style="color: red;">-${formatCurrency(totalDeductionsAndTax)}</span></li>
                <li><strong>Ứng lương:</strong> <span style="color: red;">-${formatCurrency(payroll.advancePayment)}</span></li>
                <li style="margin-top: 6px; padding-top: 6px; border-top: 1px solid #d1d5db;">
                  <h3 style="color: #2563eb; margin: 4px 0;">Thực nhận (Net): ${formatCurrency(payroll.netSalary)}</h3>
                </li>
              </ul>
              <h3>Chi tiết điểm danh (Check-in/Check-out)</h3>
              ${attendanceHtml}
              <p style="margin-top: 20px;">Trân trọng,<br/>Phòng Hành chính Nhân sự</p>
            </div>
          `
        ).catch((err) => console.error('Lỗi gửi mail bảng lương:', err.message));

        sentCount++;
      }

      return res.json({ message: `Đã duyệt bảng lương và gửi ${sentCount} email thành công!` });
    } catch (error) {
      console.error('Error approving all payrolls:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Xuất bảng lương cả tháng ra file Excel (.xlsx) — chống Formula Injection & Header Injection
  // GET /api/payroll/export-excel
  static async exportExcel(req, res) {
    try {
      const periodCheck = parseMonthYear(req.query.month, req.query.year, true);
      if (periodCheck.error) {
        return res.status(400).json({ message: periodCheck.error });
      }
      const { month, year } = periodCheck;

      const payrolls = await Payroll.findAll({
        where: { periodMonth: month, periodYear: year },
        include: [{
          model: Employee,
          as: 'employee',
          attributes: ['id', 'fullName', 'code', 'department']
        }],
        order: [['periodYear', 'DESC'], ['periodMonth', 'DESC']]
      });

      if (payrolls.length === 0) {
        return res.status(404).json({ message: 'Không tìm thấy bảng lương nào cho kỳ này' });
      }

      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet(`Lương T${month}-${year}`);

      worksheet.columns = [
        { header: 'Mã NV', key: 'code', width: 15 },
        { header: 'Họ và tên', key: 'fullName', width: 30 },
        { header: 'Phòng ban', key: 'department', width: 20 },
        { header: 'Lương CB', key: 'baseSalary', width: 20 },
        { header: 'Phụ cấp', key: 'allowance', width: 15 },
        { header: 'Giờ làm', key: 'workedHours', width: 15 },
        { header: 'Tiền OT', key: 'overtimePay', width: 20 },
        { header: 'Tổng thu nhập (Gross)', key: 'grossSalary', width: 22 },
        { header: 'Khấu trừ (Bảo hiểm & Đi trễ)', key: 'deductions', width: 25 },
        { header: 'Thuế', key: 'tax', width: 15 },
        { header: 'Ứng lương', key: 'advancePayment', width: 20 },
        { header: 'Thực nhận', key: 'netSalary', width: 20 },
      ];

      for (const p of payrolls) {
        worksheet.addRow({
          code: sanitizeExcelCell(p.employee?.code || ''),
          fullName: sanitizeExcelCell(p.employee?.fullName || ''),
          department: sanitizeExcelCell(p.employee?.department || ''),
          baseSalary: Number(p.baseSalary || 0),
          allowance: Number(p.allowance || 0),
          workedHours: Number(p.workedHours || 0),
          overtimePay: Number(p.overtimePay || 0),
          grossSalary: PayrollController.resolveGrossSalary(p),
          deductions: Number(p.deductions || 0),
          tax: Number(p.tax || 0),
          advancePayment: Number(p.advancePayment || 0),
          netSalary: Number(p.netSalary || 0),
        });
      }

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="BangLuong_T${month}_${year}.xlsx"`
      );

      await workbook.xlsx.write(res);
      return res.end();
    } catch (error) {
      console.error('Error exporting excel:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  static resolveGrossSalary(p) {
    if (p?.grossSalary !== null && p?.grossSalary !== undefined) {
      return Math.round(Number(p.grossSalary));
    }
    const baseSalary = Number(p?.baseSalary || 0);
    const allowance = Number(p?.allowance || 0);
    const overtimePay = Number(p?.overtimePay || 0);
    const workedHours = Number(p?.workedHours || 0);
    const totalDeductions = Number(p?.deductions || 0) + Number(p?.tax || 0) + Number(p?.advancePayment || 0);
    const netSalary = Number(p?.netSalary || 0);

    if (netSalary > 0) {
      return Math.round(netSalary + totalDeductions);
    }

    const month = Number(p?.periodMonth || 1);
    const year = Number(p?.periodYear || new Date().getFullYear());
    const lastDay = new Date(year, month, 0).getDate();
    let standardWorkingDays = 0;
    for (let d = 1; d <= lastDay; d++) {
      const dow = new Date(year, month - 1, d, 12, 0, 0).getDay();
      if (dow !== 0 && dow !== 6) standardWorkingDays++;
    }
    const hourlyRate = baseSalary / ((standardWorkingDays || 22) * 8);
    const estimatedOtHours = hourlyRate > 0 ? overtimePay / (hourlyRate * 1.5) : 0;
    const regularHours = Math.max(0, workedHours - estimatedOtHours);
    return Math.round(regularHours * hourlyRate + allowance + overtimePay);
  }
}

module.exports = PayrollController;
