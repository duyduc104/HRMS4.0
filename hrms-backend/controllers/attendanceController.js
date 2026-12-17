const { Op, literal } = require('sequelize');
const {
  Attendance,
  AttendanceExplanation,
  Employee,
  Leave,
  sequelize
} = require('../models');
const telegramBot = require('../services/telegramBot');
const EmailService = require('../services/emailService');
const { AttendanceFacade } = require('../services/attendance/attendanceFacade');
const { getVietnamDate } = require('../utils/dateUtils');
const { getPagination } = require('../utils/pagination');

const UNPAGINATED_HISTORY_LIMIT = 500;
const UNPAGINATED_EMPLOYEE_HISTORY_LIMIT = 2000;
const MAX_EXPLANATION_LENGTH = 2000;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const createHttpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const parsePositiveIntId = (raw) => {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
};

const isValidDateStr = (dateStr) => {
  if (typeof dateStr !== 'string' || !DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(y, m - 1, d);
  return check.getFullYear() === y && check.getMonth() === m - 1 && check.getDate() === d;
};

const getNormalizedRoles = (user) => {
  const roles = new Set();
  if (user?.role) {
    roles.add(String(user.role).toLowerCase().replace(/\s+/g, '_'));
  }
  if (Array.isArray(user?.roles)) {
    for (const r of user.roles) {
      const name = typeof r === 'string' ? r : r?.name;
      if (name) roles.add(String(name).toLowerCase().replace(/\s+/g, '_'));
    }
  }
  return roles;
};

const getManagerScope = (user) => {
  const roles = getNormalizedRoles(user);
  const isAdmin = roles.has('admin');
  const isHR = roles.has('hr_manager');
  const isAdminOrHR = isAdmin || isHR;
  const isDeptManager = !isAdminOrHR && (roles.has('department_manager') || roles.has('team_lead'));
  return {
    roles,
    isAdmin,
    isHR,
    isAdminOrHR,
    isDeptManager,
    canManage: isAdminOrHR || isDeptManager
  };
};

class AttendanceController {
  // Xác minh khuôn mặt trước khi check-in / check-out (Bảo mật 2 bước - Facade Pattern)
  static async verifyFace(req, res) {
    try {
      const { faceVector } = req.body;
      const userId = req.user.id;

      const result = await AttendanceFacade.verifyFace({ userId, faceVector });
      return res.status(200).json(result);
    } catch (error) {
      if (error.status) {
        return res.status(error.status).json({ message: error.message });
      }
      console.error('[VerifyFace] Error:', error);
      return res.status(500).json({ message: 'Lỗi server khi xác minh khuôn mặt' });
    }
  }

  // Ghi nhận chấm công vào ca (Check-in - Facade Pattern)
  static async checkIn(req, res) {
    try {
      const { verifyToken, image, latitude, longitude } = req.body;
      const userId = req.user.id;
      const userRoles = req.user.roles || [req.user.role];
      const io = req.app.get('io');

      const result = await AttendanceFacade.checkIn({
        userId,
        userRoles,
        verifyToken,
        latitude,
        longitude,
        image,
        io
      });

      return res.status(201).json(result);
    } catch (error) {
      if (error.status) {
        const payload = { message: error.message };
        if (error.code) payload.code = error.code;
        if (error.data) Object.assign(payload, error.data);
        return res.status(error.status).json(payload);
      }
      console.error('[Attendance] ❌ Check-in error:', error);
      return res.status(500).json({ message: 'Lỗi server khi chấm công' });
    }
  }

  // Ghi nhận chấm công ra ca (Check-out - Facade Pattern)
  static async checkOut(req, res) {
    try {
      const { verifyToken, image, latitude, longitude } = req.body;
      const userId = req.user.id;

      const result = await AttendanceFacade.checkOut({
        userId,
        verifyToken,
        latitude,
        longitude,
        image
      });

      return res.status(200).json(result);
    } catch (error) {
      if (error.status) {
        const payload = { message: error.message };
        if (error.code) payload.code = error.code;
        if (error.data) Object.assign(payload, error.data);
        return res.status(error.status).json(payload);
      }
      console.error('[Attendance] ❌ Check-out error:', error);
      return res.status(500).json({ message: 'Lỗi server khi chấm công ra' });
    }
  }

  // Lấy trạng thái chấm công ngày hôm nay của nhân viên đang đăng nhập
  static async getToday(req, res) {
    try {
      const userId = req.user.id;
      const today = getVietnamDate();

      const attendance = await Attendance.findOne({
        where: {
          employeeId: userId,
          date: today,
        }
      });

      return res.status(200).json({
        attendance: attendance || null,
      });
    } catch (error) {
      console.error('[Attendance] ❌ Get today error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Lấy lịch sử chấm công theo tháng/năm (kèm gộp đơn nghỉ phép đã duyệt)
  // FIX: Chặt phân quyền phòng ban (fail-closed), validate days <= lastDay, đồng bộ filter days với Leave, Promise.all
  static async getEmployeeHistory(req, res) {
    try {
      let { employeeId, year, month, days } = req.query;
      const { isAdminOrHR, isDeptManager } = getManagerScope(req.user);

      // Phân quyền fail-closed
      let deptFilterForManager = null;
      if (isAdminOrHR) {
        // Giữ nguyên employeeId (nếu không truyền thì xem danh sách trong giới hạn an toàn)
      } else if (isDeptManager) {
        if (employeeId && String(employeeId) !== String(req.user.id)) {
          if (!req.user.department) {
            return res.status(403).json({
              message: 'Tài khoản quản lý chưa được gán phòng ban, không thể xem dữ liệu nhân viên khác'
            });
          }
          const targetEmp = await Employee.findByPk(employeeId, { attributes: ['id', 'department'] });
          if (!targetEmp || targetEmp.department !== req.user.department) {
            return res.status(403).json({
              message: 'Trưởng phòng chỉ có thể xem lịch sử chấm công của nhân viên thuộc phòng ban mình quản lý'
            });
          }
        } else if (!employeeId) {
          if (req.user.department) {
            deptFilterForManager = req.user.department;
          } else {
            employeeId = req.user.id;
          }
        }
      } else {
        employeeId = req.user.id;
      }

      // Dùng múi giờ Việt Nam cho năm/tháng hiện tại
      const todayVN = getVietnamDate();
      const [currentYear, currentMonth] = todayVN.split('-').map(Number);

      year = year !== undefined && year !== '' ? Number(year) : currentYear;
      month = month !== undefined && month !== '' ? Number(month) : currentMonth;

      if (!Number.isInteger(year) || year < currentYear - 3 || year > currentYear) {
        return res.status(400).json({
          message: year < currentYear - 3
            ? 'Chỉ có thể xem dữ liệu tối đa 3 năm trở về trước'
            : 'Năm không hợp lệ'
        });
      }

      if (!Number.isInteger(month) || month < 1 || month > 12) {
        return res.status(400).json({ message: 'Tháng không hợp lệ' });
      }

      const padMonth = String(month).padStart(2, '0');
      const lastDay = new Date(year, month, 0).getDate();
      const startDateStr = `${year}-${padMonth}-01`;
      const endDateStr = `${year}-${padMonth}-${String(lastDay).padStart(2, '0')}`;

      const whereClause = {
        date: {
          [Op.between]: [startDateStr, endDateStr]
        }
      };

      if (employeeId) {
        whereClause.employeeId = employeeId;
      }

      // Lọc theo danh sách ngày hợp lệ trong tháng (1..lastDay)
      let allowedDatesSet = null;
      if (days) {
        const daysArray = [...new Set(
          String(days)
            .split(',')
            .map((d) => Number(d.trim()))
            .filter((d) => Number.isInteger(d) && d >= 1 && d <= lastDay)
        )];

        if (daysArray.length > 0) {
          const specificDates = daysArray.map((d) => `${year}-${padMonth}-${String(d).padStart(2, '0')}`);
          whereClause.date = { [Op.in]: specificDates };
          allowedDatesSet = new Set(specificDates);
        }
      }

      const employeeInclude = {
        model: Employee,
        as: 'employee',
        attributes: ['id', 'fullName', 'code', 'department'],
        ...(deptFilterForManager ? { where: { department: deptFilterForManager }, required: true } : {})
      };

      const leaveWhere = {
        status: 'Approved',
        [Op.and]: [
          { startDate: { [Op.lte]: endDateStr } },
          { endDate: { [Op.gte]: startDateStr } }
        ]
      };
      if (employeeId) {
        leaveWhere.employeeId = employeeId;
      }

      // Chạy song song Attendance, Leave & AttendanceExplanation để đồng bộ trạng thái giải trình chính xác
      const [records, leaves, explanations] = await Promise.all([
        Attendance.findAll({
          where: whereClause,
          include: [employeeInclude],
          order: [['date', 'DESC']],
          ...(!employeeId ? { limit: UNPAGINATED_EMPLOYEE_HISTORY_LIMIT } : {})
        }),
        Leave.findAll({
          where: leaveWhere,
          include: [employeeInclude],
          ...(!employeeId ? { limit: UNPAGINATED_EMPLOYEE_HISTORY_LIMIT } : {})
        }),
        AttendanceExplanation.findAll({
          where: whereClause,
          include: [employeeInclude],
          order: [['updatedAt', 'DESC']],
          ...(!employeeId ? { limit: UNPAGINATED_EMPLOYEE_HISTORY_LIMIT } : {})
        })
      ]);

      // Map giải trình mới nhất theo từng (employeeId_date)
      const expMap = new Map();
      for (const exp of explanations) {
        const key = `${exp.employeeId}_${exp.date}`;
        if (!expMap.has(key)) {
          expMap.set(key, exp);
        }
      }

      // Loại bỏ bản ghi ảo cũ (status Present, checkInTime null, notes 'Nghỉ phép được duyệt%')
      const physicalRecords = records.filter(
        (r) => !(r.status === 'Present' && !r.checkInTime && r.notes && r.notes.startsWith('Nghỉ phép được duyệt'))
      );

      const processedDates = new Set(physicalRecords.map((r) => `${r.employeeId}_${r.date}`));
      const reconciledPhysical = physicalRecords.map((r) => {
        const plain = r.toJSON();
        const exp = expMap.get(`${plain.employeeId}_${plain.date}`);
        if (exp) {
          plain.explanationStatus = exp.status;
          if (!plain.explanationText && exp.reason) {
            plain.explanationText = exp.reason;
          }
          // Nếu giải trình đã được phê duyệt hoàn tất (Approved) thì đảm bảo revert về Present & đủ giờ ca chuẩn cho ngày quá khứ
          if (exp.status === 'Approved') {
            plain.status = 'Present';
            if (!plain.checkInTime) {
              plain.checkInTime = exp.proposedCheckIn || new Date(`${plain.date}T08:00:00+07:00`);
            }
            if (!plain.checkOutTime && String(plain.date) < todayVN) {
              plain.checkOutTime = exp.proposedCheckOut || new Date(`${plain.date}T17:00:00+07:00`);
            }
          }
        }
        return plain;
      });

      // Nếu có ngày quên chấm công hoàn toàn (chưa có dòng Attendance) nhưng đã có giải trình Approved thì bổ sung bản ghi Present
      const approvedMissingRecords = [];
      for (const exp of explanations) {
        if (exp.status !== 'Approved') continue;
        const dateKey = `${exp.employeeId}_${exp.date}`;
        if (!processedDates.has(dateKey) && (!allowedDatesSet || allowedDatesSet.has(String(exp.date)))) {
          processedDates.add(dateKey);
          approvedMissingRecords.push({
            id: `exp-${exp.id}-${exp.date}`,
            date: exp.date,
            employeeId: exp.employeeId,
            status: 'Present',
            checkInTime: exp.proposedCheckIn || new Date(`${exp.date}T08:00:00+07:00`),
            checkOutTime: exp.proposedCheckOut || new Date(`${exp.date}T17:00:00+07:00`),
            notes: `Cập nhật từ giải trình đã duyệt (${exp.type})`,
            explanationText: exp.reason,
            explanationStatus: 'Approved',
            employee: exp.employee
          });
        }
      }

      const leaveRecords = [];

      for (const leave of leaves) {
        const leaveStartStr = getVietnamDate(leave.startDate);
        const leaveEndStr = getVietnamDate(leave.endDate);

        const effectiveStartStr = leaveStartStr < startDateStr ? startDateStr : leaveStartStr;
        const effectiveEndStr = leaveEndStr > endDateStr ? endDateStr : leaveEndStr;

        const [sY, sM, sD] = effectiveStartStr.split('-').map(Number);
        const [eY, eM, eD] = effectiveEndStr.split('-').map(Number);

        const cur = new Date(sY, sM - 1, sD, 12, 0, 0);
        const end = new Date(eY, eM - 1, eD, 12, 0, 0);

        while (cur <= end) {
          const curDateStr = getVietnamDate(cur);
          // Nếu client lọc theo ?days=... thì chỉ sinh dummy leave record cho các ngày nằm trong filter
          if (!allowedDatesSet || allowedDatesSet.has(curDateStr)) {
            const dateKey = `${leave.employeeId}_${curDateStr}`;
            if (!processedDates.has(dateKey)) {
              processedDates.add(dateKey);
              leaveRecords.push({
                id: `leave-${leave.id}-${curDateStr}`,
                date: curDateStr,
                employeeId: leave.employeeId,
                status: 'Leave',
                checkInTime: null,
                checkOutTime: null,
                notes: `Nghỉ phép: ${leave.reason || leave.leaveType || 'Có phép'}`,
                employee: leave.employee
              });
            }
          }
          cur.setDate(cur.getDate() + 1);
        }
      }

      const allRecords = [...reconciledPhysical, ...approvedMissingRecords, ...leaveRecords]
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));

      return res.status(200).json({ records: allRecords });
    } catch (error) {
      console.error('[Attendance] ❌ Employee History error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Xem danh sách chấm công theo ngày (Admin/HR xem toàn công ty, Trưởng phòng xem phòng mình)
  static async getHistory(req, res) {
    try {
      const { date } = req.query;
      const targetDate = date || getVietnamDate();
      if (!isValidDateStr(targetDate)) {
        return res.status(400).json({ message: 'Định dạng ngày không hợp lệ (yêu cầu YYYY-MM-DD)' });
      }

      const { isDeptManager, canManage } = getManagerScope(req.user);
      if (!canManage) {
        return res.status(403).json({ message: 'Không có quyền truy cập' });
      }

      if (isDeptManager && !req.user.department) {
        return res.status(403).json({ message: 'Tài khoản quản lý chưa được gán phòng ban' });
      }

      const { isPaginated, page, limit, offset } = getPagination(req, 10, 100);
      const empWhere = isDeptManager ? { department: req.user.department } : undefined;

      const queryOptions = {
        where: { date: targetDate },
        include: [{
          model: Employee,
          as: 'employee',
          attributes: ['id', 'fullName', 'code', 'department'],
          ...(empWhere ? { where: empWhere, required: true } : {})
        }],
        order: [['checkInTime', 'ASC']],
      };

      if (isPaginated) {
        queryOptions.limit = limit;
        queryOptions.offset = offset;
        queryOptions.distinct = true;
        const { count, rows } = await Attendance.findAndCountAll(queryOptions);
        return res.status(200).json({
          records: rows,
          data: rows,
          total: count,
          page,
          limit,
          totalPages: Math.ceil(count / limit)
        });
      }

      queryOptions.limit = UNPAGINATED_HISTORY_LIMIT;
      const records = await Attendance.findAll(queryOptions);
      return res.status(200).json({ records });
    } catch (error) {
      console.error('[Attendance] ❌ History error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Chrome Extension kiểm tra nhân viên đã check-out chưa trước khi cho phép tắt / logout
  static async checkAttendanceStatus(req, res) {
    try {
      const userId = req.user.id;
      const today = getVietnamDate();

      const attendance = await Attendance.findOne({
        where: { employeeId: userId, date: today },
        attributes: ['id', 'checkInTime', 'checkOutTime']
      });

      if (!attendance) {
        return res.json({ canLogout: true, reason: 'Chưa check-in hôm nay' });
      }

      if (attendance.checkInTime && !attendance.checkOutTime) {
        return res.json({ canLogout: false, reason: 'Bạn phải chấm công ra (check-out) trước khi tắt Extension!' });
      }

      return res.json({ canLogout: true, reason: 'Đã check-out' });
    } catch (error) {
      console.error('[Attendance] ❌ Check status error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Gửi email yêu cầu nhân viên giải trình về việc đi muộn hoặc vắng mặt
  // FIX: Fail-closed quyền phòng ban, chỉ load cột cần thiết của Employee, tái sử dụng EmailService, escape HTML
  static async requestExplanation(req, res) {
    try {
      const attendanceId = parsePositiveIntId(req.params.id);
      if (!attendanceId) {
        return res.status(400).json({ message: 'Mã bản ghi chấm công không hợp lệ' });
      }

      const { isDeptManager, canManage } = getManagerScope(req.user);
      if (!canManage) {
        return res.status(403).json({ message: 'Không có quyền yêu cầu giải trình' });
      }

      const attendance = await Attendance.findByPk(attendanceId, {
        include: [{
          model: Employee,
          as: 'employee',
          attributes: ['id', 'fullName', 'email', 'department']
        }]
      });

      if (!attendance) {
        return res.status(404).json({ message: 'Không tìm thấy bản ghi chấm công' });
      }

      if (isDeptManager) {
        if (!req.user.department || !attendance.employee || attendance.employee.department !== req.user.department) {
          return res.status(403).json({
            message: 'Bạn chỉ có quyền yêu cầu giải trình cho nhân viên thuộc phòng ban của mình'
          });
        }
      }

      attendance.explanationRequested = true;
      await attendance.save();

      if (attendance.employee?.email) {
        const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
        const explanationLink = `${frontendUrl}/explanation/${attendance.id}`;
        const reasonText = attendance.status === 'Late' ? 'đi muộn' : 'vắng mặt';
        const dateStr = new Date(`${attendance.date}T12:00:00+07:00`).toLocaleDateString('vi-VN');
        const safeFullName = escapeHtml(attendance.employee.fullName);

        // Fire-and-forget thông qua EmailService singleton transporter
        EmailService.sendMail(
          attendance.employee.email,
          `Yêu cầu giải trình ${reasonText} ngày ${dateStr}`,
          `
            <h3>Yêu cầu giải trình</h3>
            <p>Xin chào ${safeFullName},</p>
            <p>Hệ thống ghi nhận bạn đã ${reasonText} vào ngày ${dateStr}.</p>
            <p>Vui lòng click vào link dưới đây để gửi phản hồi giải trình cho Ban Giám đốc:</p>
            <a href="${explanationLink}" style="display: inline-block; padding: 10px 20px; background: #6366f1; color: white; text-decoration: none; border-radius: 5px;">Viết giải trình</a>
            <p>Trân trọng,<br/>Phòng Nhân sự</p>
          `
        ).catch((mailError) => {
          console.error('[Attendance] Mailer error:', mailError.message);
        });
      }

      return res.json({ message: 'Đã gửi yêu cầu giải trình qua Email thành công', attendance });
    } catch (error) {
      console.error('[Attendance] ❌ Request explanation error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Lấy chi tiết một bản ghi chấm công theo ID
  static async getById(req, res) {
    try {
      const attendanceId = parsePositiveIntId(req.params.id);
      if (!attendanceId) {
        return res.status(400).json({ message: 'Mã bản ghi chấm công không hợp lệ' });
      }

      const attendance = await Attendance.findByPk(attendanceId, {
        include: [{ model: Employee, as: 'employee', attributes: ['id', 'fullName', 'code', 'department'] }]
      });

      if (!attendance) {
        return res.status(404).json({ message: 'Không tìm thấy bản ghi chấm công' });
      }

      const { isAdminOrHR, isDeptManager } = getManagerScope(req.user);
      const isOwner = String(attendance.employeeId) === String(req.user.id);
      const isSameDeptManager =
        isDeptManager &&
        Boolean(req.user.department) &&
        attendance.employee?.department === req.user.department;

      if (!isOwner && !isAdminOrHR && !isSameDeptManager) {
        return res.status(403).json({ message: 'Bạn không có quyền xem bản ghi chấm công này' });
      }

      return res.json(attendance);
    } catch (error) {
      console.error('[Attendance] ❌ Get by ID error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Nhân viên nộp form giải trình lý do đi muộn hoặc vắng mặt
  // FIX: Transaction + UPDLOCK, kiểm tra đơn đã Approved TRƯỚC khi ghi Attendance.explanationText, reset đủ các cấp duyệt
  static async submitExplanation(req, res) {
    try {
      const attendanceId = parsePositiveIntId(req.params.id);
      if (!attendanceId) {
        return res.status(400).json({ message: 'Mã bản ghi chấm công không hợp lệ' });
      }

      const rawText = req.body?.explanationText;
      if (typeof rawText !== 'string' || !rawText.trim()) {
        return res.status(400).json({ message: 'Vui lòng nhập nội dung giải trình' });
      }
      const cleanExplanation = rawText.trim().slice(0, MAX_EXPLANATION_LENGTH);
      const userId = req.user.id;

      const { getUserRoleInfo, getInitialApprovalStatus } = require('./leaveController');
      const roleInfo = getUserRoleInfo(req.user);
      const initialStatus = getInitialApprovalStatus(roleInfo);

      const { attendance, expRecord } = await sequelize.transaction(async (t) => {
        const lockedAttendance = await Attendance.findByPk(attendanceId, {
          transaction: t,
          lock: t.LOCK.UPDATE
        });

        if (!lockedAttendance) {
          throw createHttpError(404, 'Không tìm thấy bản ghi chấm công');
        }

        if (String(lockedAttendance.employeeId) !== String(userId)) {
          throw createHttpError(403, 'Bạn không có quyền giải trình cho ngày này');
        }

        const expType = lockedAttendance.status === 'Late'
          ? 'Late'
          : (lockedAttendance.status === 'Half-day' ? 'Leave_Early' : 'Missing_Punch');

        let existingExp = await AttendanceExplanation.findOne({
          where: { employeeId: userId, date: lockedAttendance.date },
          transaction: t,
          lock: t.LOCK.UPDATE
        });

        // Kiểm tra TRƯỚC khi cập nhật Attendance để không bao giờ ghi đè bản ghi đã được duyệt
        if (existingExp && existingExp.status === 'Approved') {
          throw createHttpError(400, 'Đơn giải trình cho ngày này đã được phê duyệt hoàn tất trước đó');
        }

        lockedAttendance.explanationText = cleanExplanation;
        await lockedAttendance.save({ transaction: t });

        if (existingExp) {
          await existingExp.update({
            reason: cleanExplanation,
            status: initialStatus,
            type: expType,
            teamLeadApprovedBy: null,
            teamLeadApprovedAt: null,
            managerApprovedBy: null,
            managerApprovedAt: null,
            hrApprovedBy: null,
            hrApprovedAt: null,
            approvedBy: null,
            rejectionReason: null
          }, { transaction: t });
        } else {
          existingExp = await AttendanceExplanation.create({
            employeeId: userId,
            date: lockedAttendance.date,
            type: expType,
            reason: cleanExplanation,
            status: initialStatus
          }, { transaction: t });
        }

        return { attendance: lockedAttendance, expRecord: existingExp };
      });

      // Phát sự kiện Socket sau khi transaction đã commit thành công
      const io = req.app.get('io');
      if (io) {
        const emp = await Employee.findByPk(userId, { attributes: ['id', 'fullName'] });
        const attendancePayload = { ...attendance.toJSON(), employee: emp ? emp.toJSON() : null };
        io.to('admin_room').emit('explanation_submitted', attendancePayload);
        io.to(String(userId)).emit('explanation_submitted', attendancePayload);
        io.to('admin_room').emit('new_explanation_request', {
          title: 'Giải trình chấm công mới',
          message: `Nhân viên ${emp?.fullName || 'nhân viên'} vừa nộp giải trình cho ngày ${attendance.date}.`,
          explanation: expRecord
        });
      }

      return res.json({ message: 'Đã nộp giải trình thành công', attendance, explanation: expRecord });
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({ message: error.message });
      }
      console.error('[Attendance] ❌ Submit explanation error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Lấy danh sách nhân viên vi phạm chấm công trong tháng (đi trễ >= 3, vắng >= 5, quên checkout >= 3)
  // FIX: Tổng hợp trực tiếp bằng SQL GROUP BY + HAVING (không kéo hàng vạn dòng về RAM) + fail-closed quyền phòng ban
  static async getWarnings(req, res) {
    try {
      const { isDeptManager, canManage } = getManagerScope(req.user);
      if (!canManage) {
        return res.status(403).json({ message: 'Không có quyền truy cập' });
      }

      if (isDeptManager && !req.user.department) {
        return res.status(403).json({ message: 'Tài khoản quản lý chưa được gán phòng ban' });
      }

      const todayStr = getVietnamDate();
      const [currentYearStr, currentMonthStr] = todayStr.split('-');
      const currentYear = Number(currentYearStr);
      const currentMonth = Number(currentMonthStr);
      const lastDay = new Date(currentYear, currentMonth, 0).getDate();
      const startDate = `${currentYearStr}-${currentMonthStr}-01`;
      const endDate = `${currentYearStr}-${currentMonthStr}-${String(lastDay).padStart(2, '0')}`;

      const empWhere = isDeptManager
        ? { department: req.user.department, isDeleted: false }
        : { isDeleted: false };

      // SQL Server không cho phép đặt subquery (NOT EXISTS) bên trong hàm tổng hợp SUM(...),
      // nên đặt điều kiện loại trừ ngày đã Approved ở mệnh đề WHERE trước khi GROUP BY
      const approvedExpSubquery = `NOT EXISTS (SELECT 1 FROM [AttendanceExplanations] AS [ae] WHERE [ae].[employeeId] = [Attendance].[employeeId] AND [ae].[date] = [Attendance].[date] AND [ae].[status] = N'Approved')`;
      const lateExpr = "SUM(CASE WHEN [Attendance].[status] = 'Late' THEN 1 ELSE 0 END)";
      const absentExpr = "SUM(CASE WHEN [Attendance].[status] = 'Absent' THEN 1 ELSE 0 END)";
      const missingCheckoutExpr = `SUM(CASE WHEN [Attendance].[checkInTime] IS NOT NULL AND [Attendance].[checkOutTime] IS NULL AND [Attendance].[date] < '${todayStr}' THEN 1 ELSE 0 END)`;

      const rows = await Attendance.findAll({
        where: {
          date: { [Op.between]: [startDate, endDate] },
          [Op.and]: [literal(approvedExpSubquery)]
        },
        include: [{
          model: Employee,
          as: 'employee',
          where: empWhere,
          attributes: ['id', 'fullName', 'code', 'department'],
          required: true
        }],
        attributes: [
          'employeeId',
          [literal(lateExpr), 'lateCount'],
          [literal(absentExpr), 'absentCount'],
          [literal(missingCheckoutExpr), 'missingCheckoutCount']
        ],
        group: [
          'Attendance.employeeId',
          'employee.id',
          'employee.fullName',
          'employee.code',
          'employee.department'
        ],
        having: literal(`(${lateExpr} >= 3 OR ${absentExpr} >= 5 OR ${missingCheckoutExpr} >= 3)`),
        raw: true,
        nest: true
      });

      const warnings = rows.map((r) => ({
        employee: r.employee,
        lateCount: parseInt(r.lateCount, 10) || 0,
        absentCount: parseInt(r.absentCount, 10) || 0,
        missingCheckoutCount: parseInt(r.missingCheckoutCount, 10) || 0
      }));

      return res.status(200).json({ warnings });
    } catch (error) {
      console.error('[Attendance] ❌ Get warnings error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Admin/HR/Department Manager gửi cảnh báo vi phạm chấm công trực tiếp tới nhân viên (Socket + Telegram)
  static async sendManualWarning(req, res) {
    try {
      const { employeeId } = req.params;
      if (!employeeId || !String(employeeId).trim()) {
        return res.status(400).json({ message: 'Mã nhân viên không hợp lệ' });
      }

      const { isDeptManager, canManage } = getManagerScope(req.user);
      if (!canManage) {
        return res.status(403).json({ message: 'Không có quyền truy cập' });
      }

      const targetEmp = await Employee.findByPk(employeeId, { attributes: ['id', 'fullName', 'department'] });
      if (!targetEmp) {
        return res.status(404).json({ message: 'Không tìm thấy nhân viên' });
      }

      if (isDeptManager && (!req.user.department || targetEmp.department !== req.user.department)) {
        return res.status(403).json({ message: 'Bạn chỉ có quyền gửi cảnh báo cho nhân viên thuộc phòng ban của mình' });
      }

      const todayStrLocal = getVietnamDate();
      const [currentYearStr, currentMonthStr] = todayStrLocal.split('-');
      const currentYear = Number(currentYearStr);
      const currentMonth = Number(currentMonthStr);
      const lastDay = new Date(currentYear, currentMonth, 0).getDate();
      const startDate = `${currentYearStr}-${currentMonthStr}-01`;
      const endDate = `${currentYearStr}-${currentMonthStr}-${String(lastDay).padStart(2, '0')}`;

      // Lấy toàn bộ bản ghi chấm công và đơn giải trình trong tháng của 1 nhân viên (tối đa 31 dòng, an toàn và không phụ thuộc SQL alias)
      const [monthRecords, monthExplanations] = await Promise.all([
        Attendance.findAll({
          where: {
            employeeId,
            date: { [Op.between]: [startDate, endDate] }
          },
          order: [['date', 'DESC']],
          raw: true
        }),
        AttendanceExplanation.findAll({
          where: {
            employeeId,
            date: { [Op.between]: [startDate, endDate] },
            status: { [Op.ne]: 'Rejected' }
          },
          attributes: ['date', 'status'],
          raw: true
        })
      ]);

      const approvedDates = new Set(
        monthExplanations.filter((e) => e.status === 'Approved').map((e) => String(e.date))
      );
      const activeExpDates = new Set(monthExplanations.map((e) => String(e.date)));

      const unapprovedRecords = monthRecords.filter((r) => !approvedDates.has(String(r.date)));
      const lateCount = unapprovedRecords.filter((r) => r.status === 'Late').length;
      const absentCount = unapprovedRecords.filter((r) => r.status === 'Absent').length;
      const missingCheckoutCount = unapprovedRecords.filter(
        (r) => r.checkInTime && !r.checkOutTime && String(r.date) < todayStrLocal
      ).length;

      const warningReason = [];
      if (lateCount >= 3) warningReason.push(`Đi trễ ${lateCount} lần`);
      if (absentCount >= 5) warningReason.push(`Vắng mặt ${absentCount} lần`);
      if (missingCheckoutCount >= 3) warningReason.push(`Quên chấm công ra ${missingCheckoutCount} lần`);

      if (warningReason.length === 0) {
        return res.status(400).json({ message: 'Nhân viên này chưa đủ điều kiện để bị cảnh báo!' });
      }

      const warningMsg = `Bạn đã ${warningReason.join(' và ')} trong tháng này!`;

      const issueCandidates = unapprovedRecords.filter(
        (r) =>
          r.status === 'Late' ||
          r.status === 'Absent' ||
          (r.checkInTime && !r.checkOutTime && String(r.date) < todayStrLocal)
      );
      const targetIssue =
        issueCandidates.find((r) => !activeExpDates.has(String(r.date))) || issueCandidates[0];
      const suggestedExplanationType = targetIssue
        ? (targetIssue.status === 'Late' ? 'Late' : 'Missing_Punch')
        : (lateCount > 0 ? 'Late' : 'Missing_Punch');

      const io = req.app.get('io');
      if (io) {
        io.to(String(employeeId)).emit('hrms_attendance_warning', {
          message: warningMsg,
          lateCount,
          absentCount,
          missingCheckoutCount,
          employeeName: targetEmp.fullName || '',
          department: targetEmp.department || '',
          latestViolationDate: targetIssue?.date || todayStrLocal,
          latestCheckInTime: targetIssue?.checkInTime || null,
          latestCheckOutTime: targetIssue?.checkOutTime || null,
          suggestedExplanationType
        });
      }

      if (telegramBot && typeof telegramBot.notifyUserAction === 'function') {
        telegramBot.notifyUserAction(
          employeeId,
          `🚨 <b>CẢNH BÁO VI PHẠM CHẤM CÔNG (QUẢN TRỊ VIÊN NHẮC NHỞ)</b>\n${warningMsg}\nVui lòng chú ý thời gian làm việc để không ảnh hưởng đến đánh giá thi đua!`
        );
      }

      return res.status(200).json({ message: 'Đã gửi cảnh báo thành công!' });
    } catch (error) {
      console.error('[Attendance] ❌ Send manual warning error:', error);
      return res.status(500).json({ message: 'Lỗi server khi gửi cảnh báo' });
    }
  }
}

module.exports = AttendanceController;
