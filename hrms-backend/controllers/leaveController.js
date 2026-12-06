const { Leave, AttendanceExplanation, Employee, Attendance, Role } = require('../models');
const { Op } = require('sequelize');
const { getPagination, formatPaginatedResponse } = require('../utils/pagination');
const { calculateLeaveDays } = require('../utils/leaveUtils');
const { getVietnamDate } = require('../utils/dateUtils');

const IN_PROGRESS_STATUSES = ['Pending', 'Pending_Manager', 'Pending_HR', 'Pending_Admin'];

// Helper lấy thông tin phân quyền role của người dùng đang đăng nhập
function getUserRoleInfo(user = {}) {
  const role = (user.role || '').toLowerCase().replace(/\s+/g, '_');
  const roles = (user.roles || []).map(r =>
    (typeof r === 'string' ? r : r.name || '').toLowerCase().replace(/\s+/g, '_')
  );
  const allRoles = [...new Set([role, ...roles].filter(Boolean))];
  const isAdmin = allRoles.includes('admin');
  const isHR = allRoles.includes('hr_manager');
  const isDeptManager = allRoles.includes('department_manager');
  const isTeamLead = allRoles.includes('team_lead');
  return {
    allRoles,
    isAdmin,
    isHR,
    isDeptManager,
    isTeamLead,
    department: (user.department || '').trim()
  };
}

// Xác định trạng thái khởi tạo bắt buộc theo cấp bậc người gửi:
// Quy trình chuẩn: Cấp 1 Trưởng nhóm (team_lead) -> Cấp 2 Trưởng phòng (department_manager) -> Hoàn tất (Approved).
// Ban Giám Đốc (admin) chỉ xem theo dõi (chỉ duyệt thay khi phòng ban khuyết Trưởng phòng, hoặc duyệt đơn của chính Trưởng phòng).
function getInitialApprovalStatus(roleInfo) {
  if (roleInfo.isDeptManager || roleInfo.isHR) {
    return 'Pending_Admin'; // Trưởng phòng / HR tự nộp đơn -> trình Ban Giám Đốc duyệt
  }
  if (roleInfo.isTeamLead) {
    return 'Pending_Manager'; // Trưởng nhóm tự nộp đơn -> trình thẳng Cấp 2 Trưởng phòng duyệt hoàn tất
  }
  if (roleInfo.isAdmin) {
    return 'Pending_Admin';
  }
  return 'Pending'; // Nhân viên / Kế toán -> Bắt buộc từ Cấp 1 Trưởng nhóm -> Cấp 2 Trưởng phòng
}

async function resolveEmployeeInitialApprovalStatus(employeeId) {
  const emp = await Employee.findByPk(employeeId, {
    attributes: ['id', 'department'],
    include: [{ model: Role, as: 'roles', attributes: ['name'] }]
  });
  if (!emp) return 'Pending';
  const roleInfo = getUserRoleInfo({
    role: '',
    roles: emp.roles || [],
    department: emp.department || ''
  });
  return getInitialApprovalStatus(roleInfo);
}

// Chuẩn hóa giờ check-in / check-out (hỗ trợ cả 'HH:mm' lẫn ISO 'YYYY-MM-DDTHH:mm')
function normalizePunchDateTime(value, dateStr) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(raw)) {
    const timePart = raw.length === 5 ? `${raw}:00` : raw;
    const parsed = new Date(`${dateStr}T${timePart}+07:00`);
    return isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(raw);
  return isNaN(parsed.getTime()) ? null : parsed;
}

// Danh bạ người duyệt theo từng phòng ban (phục vụ kiểm tra fallback khi phòng khuyết Trưởng nhóm / Trưởng phòng)
async function buildApproverDirectory() {
  const candidates = await Employee.findAll({
    where: { isDeleted: false, status: 'active' },
    attributes: ['id', 'username', 'fullName', 'department'],
    include: [{ model: Role, as: 'roles', attributes: ['name'] }]
  });

  const teamLeadsByDept = {};
  const deptManagersByDept = {};
  const hrManagers = [];
  const admins = [];

  for (const emp of candidates) {
    const rNames = (emp.roles || []).map(r => (r.name || '').toLowerCase().replace(/\s+/g, '_'));
    const dept = (emp.department || '').trim();
    const info = { id: emp.id, username: emp.username, fullName: emp.fullName, department: dept };

    if (rNames.includes('team_lead') && dept) {
      if (!teamLeadsByDept[dept]) teamLeadsByDept[dept] = [];
      teamLeadsByDept[dept].push(info);
    }
    if (rNames.includes('department_manager') && dept) {
      if (!deptManagersByDept[dept]) deptManagersByDept[dept] = [];
      deptManagersByDept[dept].push(info);
    }
    if (rNames.includes('hr_manager')) {
      hrManagers.push(info);
    }
    if (rNames.includes('admin')) {
      admins.push(info);
    }
  }

  return { teamLeadsByDept, deptManagersByDept, hrManagers, admins };
}

// Kiểm tra quyền phê duyệt / từ chối theo quy trình:
// 1. Cấp 1 ('Pending'): Bắt buộc Trưởng nhóm (team_lead) cùng phòng ban duyệt -> chuyển sang 'Pending_Manager'.
//    - Nếu phòng khuyết Trưởng nhóm nhưng CÓ Trưởng phòng: Trưởng phòng duyệt hoàn tất luôn ('Approved').
//    - Nếu phòng khuyết CẢ Trưởng nhóm LẪN Trưởng phòng: Mở fallback cho Ban Giám Đốc (admin) duyệt thay ('Approved').
// 2. Cấp 2 ('Pending_Manager' / 'Pending_HR'): Bắt buộc Trưởng phòng (department_manager) cùng phòng ban duyệt hoàn tất -> 'Approved'.
//    - BGĐ (admin) CHỈ XEM THEO DÕI (viewOnly: true), KHÔNG được duyệt trực tiếp khi phòng đã có Trưởng phòng!
//    - Nếu phòng khuyết Trưởng phòng: Mở fallback cho Ban Giám Đốc (admin) duyệt thay ('Approved').
// 3. 'Pending_Admin': Đơn của chính Trưởng phòng / HR nộp -> Ban Giám Đốc (admin) duyệt hoàn tất -> 'Approved'.
function evaluateStagePermission(item, roleInfo, currentUserId, directory = null, entityLabel = 'Đơn') {
  if (item.status === 'Approved') {
    return { allowed: false, httpStatus: 400, message: `${entityLabel} này đã được phê duyệt hoàn tất trước đó` };
  }
  if (item.status === 'Rejected') {
    return { allowed: false, httpStatus: 400, message: `${entityLabel} này đã bị từ chối, không thể xử lý tiếp` };
  }

  if (String(item.employeeId) === String(currentUserId)) {
    return {
      allowed: false,
      httpStatus: 403,
      message: `Theo quy chế kiểm soát nội bộ, bạn không thể tự phê duyệt hoặc từ chối ${entityLabel.toLowerCase()} của chính mình!`
    };
  }

  const empDept = (item.employee?.department || '').trim();
  const excludeSelf = (list) => (list || []).filter(u => String(u.id) !== String(item.employeeId));

  // Nếu có truyền directory thì kiểm tra thực tế phòng ban có Trưởng nhóm / Trưởng phòng khả dụng không
  const hasTeamLead = directory ? excludeSelf(directory.teamLeadsByDept?.[empDept]).length > 0 : true;
  const hasDeptManager = directory ? excludeSelf(directory.deptManagersByDept?.[empDept]).length > 0 : true;

  // === CẤP 1: PENDING (CHỜ TRƯỞNG NHÓM) ===
  if (item.status === 'Pending') {
    if (hasTeamLead) {
      if (roleInfo.isTeamLead && roleInfo.department && empDept === roleInfo.department) {
        return { allowed: true, stage: 'TIER_1_TEAM_LEAD', nextStatus: 'Pending_Manager', isFallback: false };
      }
      if (roleInfo.isAdmin || roleInfo.isHR) {
        return {
          allowed: false,
          viewOnly: true,
          httpStatus: 400,
          message: `Ban Giám Đốc / HR chỉ xem theo dõi: ${entityLabel} đang ở Cấp 1 (Chờ Trưởng nhóm phòng ${empDept || 'chuyên môn'} duyệt). Không được duyệt trực tiếp!`
        };
      }
      if (roleInfo.isDeptManager && roleInfo.department && empDept === roleInfo.department) {
        return {
          allowed: false,
          httpStatus: 400,
          message: `Quy trình duyệt các cấp là bắt buộc: Trưởng nhóm (Cấp 1) phải duyệt trước khi chuyển lên Trưởng phòng (Cấp 2)!`
        };
      }
      return {
        allowed: false,
        httpStatus: 403,
        message: `Bạn chỉ có quyền duyệt đơn Cấp 1 của nhân viên thuộc nhóm/phòng ban mình phụ trách`
      };
    }

    // Fallback 1B: Phòng không có Trưởng nhóm nhưng CÓ Trưởng phòng -> Trưởng phòng duyệt hoàn tất
    if (hasDeptManager) {
      if (roleInfo.isDeptManager && roleInfo.department && empDept === roleInfo.department) {
        return { allowed: true, stage: 'TIER_2_DEPT_MANAGER_FINAL', nextStatus: 'Approved', isFallback: true };
      }
      if (roleInfo.isAdmin || roleInfo.isHR) {
        return {
          allowed: false,
          viewOnly: true,
          httpStatus: 400,
          message: `Ban Giám Đốc / HR chỉ xem theo dõi: Phòng "${empDept}" chưa có Trưởng nhóm nhưng đã có Trưởng phòng phụ trách duyệt!`
        };
      }
      return {
        allowed: false,
        httpStatus: 403,
        message: `Đơn này đang chờ Trưởng phòng ${empDept} phê duyệt`
      };
    }

    // Fallback 1C: Phòng khuyết CẢ Trưởng nhóm LẪN Trưởng phòng -> Cho phép BGĐ (Admin) duyệt thay
    if (roleInfo.isAdmin) {
      return { allowed: true, stage: 'FALLBACK_BGD_FINAL', nextStatus: 'Approved', isFallback: true };
    }
    return {
      allowed: false,
      httpStatus: 403,
      message: `Phòng "${empDept || 'Chưa phân phòng'}" hiện khuyết Trưởng nhóm và Trưởng phòng, đơn đang chờ Ban Giám Đốc duyệt thay`
    };
  }

  // === CẤP 2: PENDING_MANAGER / PENDING_HR (CHỜ TRƯỞNG PHÒNG DUYỆT HOÀN TẤT) ===
  if (item.status === 'Pending_Manager' || item.status === 'Pending_HR') {
    if (hasDeptManager) {
      if (roleInfo.isDeptManager && roleInfo.department && empDept === roleInfo.department) {
        return { allowed: true, stage: 'TIER_2_DEPT_MANAGER_FINAL', nextStatus: 'Approved', isFallback: false };
      }
      if (roleInfo.isAdmin || roleInfo.isHR) {
        return {
          allowed: false,
          viewOnly: true,
          httpStatus: 400,
          message: `Ban Giám Đốc / HR chỉ xem theo dõi: ${entityLabel} đã qua Trưởng nhóm (Cấp 1) và đang chờ Trưởng phòng "${empDept}" phê duyệt hoàn tất (Cấp 2)!`
        };
      }
      if (roleInfo.isTeamLead) {
        return {
          allowed: false,
          httpStatus: 400,
          message: `${entityLabel} này đã qua bước Trưởng nhóm (Cấp 1), đang chờ Trưởng phòng (Cấp 2) phê duyệt hoàn tất`
        };
      }
      return {
        allowed: false,
        httpStatus: 403,
        message: `Bạn chỉ có quyền duyệt đơn Cấp 2 của nhân viên thuộc phòng ban mình quản lý`
      };
    }

    // Fallback 2B: Phòng khuyết Trưởng phòng -> Cho phép Ban Giám Đốc (Admin) duyệt thay
    if (roleInfo.isAdmin) {
      return { allowed: true, stage: 'FALLBACK_BGD_FINAL', nextStatus: 'Approved', isFallback: true };
    }
    return {
      allowed: false,
      httpStatus: 403,
      message: `Phòng "${empDept || 'Chưa phân phòng'}" hiện khuyết Trưởng phòng, đơn đang chờ Ban Giám Đốc duyệt thay`
    };
  }

  // === ĐƠN CỦA CẤP QUẢN LÝ (TRƯỞNG PHÒNG / HR TỰ NỘP): PENDING_ADMIN ===
  if (item.status === 'Pending_Admin') {
    if (roleInfo.isAdmin) {
      return { allowed: true, stage: 'FALLBACK_BGD_FINAL', nextStatus: 'Approved', isFallback: false };
    }
    return {
      allowed: false,
      httpStatus: 400,
      message: `${entityLabel} này của cấp Quản lý đang chờ Ban Giám Đốc phê duyệt`
    };
  }

  return { allowed: false, httpStatus: 400, message: 'Trạng thái đơn không hợp lệ trong quy trình phê duyệt' };
}

function attachNextApproverMeta(plainItem, empDepartment, directory, roleInfo = null, currentUserId = null, entityLabel = 'Đơn') {
  const dept = (empDepartment || plainItem.employee?.department || '').trim();
  const excludeSelf = (list) => (list || []).filter(u => String(u.id) !== String(plainItem.employeeId));
  const formatPeople = (list) => list.map(u => `${u.fullName} (${u.username})`).join(', ');

  const eligibleLeads = excludeSelf(directory.teamLeadsByDept[dept] || []);
  const eligibleMgrs = excludeSelf(directory.deptManagersByDept[dept] || []);
  const eligibleAdmins = excludeSelf(directory.admins || []);

  let nextApproverNames = '';
  let missingApproverWarning = '';
  let waitingForLabel = '';

  if (plainItem.status === 'Pending') {
    if (eligibleLeads.length > 0) {
      nextApproverNames = formatPeople(eligibleLeads);
      waitingForLabel = `Chờ Trưởng nhóm (${dept}) duyệt Cấp 1`;
    } else if (eligibleMgrs.length > 0) {
      nextApproverNames = `${formatPeople(eligibleMgrs)} (Duyệt thay do phòng chưa có Trưởng nhóm)`;
      waitingForLabel = `Chờ Trưởng phòng (${dept}) duyệt`;
    } else {
      nextApproverNames = eligibleAdmins.length > 0 ? `${formatPeople(eligibleAdmins)} (BGĐ duyệt thay)` : 'Ban Giám Đốc';
      missingApproverWarning = `Phòng "${dept || 'Chưa phân phòng'}" khuyết Trưởng nhóm & Trưởng phòng → Chuyển BGĐ duyệt thay`;
      waitingForLabel = 'Khuyết quản lý phòng → Chờ BGĐ duyệt thay';
    }
  } else if (plainItem.status === 'Pending_Manager' || plainItem.status === 'Pending_HR') {
    if (eligibleMgrs.length > 0) {
      nextApproverNames = formatPeople(eligibleMgrs);
      waitingForLabel = `Chờ Trưởng phòng (${dept}) duyệt Cấp 2`;
    } else {
      nextApproverNames = eligibleAdmins.length > 0 ? `${formatPeople(eligibleAdmins)} (BGĐ duyệt thay)` : 'Ban Giám Đốc';
      missingApproverWarning = `Phòng "${dept || 'Chưa phân phòng'}" khuyết Trưởng phòng → Chuyển BGĐ duyệt thay`;
      waitingForLabel = 'Khuyết Trưởng phòng → Chờ BGĐ duyệt thay';
    }
  } else if (plainItem.status === 'Pending_Admin') {
    nextApproverNames = eligibleAdmins.length > 0 ? formatPeople(eligibleAdmins) : 'Ban Giám Đốc';
    waitingForLabel = 'Đơn cấp Quản lý → Chờ BGĐ duyệt';
  } else if (plainItem.status === 'Approved') {
    waitingForLabel = 'Đã phê duyệt hoàn tất';
  } else if (plainItem.status === 'Rejected') {
    waitingForLabel = 'Đã từ chối';
  }

  let canCurrentUserAct = false;
  let isFallbackAction = false;
  let isViewOnlyForBGD = false;

  if (roleInfo && currentUserId) {
    const perm = evaluateStagePermission(plainItem, roleInfo, currentUserId, directory, entityLabel);
    canCurrentUserAct = perm.allowed;
    isFallbackAction = Boolean(perm.isFallback);
    isViewOnlyForBGD = Boolean(perm.viewOnly);
    if (String(plainItem.employeeId) === String(currentUserId) && IN_PROGRESS_STATUSES.includes(plainItem.status)) {
      waitingForLabel = 'Đơn của bạn (Chờ cấp trên duyệt)';
    } else if (isViewOnlyForBGD) {
      waitingForLabel = `Chỉ xem (${waitingForLabel})`;
    }
  }

  return {
    ...plainItem,
    canCurrentUserAct,
    isFallbackAction,
    isViewOnlyForBGD,
    waitingForLabel,
    nextApproverNames,
    missingApproverWarning
  };
}

// Đồng bộ ngày nghỉ phép đã duyệt sang bảng Attendance (xóa bản ghi Absent rỗng nếu có)
async function syncApprovedLeaveToAttendance(leave) {
  try {
    const leaveStartStr = getVietnamDate(leave.startDate);
    const leaveEndStr = getVietnamDate(leave.endDate);
    const [sY, sM, sD] = leaveStartStr.split('-').map(Number);
    const [eY, eM, eD] = leaveEndStr.split('-').map(Number);
    const cur = new Date(sY, sM - 1, sD, 12, 0, 0);
    const end = new Date(eY, eM - 1, eD, 12, 0, 0);
    const leaveDates = [];
    while (cur <= end) {
      leaveDates.push(getVietnamDate(cur));
      cur.setDate(cur.getDate() + 1);
    }
    if (leaveDates.length > 0) {
      await Attendance.destroy({
        where: {
          employeeId: leave.employeeId,
          date: { [Op.in]: leaveDates },
          status: 'Absent',
          checkInTime: null
        }
      });
    }
  } catch (syncErr) {
    console.error('Lỗi khi đồng bộ nghỉ phép sang chấm công:', syncErr);
  }
}

// Đồng bộ giải trình đã duyệt hoàn tất sang bảng Attendance
async function syncApprovedExplanationToAttendance(explanation, finalCheckIn, finalCheckOut) {
  const attendance = await Attendance.findOne({
    where: { employeeId: explanation.employeeId, date: explanation.date }
  });

  const defaultShiftIn = new Date(`${explanation.date}T08:00:00+07:00`);
  const defaultShiftOut = new Date(`${explanation.date}T17:00:00+07:00`);

  if (attendance) {
    const updateData = { status: 'Present' };
    if (finalCheckIn) {
      updateData.checkInTime = finalCheckIn;
    } else if (!attendance.checkInTime) {
      updateData.checkInTime = defaultShiftIn;
    }
    if (finalCheckOut) {
      updateData.checkOutTime = finalCheckOut;
    } else if (!attendance.checkOutTime && (explanation.type === 'Missing_Punch' || explanation.type === 'Leave_Early')) {
      updateData.checkOutTime = defaultShiftOut;
    }
    await attendance.update(updateData);
  } else {
    await Attendance.create({
      employeeId: explanation.employeeId,
      date: explanation.date,
      status: 'Present',
      checkInTime: finalCheckIn || defaultShiftIn,
      checkOutTime: finalCheckOut || defaultShiftOut,
      notes: `Cập nhật từ giải trình đã duyệt (${explanation.type})`
    });
  }
}

exports.getUserRoleInfo = getUserRoleInfo;
exports.getInitialApprovalStatus = getInitialApprovalStatus;
exports.resolveEmployeeInitialApprovalStatus = resolveEmployeeInitialApprovalStatus;
exports.evaluateStagePermission = evaluateStagePermission;
exports.buildApproverDirectory = buildApproverDirectory;

// === LEAVE MANAGEMENT ===

const APPROVAL_INCLUDES = [
  { model: Employee, as: 'teamLeadApprover', attributes: ['id', 'fullName', 'username'] },
  { model: Employee, as: 'managerApprover', attributes: ['id', 'fullName', 'username'] },
  { model: Employee, as: 'hrApprover', attributes: ['id', 'fullName', 'username'] },
  { model: Employee, as: 'approver', attributes: ['id', 'fullName', 'username'] }
];

exports.getMyLeaves = async (req, res) => {
  try {
    const { isPaginated, page, limit, offset } = getPagination(req, 10, 100);
    const directory = await buildApproverDirectory();
    const myDept = (req.user.department || '').trim();
    const queryOptions = {
      where: { employeeId: req.user.id },
      include: APPROVAL_INCLUDES,
      order: [['createdAt', 'DESC']]
    };

    if (isPaginated) {
      queryOptions.limit = limit;
      queryOptions.offset = offset;
      const { count, rows } = await Leave.findAndCountAll(queryOptions);
      const enriched = rows.map(r => attachNextApproverMeta(r.toJSON(), myDept, directory));
      return formatPaginatedResponse(res, count, enriched, page, limit);
    }

    const leaves = await Leave.findAll(queryOptions);
    res.json(leaves.map(r => attachNextApproverMeta(r.toJSON(), myDept, directory)));
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

exports.createLeave = async (req, res) => {
  try {
    const { leaveType, startDate, endDate, reason } = req.body;

    if (!startDate || !endDate) {
      return res.status(400).json({ message: 'Vui lòng chọn ngày bắt đầu và ngày kết thúc nghỉ phép' });
    }

    const start = new Date(startDate);
    const end = new Date(endDate);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return res.status(400).json({ message: 'Định dạng ngày tháng không hợp lệ' });
    }

    if (start > end) {
      return res.status(400).json({ message: 'Ngày bắt đầu không thể lớn hơn ngày kết thúc nghỉ phép' });
    }

    const startStr = getVietnamDate(startDate);
    const endStr = getVietnamDate(endDate);

    const overlappingLeave = await Leave.findOne({
      where: {
        employeeId: req.user.id,
        status: { [Op.in]: [...IN_PROGRESS_STATUSES, 'Approved'] },
        [Op.and]: [
          { startDate: { [Op.lte]: endStr } },
          { endDate: { [Op.gte]: startStr } }
        ]
      }
    });

    if (overlappingLeave) {
      const existStart = new Date(overlappingLeave.startDate).toLocaleDateString('vi-VN');
      const existEnd = new Date(overlappingLeave.endDate).toLocaleDateString('vi-VN');
      return res.status(400).json({
        message: `Bạn đã có một đơn nghỉ phép (${existStart} đến ${existEnd}) đang chờ duyệt hoặc đã được phê duyệt trong khoảng thời gian này!`
      });
    }

    const normalizedLeaveType = leaveType || 'Annual';
    if (normalizedLeaveType === 'Annual') {
      const currentYear = parseInt(startStr.slice(0, 4), 10);
      const yearStart = `${currentYear}-01-01`;
      const yearEnd = `${currentYear}-12-31`;

      const existingAnnualLeaves = await Leave.findAll({
        where: {
          employeeId: req.user.id,
          leaveType: 'Annual',
          status: { [Op.in]: ['Approved', ...IN_PROGRESS_STATUSES] },
          startDate: { [Op.lte]: yearEnd },
          endDate: { [Op.gte]: yearStart }
        }
      });

      const totalDaysUsed = calculateLeaveDays(existingAnnualLeaves, new Date(`${yearStart}T00:00:00`), new Date(`${yearEnd}T23:59:59`));
      const requestedDays = calculateLeaveDays([{ startDate: start, endDate: end }]);
      const ANNUAL_LEAVE_QUOTA = 12;

      if (totalDaysUsed + requestedDays > ANNUAL_LEAVE_QUOTA) {
        return res.status(400).json({
          message: `Số ngày phép năm xin nghỉ vượt quá quỹ phép năm quy định (${ANNUAL_LEAVE_QUOTA} ngày/năm). Bạn đã sử dụng/chờ duyệt ${totalDaysUsed} ngày. Vui lòng chọn loại 'Unpaid' (Nghỉ không lương) nếu muốn tiếp tục.`
        });
      }
    }

    const roleInfo = getUserRoleInfo(req.user);
    const initialStatus = getInitialApprovalStatus(roleInfo);

    const leave = await Leave.create({
      employeeId: req.user.id,
      leaveType: leaveType || 'Annual',
      startDate: startStr,
      endDate: endStr,
      reason: reason || 'Nghỉ giải quyết việc cá nhân',
      status: initialStatus
    });

    const employee = await Employee.findByPk(req.user.id, { attributes: ['fullName', 'department'] });
    const displayName = employee?.fullName || req.user.username || 'Nhân viên';

    const io = req.app.get('io');
    if (io) {
      io.to('admin_room').emit('new_leave_request', {
        title: 'Đơn xin nghỉ phép mới',
        message: `Nhân viên ${displayName} (${employee?.department || 'Chưa phân phòng'}) vừa gửi đơn xin nghỉ phép.`,
        leave
      });
    }

    res.status(201).json({
      message: 'Tạo đơn nghỉ phép thành công, đang chờ cấp quản lý trực tiếp duyệt',
      leave
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

// Lấy danh sách đơn nghỉ phép theo phân quyền:
// - Team Lead (Cấp 1): Xem các đơn 'Pending' của phòng ban mình
// - Department Manager (Cấp 2): Xem các đơn của phòng ban mình ('Pending', 'Pending_Manager', 'Pending_HR') để theo dõi Cấp 1 và duyệt chốt Cấp 2
// - Admin (BGĐ) & HR: Xem theo dõi toàn bộ các đơn (bao cả đơn đang chờ lẫn đã duyệt gần đây); BGĐ chỉ xem trừ khi phòng khuyết quản lý
exports.getAllPendingLeaves = async (req, res) => {
  try {
    const roleInfo = getUserRoleInfo(req.user);
    let whereCondition = {};
    let employeeWhere = { isDeleted: false };

    if (roleInfo.isAdmin || roleInfo.isHR) {
      whereCondition = {
        status: { [Op.in]: [...IN_PROGRESS_STATUSES, 'Approved', 'Rejected'] }
      };
    } else if (roleInfo.isDeptManager) {
      if (!roleInfo.department) return res.json([]);
      employeeWhere.department = roleInfo.department;
      whereCondition = {
        status: { [Op.in]: ['Pending', 'Pending_Manager', 'Pending_HR'] },
        employeeId: { [Op.ne]: req.user.id }
      };
    } else if (roleInfo.isTeamLead) {
      if (!roleInfo.department) return res.json([]);
      employeeWhere.department = roleInfo.department;
      whereCondition = {
        status: 'Pending',
        employeeId: { [Op.ne]: req.user.id }
      };
    } else {
      return res.status(403).json({ message: 'Bạn không có quyền truy cập danh sách duyệt nghỉ phép' });
    }

    const { isPaginated, page, limit, offset } = getPagination(req, 10, 100);
    const queryOptions = {
      where: whereCondition,
      include: [
        {
          model: Employee,
          as: 'employee',
          attributes: ['id', 'fullName', 'code', 'department'],
          where: employeeWhere
        },
        ...APPROVAL_INCLUDES
      ],
      order: [['createdAt', 'DESC']]
    };

    const directory = await buildApproverDirectory();

    if (isPaginated) {
      queryOptions.limit = limit;
      queryOptions.offset = offset;
      const { count, rows } = await Leave.findAndCountAll(queryOptions);
      const decoratedRows = rows
        .map(r => attachNextApproverMeta(r.toJSON(), r.employee?.department, directory, roleInfo, req.user.id, 'Đơn nghỉ phép'))
        .sort((a, b) => Number(b.canCurrentUserAct) - Number(a.canCurrentUserAct));
      return formatPaginatedResponse(res, count, decoratedRows, page, limit);
    }

    const leaves = await Leave.findAll(queryOptions);
    const decoratedLeaves = leaves
      .map(r => attachNextApproverMeta(r.toJSON(), r.employee?.department, directory, roleInfo, req.user.id, 'Đơn nghỉ phép'))
      .sort((a, b) => Number(b.canCurrentUserAct) - Number(a.canCurrentUserAct));

    res.json(decoratedLeaves);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

// Phê duyệt đơn nghỉ phép:
// - Cấp 1 (Trưởng nhóm): 'Pending' -> 'Pending_Manager'
// - Cấp 2 (Trưởng phòng): 'Pending_Manager' -> 'Approved' (Hoàn tất & đồng bộ Attendance)
// - Fallback BGĐ: Chỉ khi phòng ban khuyết Trưởng phòng (hoặc đơn của chính Trưởng phòng) -> 'Approved'
exports.approveLeave = async (req, res) => {
  try {
    const { id } = req.params;
    const roleInfo = getUserRoleInfo(req.user);

    const leave = await Leave.findByPk(id, {
      include: [{ model: Employee, as: 'employee', attributes: ['id', 'fullName', 'department'] }]
    });

    if (!leave) return res.status(404).json({ message: 'Không tìm thấy đơn xin nghỉ' });

    const directory = await buildApproverDirectory();
    const stageCheck = evaluateStagePermission(leave, roleInfo, req.user.id, directory, 'Đơn xin nghỉ phép');
    if (!stageCheck.allowed) {
      return res.status(stageCheck.httpStatus).json({ message: stageCheck.message });
    }

    const io = req.app.get('io');
    const startStr = new Date(leave.startDate).toLocaleDateString('vi-VN');
    const endStr = new Date(leave.endDate).toLocaleDateString('vi-VN');
    let messageResult = '';

    if (stageCheck.stage === 'TIER_1_TEAM_LEAD') {
      await leave.update({
        status: 'Pending_Manager',
        teamLeadApprovedBy: req.user.id,
        teamLeadApprovedAt: new Date()
      });

      if (io) {
        io.to('admin_room').emit('leave_status_updated', {
          title: 'Đơn nghỉ phép chờ Trưởng phòng duyệt (Cấp 2)',
          message: `Trưởng nhóm đã duyệt Cấp 1 đơn của ${leave.employee?.fullName}. Đang chờ Trưởng phòng phê duyệt hoàn tất.`,
          leave
        });
        io.to(leave.employeeId.toString()).emit('leave_status_updated', {
          title: 'Đơn nghỉ đã qua Trưởng nhóm (Cấp 1)',
          message: `Đơn xin nghỉ từ ${startStr} đến ${endStr} đã được Trưởng nhóm duyệt, đang chuyển lên Trưởng phòng phê duyệt hoàn tất.`,
          leave
        });
      }

      messageResult = 'Trưởng nhóm đã duyệt thành công (Cấp 1), chuyển tiếp lên Trưởng phòng (Cấp 2)';

    } else if (stageCheck.stage === 'TIER_2_DEPT_MANAGER_FINAL') {
      await leave.update({
        status: 'Approved',
        managerApprovedBy: req.user.id,
        managerApprovedAt: new Date(),
        approvedBy: req.user.id
      });

      await syncApprovedLeaveToAttendance(leave);

      if (io) {
        io.to('admin_room').emit('leave_status_updated', {
          title: 'Đơn nghỉ phép đã được Trưởng phòng duyệt hoàn tất',
          message: `Trưởng phòng đã phê duyệt hoàn tất đơn nghỉ phép của ${leave.employee?.fullName} (BGĐ xem theo dõi).`,
          leave
        });
        io.to(leave.employeeId.toString()).emit('leave_status_updated', {
          title: 'Đơn xin nghỉ đã được Trưởng phòng phê duyệt hoàn tất',
          message: `Đơn xin nghỉ từ ${startStr} đến ${endStr} của bạn đã được Trưởng phòng phê duyệt hoàn tất.`,
          leave
        });
      }

      messageResult = 'Trưởng phòng đã phê duyệt hoàn tất đơn nghỉ phép (Cấp 2)';

    } else if (stageCheck.stage === 'FALLBACK_BGD_FINAL') {
      await leave.update({
        status: 'Approved',
        approvedBy: req.user.id
      });

      await syncApprovedLeaveToAttendance(leave);

      if (io) {
        io.to(leave.employeeId.toString()).emit('leave_status_updated', {
          title: 'Đơn xin nghỉ đã được Ban Giám Đốc phê duyệt',
          message: `Đơn xin nghỉ từ ${startStr} đến ${endStr} của bạn đã được Ban Giám Đốc phê duyệt hoàn tất.`,
          leave
        });
      }

      messageResult = stageCheck.isFallback
        ? 'Ban Giám Đốc đã phê duyệt thay thành công (do phòng ban khuyết Trưởng phòng)'
        : 'Ban Giám Đốc đã phê duyệt hoàn tất đơn nghỉ phép';
    }

    res.json({ message: messageResult, leave });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

exports.rejectLeave = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason: rejectionReason } = req.body || {};
    const roleInfo = getUserRoleInfo(req.user);

    const leave = await Leave.findByPk(id, {
      include: [{ model: Employee, as: 'employee', attributes: ['id', 'fullName', 'department'] }]
    });

    if (!leave) return res.status(404).json({ message: 'Không tìm thấy đơn xin nghỉ' });

    const directory = await buildApproverDirectory();
    const stageCheck = evaluateStagePermission(leave, roleInfo, req.user.id, directory, 'Đơn xin nghỉ phép');
    if (!stageCheck.allowed) {
      return res.status(stageCheck.httpStatus).json({ message: stageCheck.message });
    }

    await leave.update({
      status: 'Rejected',
      approvedBy: req.user.id,
      rejectionReason: rejectionReason || 'Cấp quản lý từ chối đơn'
    });

    const io = req.app.get('io');
    if (io) {
      const startStr = new Date(leave.startDate).toLocaleDateString('vi-VN');
      const endStr = new Date(leave.endDate).toLocaleDateString('vi-VN');
      io.to(leave.employeeId.toString()).emit('leave_status_updated', {
        title: 'Đơn xin nghỉ bị từ chối',
        message: `Đơn xin nghỉ từ ${startStr} đến ${endStr} của bạn đã bị từ chối. ${rejectionReason ? `Lý do: ${rejectionReason}` : ''}`,
        leave
      });
    }

    res.json({ message: 'Đã từ chối đơn nghỉ phép', leave });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

exports.cancelLeave = async (req, res) => {
  try {
    const { id } = req.params;
    const leave = await Leave.findByPk(id);

    if (!leave) {
      return res.status(404).json({ message: 'Không tìm thấy đơn xin nghỉ phép' });
    }

    if (leave.employeeId !== req.user.id) {
      return res.status(403).json({ message: 'Bạn chỉ có thể hủy đơn xin nghỉ phép của chính mình' });
    }

    if (!IN_PROGRESS_STATUSES.includes(leave.status)) {
      return res.status(400).json({
        message: 'Chỉ có thể hủy đơn đang chờ phê duyệt. Đơn đã được duyệt hoàn tất hoặc đã bị từ chối không thể tự hủy.'
      });
    }

    await leave.destroy();
    res.json({ message: 'Đã hủy đơn xin nghỉ phép thành công' });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

// === ATTENDANCE EXPLANATION ===

exports.getMyExplanations = async (req, res) => {
  try {
    const { isPaginated, page, limit, offset } = getPagination(req, 10, 100);
    const directory = await buildApproverDirectory();
    const myDept = (req.user.department || '').trim();
    const queryOptions = {
      where: { employeeId: req.user.id },
      include: APPROVAL_INCLUDES,
      order: [['createdAt', 'DESC']]
    };

    if (isPaginated) {
      queryOptions.limit = limit;
      queryOptions.offset = offset;
      const { count, rows } = await AttendanceExplanation.findAndCountAll(queryOptions);
      const enriched = rows.map(r => attachNextApproverMeta(r.toJSON(), myDept, directory));
      return formatPaginatedResponse(res, count, enriched, page, limit);
    }

    const explanations = await AttendanceExplanation.findAll(queryOptions);
    res.json(explanations.map(r => attachNextApproverMeta(r.toJSON(), myDept, directory)));
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

exports.createExplanation = async (req, res) => {
  try {
    const { date, type, reason } = req.body;
    if (!date || !type || !reason || !String(reason).trim()) {
      return res.status(400).json({ message: 'Vui lòng cung cấp đầy đủ ngày, loại giải trình và lý do' });
    }
    const roleInfo = getUserRoleInfo(req.user);

    if (date) {
      const monthStr = date.substring(0, 7);
      const explanationCount = await AttendanceExplanation.count({
        where: {
          employeeId: req.user.id,
          date: {
            [Op.startsWith]: monthStr
          }
        }
      });

      if (explanationCount >= 3) {
        return res.status(400).json({ message: 'Bạn đã vượt quá giới hạn 3 lần kiến nghị giải trình trong tháng này.' });
      }
    }

    const initialStatus = getInitialApprovalStatus(roleInfo);

    const explanation = await AttendanceExplanation.create({
      employeeId: req.user.id,
      date,
      type,
      reason,
      status: initialStatus
    });

    const employee = await Employee.findByPk(req.user.id, { attributes: ['fullName', 'department'] });
    const displayName = employee?.fullName || req.user.username || 'Nhân viên';

    const io = req.app.get('io');
    if (io) {
      io.to('admin_room').emit('new_explanation_request', {
        title: 'Giải trình chấm công mới',
        message: `Nhân viên ${displayName} (${employee?.department || 'Chưa phân phòng'}) vừa gửi đơn giải trình chấm công ngày ${date}.`,
        explanation
      });
    }

    res.status(201).json({
      message: 'Gửi giải trình thành công, đang chờ cấp quản lý trực tiếp duyệt',
      explanation
    });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

exports.getAllPendingExplanations = async (req, res) => {
  try {
    const roleInfo = getUserRoleInfo(req.user);
    let whereCondition = {};
    let employeeWhere = { isDeleted: false };

    if (roleInfo.isAdmin || roleInfo.isHR) {
      whereCondition = {
        status: { [Op.in]: [...IN_PROGRESS_STATUSES, 'Approved', 'Rejected'] }
      };
    } else if (roleInfo.isDeptManager) {
      if (!roleInfo.department) return res.json([]);
      employeeWhere.department = roleInfo.department;
      whereCondition = {
        status: { [Op.in]: ['Pending', 'Pending_Manager', 'Pending_HR'] },
        employeeId: { [Op.ne]: req.user.id }
      };
    } else if (roleInfo.isTeamLead) {
      if (!roleInfo.department) return res.json([]);
      employeeWhere.department = roleInfo.department;
      whereCondition = {
        status: 'Pending',
        employeeId: { [Op.ne]: req.user.id }
      };
    } else {
      return res.status(403).json({ message: 'Bạn không có quyền truy cập danh sách duyệt giải trình' });
    }

    const { isPaginated, page, limit, offset } = getPagination(req, 10, 100);
    const queryOptions = {
      where: whereCondition,
      include: [
        {
          model: Employee,
          as: 'employee',
          attributes: ['id', 'fullName', 'code', 'department'],
          where: employeeWhere
        },
        ...APPROVAL_INCLUDES
      ],
      order: [['createdAt', 'DESC']]
    };

    const directory = await buildApproverDirectory();

    if (isPaginated) {
      queryOptions.limit = limit;
      queryOptions.offset = offset;
      const { count, rows } = await AttendanceExplanation.findAndCountAll(queryOptions);
      const decoratedRows = rows
        .map(r => attachNextApproverMeta(r.toJSON(), r.employee?.department, directory, roleInfo, req.user.id, 'Đơn giải trình chấm công'))
        .sort((a, b) => Number(b.canCurrentUserAct) - Number(a.canCurrentUserAct));
      return formatPaginatedResponse(res, count, decoratedRows, page, limit);
    }

    const explanations = await AttendanceExplanation.findAll(queryOptions);
    const decoratedExplanations = explanations
      .map(r => attachNextApproverMeta(r.toJSON(), r.employee?.department, directory, roleInfo, req.user.id, 'Đơn giải trình chấm công'))
      .sort((a, b) => Number(b.canCurrentUserAct) - Number(a.canCurrentUserAct));

    res.json(decoratedExplanations);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

// Phê duyệt giải trình chấm công:
// - Cấp 1 (Trưởng nhóm): 'Pending' -> 'Pending_Manager'
// - Cấp 2 (Trưởng phòng): 'Pending_Manager' -> 'Approved' (Hoàn tất & cập nhật bảng Attendance)
// - Fallback BGĐ: Chỉ khi phòng khuyết Trưởng phòng (hoặc đơn của chính Trưởng phòng) -> 'Approved'
exports.approveExplanation = async (req, res) => {
  try {
    const { id } = req.params;
    const { checkInTime, checkOutTime } = req.body || {};
    const roleInfo = getUserRoleInfo(req.user);

    const explanation = await AttendanceExplanation.findByPk(id, {
      include: [{ model: Employee, as: 'employee', attributes: ['id', 'fullName', 'department'] }]
    });

    if (!explanation) return res.status(404).json({ message: 'Không tìm thấy giải trình' });

    const directory = await buildApproverDirectory();
    const stageCheck = evaluateStagePermission(explanation, roleInfo, req.user.id, directory, 'Đơn giải trình chấm công');
    if (!stageCheck.allowed) {
      return res.status(stageCheck.httpStatus).json({ message: stageCheck.message });
    }

    const normalizedIn = normalizePunchDateTime(checkInTime, explanation.date);
    const normalizedOut = normalizePunchDateTime(checkOutTime, explanation.date);

    const io = req.app.get('io');
    let messageResult = '';

    if (stageCheck.stage === 'TIER_1_TEAM_LEAD') {
      const updatePayload = {
        status: 'Pending_Manager',
        teamLeadApprovedBy: req.user.id,
        teamLeadApprovedAt: new Date()
      };
      if (normalizedIn) updatePayload.proposedCheckIn = normalizedIn;
      if (normalizedOut) updatePayload.proposedCheckOut = normalizedOut;

      await explanation.update(updatePayload);

      if (io) {
        io.to('admin_room').emit('explanation_status_updated', {
          title: 'Giải trình chờ Trưởng phòng duyệt (Cấp 2)',
          message: `Trưởng nhóm đã duyệt Cấp 1 giải trình ngày ${explanation.date} của ${explanation.employee?.fullName}. Đang chờ Trưởng phòng duyệt hoàn tất.`,
          explanation
        });
        io.to(explanation.employeeId.toString()).emit('explanation_status_updated', {
          title: 'Giải trình đã qua Trưởng nhóm (Cấp 1)',
          message: `Đơn giải trình ngày ${explanation.date} đã được Trưởng nhóm duyệt, đang chuyển tiếp lên Trưởng phòng phê duyệt hoàn tất.`,
          explanation
        });
      }

      messageResult = 'Trưởng nhóm đã duyệt thành công (Cấp 1), chuyển tiếp lên Trưởng phòng (Cấp 2)';

    } else if (stageCheck.stage === 'TIER_2_DEPT_MANAGER_FINAL') {
      const finalCheckIn = normalizedIn || explanation.proposedCheckIn || null;
      const finalCheckOut = normalizedOut || explanation.proposedCheckOut || null;

      await explanation.update({
        status: 'Approved',
        managerApprovedBy: req.user.id,
        managerApprovedAt: new Date(),
        approvedBy: req.user.id,
        proposedCheckIn: finalCheckIn,
        proposedCheckOut: finalCheckOut
      });

      await syncApprovedExplanationToAttendance(explanation, finalCheckIn, finalCheckOut);

      if (io) {
        io.to('admin_room').emit('explanation_status_updated', {
          title: 'Giải trình đã được Trưởng phòng duyệt hoàn tất',
          message: `Trưởng phòng đã phê duyệt hoàn tất giải trình ngày ${explanation.date} của ${explanation.employee?.fullName} (BGĐ xem theo dõi).`,
          explanation
        });
        io.to(explanation.employeeId.toString()).emit('explanation_status_updated', {
          title: 'Đơn giải trình đã được Trưởng phòng phê duyệt hoàn tất',
          message: `Đơn giải trình ngày ${explanation.date} của bạn đã được Trưởng phòng phê duyệt hoàn tất và cập nhật vào bảng chấm công.`,
          explanation
        });
      }

      messageResult = 'Trưởng phòng đã phê duyệt hoàn tất đơn giải trình (Cấp 2) và đồng bộ chấm công';

    } else if (stageCheck.stage === 'FALLBACK_BGD_FINAL') {
      const finalCheckIn = normalizedIn || explanation.proposedCheckIn || null;
      const finalCheckOut = normalizedOut || explanation.proposedCheckOut || null;

      await explanation.update({
        status: 'Approved',
        approvedBy: req.user.id,
        proposedCheckIn: finalCheckIn,
        proposedCheckOut: finalCheckOut
      });

      await syncApprovedExplanationToAttendance(explanation, finalCheckIn, finalCheckOut);

      if (io) {
        io.to(explanation.employeeId.toString()).emit('explanation_status_updated', {
          title: 'Đơn giải trình đã được Ban Giám Đốc phê duyệt hoàn tất',
          message: `Đơn giải trình ngày ${explanation.date} của bạn đã được Ban Giám Đốc phê duyệt và cập nhật vào bảng chấm công.`,
          explanation
        });
      }

      messageResult = stageCheck.isFallback
        ? 'Ban Giám Đốc đã phê duyệt thay thành công (do phòng ban khuyết Trưởng phòng) và đồng bộ chấm công'
        : 'Ban Giám Đốc đã phê duyệt hoàn tất đơn giải trình và đồng bộ chấm công';
    }

    res.json({ message: messageResult, explanation });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

exports.rejectExplanation = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason: rejectionReason } = req.body || {};
    const roleInfo = getUserRoleInfo(req.user);

    const explanation = await AttendanceExplanation.findByPk(id, {
      include: [{ model: Employee, as: 'employee', attributes: ['id', 'fullName', 'department'] }]
    });

    if (!explanation) return res.status(404).json({ message: 'Không tìm thấy giải trình' });

    const directory = await buildApproverDirectory();
    const stageCheck = evaluateStagePermission(explanation, roleInfo, req.user.id, directory, 'Đơn giải trình chấm công');
    if (!stageCheck.allowed) {
      return res.status(stageCheck.httpStatus).json({ message: stageCheck.message });
    }

    await explanation.update({
      status: 'Rejected',
      approvedBy: req.user.id,
      rejectionReason: rejectionReason || 'Cấp quản lý từ chối giải trình'
    });

    const io = req.app.get('io');
    if (io) {
      io.to(explanation.employeeId.toString()).emit('explanation_status_updated', {
        title: 'Đơn giải trình bị từ chối',
        message: `Đơn giải trình ngày ${explanation.date} của bạn đã bị từ chối. ${rejectionReason ? `Lý do: ${rejectionReason}` : ''}`,
        explanation
      });
    }

    res.json({ message: 'Đã từ chối giải trình', explanation });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};
