const { Leave, AttendanceExplanation, Employee, Attendance, Role, sequelize } = require('../models');
const { Op } = require('sequelize');
const redisClient = require('../config/redisClient');
const { getPagination, formatPaginatedResponse } = require('../utils/pagination');
const { calculateLeaveDays } = require('../utils/leaveUtils');
const { getVietnamDate } = require('../utils/dateUtils');

const IN_PROGRESS_STATUSES = ['Pending', 'Pending_Manager', 'Pending_HR', 'Pending_Admin'];
const APPROVER_ROLE_NAMES = ['team_lead', 'department_manager', 'hr_manager', 'admin'];
const VALID_LEAVE_TYPES = new Set(['Annual', 'Sick', 'Personal', 'Unpaid']);
const VALID_EXPLANATION_TYPES = new Set(['Late', 'Missing_Punch', 'Leave_Early']);
const APPROVER_DIR_CACHE_KEY = 'leave:approver_directory';
const APPROVER_DIR_TTL_SEC = 60;
const UNPAGINATED_SAFETY_LIMIT = 500;
const MAX_REASON_LENGTH = 1000;
const ANNUAL_LEAVE_QUOTA = 12;
const MAX_MONTHLY_EXPLANATIONS = 3;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

let approverDirInFlight = null;

const createHttpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const parsePositiveIntId = (raw) => {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
};

const isValidDateStr = (dateStr) => {
  if (typeof dateStr !== 'string' || !DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
};

const sanitizeText = (raw, fallback, maxLen = MAX_REASON_LENGTH) => {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : fallback;
};

// Helper lấy thông tin phân quyền role của người dùng đang đăng nhập
function getUserRoleInfo(user = {}) {
  const role = (user.role || '').toLowerCase().replace(/\s+/g, '_');
  const roles = (user.roles || []).map((r) =>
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
    return 'Pending_Admin';
  }
  if (roleInfo.isTeamLead) {
    return 'Pending_Manager';
  }
  if (roleInfo.isAdmin) {
    return 'Pending_Admin';
  }
  return 'Pending';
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

// Danh bạ người duyệt theo từng phòng ban
// TỐI ƯU: Chỉ query nhân viên thuộc 4 role quản lý + Cache Redis 60s + chống cache stampede
async function buildApproverDirectory() {
  if (redisClient?.isReady) {
    try {
      const cached = await redisClient.get(APPROVER_DIR_CACHE_KEY);
      if (cached) return JSON.parse(cached);
    } catch (err) {
      console.warn('[LeaveController] Approver directory cache read error:', err.message);
    }
  }

  if (approverDirInFlight) {
    return approverDirInFlight;
  }

  approverDirInFlight = (async () => {
    const candidates = await Employee.findAll({
      where: { isDeleted: false, status: 'active' },
      attributes: ['id', 'username', 'fullName', 'department'],
      include: [{
        model: Role,
        as: 'roles',
        where: { name: { [Op.in]: APPROVER_ROLE_NAMES } },
        attributes: ['name'],
        required: true
      }]
    });

    const teamLeadsByDept = {};
    const deptManagersByDept = {};
    const hrManagers = [];
    const admins = [];

    for (const emp of candidates) {
      const rNames = (emp.roles || []).map((r) => (r.name || '').toLowerCase().replace(/\s+/g, '_'));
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

    const directory = { teamLeadsByDept, deptManagersByDept, hrManagers, admins };

    if (redisClient?.isReady) {
      try {
        await redisClient.setEx(APPROVER_DIR_CACHE_KEY, APPROVER_DIR_TTL_SEC, JSON.stringify(directory));
      } catch (err) {
        console.warn('[LeaveController] Approver directory cache write error:', err.message);
      }
    }

    return directory;
  })().finally(() => {
    approverDirInFlight = null;
  });

  return approverDirInFlight;
}

// Kiểm tra quyền phê duyệt / từ chối theo quy trình đa cấp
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
  const excludeSelf = (list) => (list || []).filter((u) => String(u.id) !== String(item.employeeId));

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
          message: 'Quy trình duyệt các cấp là bắt buộc: Trưởng nhóm (Cấp 1) phải duyệt trước khi chuyển lên Trưởng phòng (Cấp 2)!'
        };
      }
      return {
        allowed: false,
        httpStatus: 403,
        message: 'Bạn chỉ có quyền duyệt đơn Cấp 1 của nhân viên thuộc nhóm/phòng ban mình phụ trách'
      };
    }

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
        message: 'Bạn chỉ có quyền duyệt đơn Cấp 2 của nhân viên thuộc phòng ban mình quản lý'
      };
    }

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
  const excludeSelf = (list) => (list || []).filter((u) => String(u.id) !== String(plainItem.employeeId));
  const formatPeople = (list) => list.map((u) => `${u.fullName} (${u.username})`).join(', ');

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

// Đồng bộ ngày nghỉ phép đã duyệt sang bảng Attendance (hỗ trợ chạy trong Transaction)
async function syncApprovedLeaveToAttendance(leave, transaction = null) {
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
      },
      ...(transaction ? { transaction } : {})
    });
  }
}

// Đồng bộ giải trình đã duyệt hoàn tất sang bảng Attendance (hỗ trợ chạy trong Transaction)
async function syncApprovedExplanationToAttendance(explanation, finalCheckIn, finalCheckOut, transaction = null) {
  const attendance = await Attendance.findOne({
    where: { employeeId: explanation.employeeId, date: explanation.date },
    ...(transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {})
  });

  const defaultShiftIn = new Date(`${explanation.date}T08:00:00+07:00`);
  const defaultShiftOut = new Date(`${explanation.date}T17:00:00+07:00`);
  const todayVN = getVietnamDate();

  if (attendance) {
    const updateData = { status: 'Present' };
    if (explanation.reason && !attendance.explanationText) {
      updateData.explanationText = explanation.reason;
    }
    if (finalCheckIn) {
      updateData.checkInTime = finalCheckIn;
    } else if (!attendance.checkInTime) {
      updateData.checkInTime = defaultShiftIn;
    }
    if (finalCheckOut) {
      updateData.checkOutTime = finalCheckOut;
    } else if (
      !attendance.checkOutTime &&
      (explanation.type === 'Missing_Punch' || explanation.type === 'Leave_Early' || explanation.date < todayVN)
    ) {
      updateData.checkOutTime = defaultShiftOut;
    }
    await attendance.update(updateData, transaction ? { transaction } : undefined);
  } else {
    await Attendance.create(
      {
        employeeId: explanation.employeeId,
        date: explanation.date,
        status: 'Present',
        checkInTime: finalCheckIn || defaultShiftIn,
        checkOutTime: finalCheckOut || defaultShiftOut,
        notes: `Cập nhật từ giải trình đã duyệt (${explanation.type})`
      },
      transaction ? { transaction } : undefined
    );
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
      queryOptions.distinct = true;
      const { count, rows } = await Leave.findAndCountAll(queryOptions);
      const enriched = rows.map((r) => attachNextApproverMeta(r.toJSON(), myDept, directory));
      return formatPaginatedResponse(res, count, enriched, page, limit);
    }

    queryOptions.limit = UNPAGINATED_SAFETY_LIMIT;
    const leaves = await Leave.findAll(queryOptions);
    return res.json(leaves.map((r) => attachNextApproverMeta(r.toJSON(), myDept, directory)));
  } catch (error) {
    console.error('[Leave getMyLeaves]', error);
    return res.status(500).json({ message: 'Lỗi server' });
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

    const normalizedLeaveType = leaveType ? String(leaveType).trim() : 'Annual';
    if (!VALID_LEAVE_TYPES.has(normalizedLeaveType)) {
      return res.status(400).json({ message: 'Loại nghỉ phép không hợp lệ (chỉ hỗ trợ Annual, Sick, Personal, Unpaid)' });
    }

    const startStr = getVietnamDate(startDate);
    const endStr = getVietnamDate(endDate);
    const cleanReason = sanitizeText(reason, 'Nghỉ giải quyết việc cá nhân');
    const roleInfo = getUserRoleInfo(req.user);
    const initialStatus = getInitialApprovalStatus(roleInfo);

    // Bọc Transaction + khóa dòng Employee để chống double-submit trùng ngày / vượt quỹ 12 ngày phép năm
    const { leave, employee } = await sequelize.transaction(async (t) => {
      const lockedEmp = await Employee.findByPk(req.user.id, {
        attributes: ['id', 'fullName', 'department'],
        transaction: t,
        lock: t.LOCK.UPDATE
      });
      if (!lockedEmp) {
        throw createHttpError(404, 'Không tìm thấy thông tin nhân viên');
      }

      const overlappingLeave = await Leave.findOne({
        where: {
          employeeId: req.user.id,
          status: { [Op.in]: [...IN_PROGRESS_STATUSES, 'Approved'] },
          [Op.and]: [
            { startDate: { [Op.lte]: endStr } },
            { endDate: { [Op.gte]: startStr } }
          ]
        },
        transaction: t
      });

      if (overlappingLeave) {
        const existStart = new Date(overlappingLeave.startDate).toLocaleDateString('vi-VN');
        const existEnd = new Date(overlappingLeave.endDate).toLocaleDateString('vi-VN');
        throw createHttpError(
          400,
          `Bạn đã có một đơn nghỉ phép (${existStart} đến ${existEnd}) đang chờ duyệt hoặc đã được phê duyệt trong khoảng thời gian này!`
        );
      }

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
          },
          attributes: ['startDate', 'endDate'],
          transaction: t
        });

        const totalDaysUsed = calculateLeaveDays(
          existingAnnualLeaves,
          new Date(`${yearStart}T00:00:00`),
          new Date(`${yearEnd}T23:59:59`)
        );
        const requestedDays = calculateLeaveDays([{ startDate: start, endDate: end }]);

        if (totalDaysUsed + requestedDays > ANNUAL_LEAVE_QUOTA) {
          throw createHttpError(
            400,
            `Số ngày phép năm xin nghỉ vượt quá quỹ phép năm quy định (${ANNUAL_LEAVE_QUOTA} ngày/năm). Bạn đã sử dụng/chờ duyệt ${totalDaysUsed} ngày. Vui lòng chọn loại 'Unpaid' (Nghỉ không lương) nếu muốn tiếp tục.`
          );
        }
      }

      const createdLeave = await Leave.create(
        {
          employeeId: req.user.id,
          leaveType: normalizedLeaveType,
          startDate: startStr,
          endDate: endStr,
          reason: cleanReason,
          status: initialStatus
        },
        { transaction: t }
      );

      return { leave: createdLeave, employee: lockedEmp };
    });

    const displayName = employee?.fullName || req.user.username || 'Nhân viên';

    const io = req.app.get('io');
    if (io) {
      io.to('admin_room').emit('new_leave_request', {
        title: 'Đơn xin nghỉ phép mới',
        message: `Nhân viên ${displayName} (${employee?.department || 'Chưa phân phòng'}) vừa gửi đơn xin nghỉ phép.`,
        leave
      });
    }

    return res.status(201).json({
      message: 'Tạo đơn nghỉ phép thành công, đang chờ cấp quản lý trực tiếp duyệt',
      leave
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error('[Leave createLeave]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

exports.getAllPendingLeaves = async (req, res) => {
  try {
    const roleInfo = getUserRoleInfo(req.user);
    let whereCondition = {};
    const employeeWhere = { isDeleted: false };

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
          where: employeeWhere,
          required: true
        },
        ...APPROVAL_INCLUDES
      ],
      order: [['createdAt', 'DESC']]
    };

    const directory = await buildApproverDirectory();

    if (isPaginated) {
      queryOptions.limit = limit;
      queryOptions.offset = offset;
      queryOptions.distinct = true;
      const { count, rows } = await Leave.findAndCountAll(queryOptions);
      const decoratedRows = rows
        .map((r) => attachNextApproverMeta(r.toJSON(), r.employee?.department, directory, roleInfo, req.user.id, 'Đơn nghỉ phép'))
        .sort((a, b) => Number(b.canCurrentUserAct) - Number(a.canCurrentUserAct));
      return formatPaginatedResponse(res, count, decoratedRows, page, limit);
    }

    queryOptions.limit = UNPAGINATED_SAFETY_LIMIT;
    const leaves = await Leave.findAll(queryOptions);
    const decoratedLeaves = leaves
      .map((r) => attachNextApproverMeta(r.toJSON(), r.employee?.department, directory, roleInfo, req.user.id, 'Đơn nghỉ phép'))
      .sort((a, b) => Number(b.canCurrentUserAct) - Number(a.canCurrentUserAct));

    return res.json(decoratedLeaves);
  } catch (error) {
    console.error('[Leave getAllPendingLeaves]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

exports.approveLeave = async (req, res) => {
  try {
    const leaveId = parsePositiveIntId(req.params.id);
    if (!leaveId) {
      return res.status(400).json({ message: 'Mã đơn nghỉ phép không hợp lệ' });
    }

    const roleInfo = getUserRoleInfo(req.user);
    const directory = await buildApproverDirectory();

    const { leave, employee, stageCheck, messageResult } = await sequelize.transaction(async (t) => {
      const lockedLeave = await Leave.findByPk(leaveId, {
        transaction: t,
        lock: t.LOCK.UPDATE
      });
      if (!lockedLeave) {
        throw createHttpError(404, 'Không tìm thấy đơn xin nghỉ');
      }

      const emp = await Employee.findByPk(lockedLeave.employeeId, {
        attributes: ['id', 'fullName', 'department'],
        transaction: t
      });

      const leaveWithEmp = { ...lockedLeave.toJSON(), employee: emp ? emp.toJSON() : null };
      const check = evaluateStagePermission(leaveWithEmp, roleInfo, req.user.id, directory, 'Đơn xin nghỉ phép');
      if (!check.allowed) {
        throw createHttpError(check.httpStatus, check.message);
      }

      let msg = '';
      if (check.stage === 'TIER_1_TEAM_LEAD') {
        await lockedLeave.update(
          {
            status: 'Pending_Manager',
            teamLeadApprovedBy: req.user.id,
            teamLeadApprovedAt: new Date()
          },
          { transaction: t }
        );
        msg = 'Trưởng nhóm đã duyệt thành công (Cấp 1), chuyển tiếp lên Trưởng phòng (Cấp 2)';
      } else if (check.stage === 'TIER_2_DEPT_MANAGER_FINAL') {
        await lockedLeave.update(
          {
            status: 'Approved',
            managerApprovedBy: req.user.id,
            managerApprovedAt: new Date(),
            approvedBy: req.user.id
          },
          { transaction: t }
        );
        await syncApprovedLeaveToAttendance(lockedLeave, t);
        msg = 'Trưởng phòng đã phê duyệt hoàn tất đơn nghỉ phép (Cấp 2)';
      } else if (check.stage === 'FALLBACK_BGD_FINAL') {
        await lockedLeave.update(
          {
            status: 'Approved',
            approvedBy: req.user.id
          },
          { transaction: t }
        );
        await syncApprovedLeaveToAttendance(lockedLeave, t);
        msg = check.isFallback
          ? 'Ban Giám Đốc đã phê duyệt thay thành công (do phòng ban khuyết Trưởng phòng)'
          : 'Ban Giám Đốc đã phê duyệt hoàn tất đơn nghỉ phép';
      }

      return { leave: lockedLeave, employee: emp, stageCheck: check, messageResult: msg };
    });

    const io = req.app.get('io');
    if (io) {
      const startStr = new Date(leave.startDate).toLocaleDateString('vi-VN');
      const endStr = new Date(leave.endDate).toLocaleDateString('vi-VN');
      const leavePayload = { ...leave.toJSON(), employee: employee ? employee.toJSON() : null };

      if (stageCheck.stage === 'TIER_1_TEAM_LEAD') {
        io.to('admin_room').emit('leave_status_updated', {
          title: 'Đơn nghỉ phép chờ Trưởng phòng duyệt (Cấp 2)',
          message: `Trưởng nhóm đã duyệt Cấp 1 đơn của ${employee?.fullName || 'nhân viên'}. Đang chờ Trưởng phòng phê duyệt hoàn tất.`,
          leave: leavePayload
        });
        io.to(String(leave.employeeId)).emit('leave_status_updated', {
          title: 'Đơn nghỉ đã qua Trưởng nhóm (Cấp 1)',
          message: `Đơn xin nghỉ từ ${startStr} đến ${endStr} đã được Trưởng nhóm duyệt, đang chuyển lên Trưởng phòng phê duyệt hoàn tất.`,
          leave: leavePayload
        });
      } else if (stageCheck.stage === 'TIER_2_DEPT_MANAGER_FINAL') {
        io.to('admin_room').emit('leave_status_updated', {
          title: 'Đơn nghỉ phép đã được Trưởng phòng duyệt hoàn tất',
          message: `Trưởng phòng đã phê duyệt hoàn tất đơn nghỉ phép của ${employee?.fullName || 'nhân viên'} (BGĐ xem theo dõi).`,
          leave: leavePayload
        });
        io.to(String(leave.employeeId)).emit('leave_status_updated', {
          title: 'Đơn xin nghỉ đã được Trưởng phòng phê duyệt hoàn tất',
          message: `Đơn xin nghỉ từ ${startStr} đến ${endStr} của bạn đã được Trưởng phòng phê duyệt hoàn tất.`,
          leave: leavePayload
        });
      } else if (stageCheck.stage === 'FALLBACK_BGD_FINAL') {
        io.to(String(leave.employeeId)).emit('leave_status_updated', {
          title: 'Đơn xin nghỉ đã được Ban Giám Đốc phê duyệt',
          message: `Đơn xin nghỉ từ ${startStr} đến ${endStr} của bạn đã được Ban Giám Đốc phê duyệt hoàn tất.`,
          leave: leavePayload
        });
      }
    }

    return res.json({ message: messageResult, leave });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error('[Leave approveLeave]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

exports.rejectLeave = async (req, res) => {
  try {
    const leaveId = parsePositiveIntId(req.params.id);
    if (!leaveId) {
      return res.status(400).json({ message: 'Mã đơn nghỉ phép không hợp lệ' });
    }

    const cleanRejectionReason = sanitizeText(req.body?.reason, 'Cấp quản lý từ chối đơn');
    const roleInfo = getUserRoleInfo(req.user);
    const directory = await buildApproverDirectory();

    const leave = await sequelize.transaction(async (t) => {
      const lockedLeave = await Leave.findByPk(leaveId, {
        transaction: t,
        lock: t.LOCK.UPDATE
      });
      if (!lockedLeave) {
        throw createHttpError(404, 'Không tìm thấy đơn xin nghỉ');
      }

      const emp = await Employee.findByPk(lockedLeave.employeeId, {
        attributes: ['id', 'fullName', 'department'],
        transaction: t
      });

      const leaveWithEmp = { ...lockedLeave.toJSON(), employee: emp ? emp.toJSON() : null };
      const stageCheck = evaluateStagePermission(leaveWithEmp, roleInfo, req.user.id, directory, 'Đơn xin nghỉ phép');
      if (!stageCheck.allowed) {
        throw createHttpError(stageCheck.httpStatus, stageCheck.message);
      }

      await lockedLeave.update(
        {
          status: 'Rejected',
          approvedBy: req.user.id,
          rejectionReason: cleanRejectionReason
        },
        { transaction: t }
      );

      return lockedLeave;
    });

    const io = req.app.get('io');
    if (io) {
      const startStr = new Date(leave.startDate).toLocaleDateString('vi-VN');
      const endStr = new Date(leave.endDate).toLocaleDateString('vi-VN');
      io.to(String(leave.employeeId)).emit('leave_status_updated', {
        title: 'Đơn xin nghỉ bị từ chối',
        message: `Đơn xin nghỉ từ ${startStr} đến ${endStr} của bạn đã bị từ chối. Lý do: ${cleanRejectionReason}`,
        leave
      });
    }

    return res.json({ message: 'Đã từ chối đơn nghỉ phép', leave });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error('[Leave rejectLeave]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

exports.cancelLeave = async (req, res) => {
  try {
    const leaveId = parsePositiveIntId(req.params.id);
    if (!leaveId) {
      return res.status(400).json({ message: 'Mã đơn nghỉ phép không hợp lệ' });
    }

    await sequelize.transaction(async (t) => {
      const leave = await Leave.findByPk(leaveId, {
        transaction: t,
        lock: t.LOCK.UPDATE
      });

      if (!leave) {
        throw createHttpError(404, 'Không tìm thấy đơn xin nghỉ phép');
      }

      if (String(leave.employeeId) !== String(req.user.id)) {
        throw createHttpError(403, 'Bạn chỉ có thể hủy đơn xin nghỉ phép của chính mình');
      }

      if (!IN_PROGRESS_STATUSES.includes(leave.status)) {
        throw createHttpError(
          400,
          'Chỉ có thể hủy đơn đang chờ phê duyệt. Đơn đã được duyệt hoàn tất hoặc đã bị từ chối không thể tự hủy.'
        );
      }

      await leave.destroy({ transaction: t });
    });

    return res.json({ message: 'Đã hủy đơn xin nghỉ phép thành công' });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error('[Leave cancelLeave]', error);
    return res.status(500).json({ message: 'Lỗi server' });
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
      queryOptions.distinct = true;
      const { count, rows } = await AttendanceExplanation.findAndCountAll(queryOptions);
      const enriched = rows.map((r) => attachNextApproverMeta(r.toJSON(), myDept, directory));
      return formatPaginatedResponse(res, count, enriched, page, limit);
    }

    queryOptions.limit = UNPAGINATED_SAFETY_LIMIT;
    const explanations = await AttendanceExplanation.findAll(queryOptions);
    return res.json(explanations.map((r) => attachNextApproverMeta(r.toJSON(), myDept, directory)));
  } catch (error) {
    console.error('[Explanation getMyExplanations]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

exports.createExplanation = async (req, res) => {
  try {
    const { date, type, reason, proposedCheckIn, proposedCheckOut } = req.body;
    if (!date || !type || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ message: 'Vui lòng cung cấp đầy đủ ngày, loại giải trình và lý do' });
    }

    const cleanDate = String(date).trim();
    if (!isValidDateStr(cleanDate)) {
      return res.status(400).json({ message: 'Định dạng ngày giải trình không hợp lệ (yêu cầu YYYY-MM-DD)' });
    }

    const cleanType = String(type).trim();
    if (!VALID_EXPLANATION_TYPES.has(cleanType)) {
      return res.status(400).json({ message: 'Loại giải trình không hợp lệ (chỉ hỗ trợ Late, Missing_Punch, Leave_Early)' });
    }

    const cleanReason = sanitizeText(reason, '');
    const roleInfo = getUserRoleInfo(req.user);
    const initialStatus = getInitialApprovalStatus(roleInfo);

    const [y, m] = cleanDate.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    const padMonth = String(m).padStart(2, '0');
    const monthStart = `${y}-${padMonth}-01`;
    const monthEnd = `${y}-${padMonth}-${String(lastDay).padStart(2, '0')}`;

    // Bọc Transaction + khóa dòng Employee: dùng Op.between (tận dụng index DATE) & chống tạo trùng ngày / vượt 3 lần/tháng
    const { explanation, employee } = await sequelize.transaction(async (t) => {
      const lockedEmp = await Employee.findByPk(req.user.id, {
        attributes: ['id', 'fullName', 'department'],
        transaction: t,
        lock: t.LOCK.UPDATE
      });
      if (!lockedEmp) {
        throw createHttpError(404, 'Không tìm thấy thông tin nhân viên');
      }

      const duplicateSameDay = await AttendanceExplanation.findOne({
        where: {
          employeeId: req.user.id,
          date: cleanDate,
          status: { [Op.in]: [...IN_PROGRESS_STATUSES, 'Approved'] }
        },
        attributes: ['id', 'status'],
        transaction: t
      });
      if (duplicateSameDay) {
        throw createHttpError(
          400,
          `Bạn đã có một đơn giải trình cho ngày ${cleanDate} đang chờ duyệt hoặc đã được phê duyệt.`
        );
      }

      const explanationCount = await AttendanceExplanation.count({
        where: {
          employeeId: req.user.id,
          date: { [Op.between]: [monthStart, monthEnd] }
        },
        transaction: t
      });

      if (explanationCount >= MAX_MONTHLY_EXPLANATIONS) {
        throw createHttpError(
          400,
          `Bạn đã vượt quá giới hạn ${MAX_MONTHLY_EXPLANATIONS} lần kiến nghị giải trình trong tháng này.`
        );
      }

      const parseOptionalProposedTime = (val, baseDateStr) => {
        if (!val || typeof val !== 'string') return null;
        const trimmed = val.trim();
        if (!trimmed) return null;
        // Hỗ trợ cả "HH:mm" (ghép với ngày giải trình theo giờ VN +07:00) lẫn chuỗi ISO datetime
        if (/^\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
          const timePart = trimmed.length === 5 ? `${trimmed}:00` : trimmed;
          const d = new Date(`${baseDateStr}T${timePart}+07:00`);
          return Number.isNaN(d.getTime()) ? null : d;
        }
        const d = new Date(trimmed);
        return Number.isNaN(d.getTime()) ? null : d;
      };

      const parsedProposedIn = parseOptionalProposedTime(proposedCheckIn, cleanDate);
      const parsedProposedOut = parseOptionalProposedTime(proposedCheckOut, cleanDate);

      const created = await AttendanceExplanation.create(
        {
          employeeId: req.user.id,
          date: cleanDate,
          type: cleanType,
          reason: cleanReason,
          status: initialStatus,
          ...(parsedProposedIn ? { proposedCheckIn: parsedProposedIn } : {}),
          ...(parsedProposedOut ? { proposedCheckOut: parsedProposedOut } : {})
        },
        { transaction: t }
      );

      // Đồng bộ nội dung giải trình sang dòng Attendance (nếu đã có) để Lịch & Bảng chấm công hiển thị nhất quán
      await Attendance.update(
        { explanationText: cleanReason },
        {
          where: { employeeId: req.user.id, date: cleanDate },
          transaction: t
        }
      );

      return { explanation: created, employee: lockedEmp };
    });

    const displayName = employee?.fullName || req.user.username || 'Nhân viên';

    const io = req.app.get('io');
    if (io) {
      io.to('admin_room').emit('new_explanation_request', {
        title: 'Giải trình chấm công mới',
        message: `Nhân viên ${displayName} (${employee?.department || 'Chưa phân phòng'}) vừa gửi đơn giải trình chấm công ngày ${cleanDate}.`,
        explanation
      });
    }

    return res.status(201).json({
      message: 'Gửi giải trình thành công, đang chờ cấp quản lý trực tiếp duyệt',
      explanation
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error('[Explanation createExplanation]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

exports.getAllPendingExplanations = async (req, res) => {
  try {
    const roleInfo = getUserRoleInfo(req.user);
    let whereCondition = {};
    const employeeWhere = { isDeleted: false };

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
          where: employeeWhere,
          required: true
        },
        ...APPROVAL_INCLUDES
      ],
      order: [['createdAt', 'DESC']]
    };

    const directory = await buildApproverDirectory();

    if (isPaginated) {
      queryOptions.limit = limit;
      queryOptions.offset = offset;
      queryOptions.distinct = true;
      const { count, rows } = await AttendanceExplanation.findAndCountAll(queryOptions);
      const decoratedRows = rows
        .map((r) => attachNextApproverMeta(r.toJSON(), r.employee?.department, directory, roleInfo, req.user.id, 'Đơn giải trình chấm công'))
        .sort((a, b) => Number(b.canCurrentUserAct) - Number(a.canCurrentUserAct));
      return formatPaginatedResponse(res, count, decoratedRows, page, limit);
    }

    queryOptions.limit = UNPAGINATED_SAFETY_LIMIT;
    const explanations = await AttendanceExplanation.findAll(queryOptions);
    const decoratedExplanations = explanations
      .map((r) => attachNextApproverMeta(r.toJSON(), r.employee?.department, directory, roleInfo, req.user.id, 'Đơn giải trình chấm công'))
      .sort((a, b) => Number(b.canCurrentUserAct) - Number(a.canCurrentUserAct));

    return res.json(decoratedExplanations);
  } catch (error) {
    console.error('[Explanation getAllPendingExplanations]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

exports.approveExplanation = async (req, res) => {
  try {
    const expId = parsePositiveIntId(req.params.id);
    if (!expId) {
      return res.status(400).json({ message: 'Mã đơn giải trình không hợp lệ' });
    }

    const { checkInTime, checkOutTime } = req.body || {};
    const roleInfo = getUserRoleInfo(req.user);
    const directory = await buildApproverDirectory();

    const { explanation, employee, stageCheck, messageResult } = await sequelize.transaction(async (t) => {
      const lockedExp = await AttendanceExplanation.findByPk(expId, {
        transaction: t,
        lock: t.LOCK.UPDATE
      });
      if (!lockedExp) {
        throw createHttpError(404, 'Không tìm thấy giải trình');
      }

      const emp = await Employee.findByPk(lockedExp.employeeId, {
        attributes: ['id', 'fullName', 'department'],
        transaction: t
      });

      const expWithEmp = { ...lockedExp.toJSON(), employee: emp ? emp.toJSON() : null };
      const check = evaluateStagePermission(expWithEmp, roleInfo, req.user.id, directory, 'Đơn giải trình chấm công');
      if (!check.allowed) {
        throw createHttpError(check.httpStatus, check.message);
      }

      const normalizedIn = normalizePunchDateTime(checkInTime, lockedExp.date);
      const normalizedOut = normalizePunchDateTime(checkOutTime, lockedExp.date);
      let msg = '';

      if (check.stage === 'TIER_1_TEAM_LEAD') {
        const updatePayload = {
          status: 'Pending_Manager',
          teamLeadApprovedBy: req.user.id,
          teamLeadApprovedAt: new Date()
        };
        if (normalizedIn) updatePayload.proposedCheckIn = normalizedIn;
        if (normalizedOut) updatePayload.proposedCheckOut = normalizedOut;

        await lockedExp.update(updatePayload, { transaction: t });
        msg = 'Trưởng nhóm đã duyệt thành công (Cấp 1), chuyển tiếp lên Trưởng phòng (Cấp 2)';
      } else if (check.stage === 'TIER_2_DEPT_MANAGER_FINAL') {
        const finalCheckIn = normalizedIn || lockedExp.proposedCheckIn || null;
        const finalCheckOut = normalizedOut || lockedExp.proposedCheckOut || null;

        await lockedExp.update(
          {
            status: 'Approved',
            managerApprovedBy: req.user.id,
            managerApprovedAt: new Date(),
            approvedBy: req.user.id,
            proposedCheckIn: finalCheckIn,
            proposedCheckOut: finalCheckOut
          },
          { transaction: t }
        );

        await syncApprovedExplanationToAttendance(lockedExp, finalCheckIn, finalCheckOut, t);
        msg = 'Trưởng phòng đã phê duyệt hoàn tất đơn giải trình (Cấp 2) và đồng bộ chấm công';
      } else if (check.stage === 'FALLBACK_BGD_FINAL') {
        const finalCheckIn = normalizedIn || lockedExp.proposedCheckIn || null;
        const finalCheckOut = normalizedOut || lockedExp.proposedCheckOut || null;

        await lockedExp.update(
          {
            status: 'Approved',
            approvedBy: req.user.id,
            proposedCheckIn: finalCheckIn,
            proposedCheckOut: finalCheckOut
          },
          { transaction: t }
        );

        await syncApprovedExplanationToAttendance(lockedExp, finalCheckIn, finalCheckOut, t);
        msg = check.isFallback
          ? 'Ban Giám Đốc đã phê duyệt thay thành công (do phòng ban khuyết Trưởng phòng) và đồng bộ chấm công'
          : 'Ban Giám Đốc đã phê duyệt hoàn tất đơn giải trình và đồng bộ chấm công';
      }

      return { explanation: lockedExp, employee: emp, stageCheck: check, messageResult: msg };
    });

    // Nếu đơn giải trình đã được phê duyệt hoàn tất (Approved), xóa cache Redis của Analytics Dashboard để số lần đi muộn cập nhật ngay
    if (explanation.status === 'Approved' && redisClient?.isReady) {
      try {
        const keys = await redisClient.keys('analytics:*');
        if (Array.isArray(keys) && keys.length > 0) {
          await redisClient.del(keys);
        }
      } catch (cacheErr) {
        console.warn('[LeaveController] Failed to invalidate analytics cache:', cacheErr.message);
      }
    }

    const io = req.app.get('io');
    if (io) {
      const expPayload = { ...explanation.toJSON(), employee: employee ? employee.toJSON() : null };

      if (stageCheck.stage === 'TIER_1_TEAM_LEAD') {
        io.to('admin_room').emit('explanation_status_updated', {
          title: 'Giải trình chờ Trưởng phòng duyệt (Cấp 2)',
          message: `Trưởng nhóm đã duyệt Cấp 1 giải trình ngày ${explanation.date} của ${employee?.fullName || 'nhân viên'}. Đang chờ Trưởng phòng duyệt hoàn tất.`,
          explanation: expPayload
        });
        io.to(String(explanation.employeeId)).emit('explanation_status_updated', {
          title: 'Giải trình đã qua Trưởng nhóm (Cấp 1)',
          message: `Đơn giải trình ngày ${explanation.date} đã được Trưởng nhóm duyệt, đang chuyển tiếp lên Trưởng phòng phê duyệt hoàn tất.`,
          explanation: expPayload
        });
      } else if (stageCheck.stage === 'TIER_2_DEPT_MANAGER_FINAL') {
        io.to('admin_room').emit('explanation_status_updated', {
          title: 'Giải trình đã được Trưởng phòng duyệt hoàn tất',
          message: `Trưởng phòng đã phê duyệt hoàn tất giải trình ngày ${explanation.date} của ${employee?.fullName || 'nhân viên'} (BGĐ xem theo dõi).`,
          explanation: expPayload
        });
        io.to(String(explanation.employeeId)).emit('explanation_status_updated', {
          title: 'Đơn giải trình đã được Trưởng phòng phê duyệt hoàn tất',
          message: `Đơn giải trình ngày ${explanation.date} của bạn đã được Trưởng phòng phê duyệt hoàn tất và cập nhật vào bảng chấm công.`,
          explanation: expPayload
        });
      } else if (stageCheck.stage === 'FALLBACK_BGD_FINAL') {
        io.to('admin_room').emit('explanation_status_updated', {
          title: 'Giải trình đã được Ban Giám Đốc duyệt hoàn tất',
          message: `Ban Giám Đốc đã phê duyệt hoàn tất giải trình ngày ${explanation.date} của ${employee?.fullName || 'nhân viên'}.`,
          explanation: expPayload
        });
        io.to(String(explanation.employeeId)).emit('explanation_status_updated', {
          title: 'Đơn giải trình đã được Ban Giám Đốc phê duyệt hoàn tất',
          message: `Đơn giải trình ngày ${explanation.date} của bạn đã được Ban Giám Đốc phê duyệt và cập nhật vào bảng chấm công.`,
          explanation: expPayload
        });
      }
    }

    return res.json({ message: messageResult, explanation });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error('[Explanation approveExplanation]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

exports.rejectExplanation = async (req, res) => {
  try {
    const expId = parsePositiveIntId(req.params.id);
    if (!expId) {
      return res.status(400).json({ message: 'Mã đơn giải trình không hợp lệ' });
    }

    const cleanRejectionReason = sanitizeText(req.body?.reason, 'Cấp quản lý từ chối giải trình');
    const roleInfo = getUserRoleInfo(req.user);
    const directory = await buildApproverDirectory();

    const explanation = await sequelize.transaction(async (t) => {
      const lockedExp = await AttendanceExplanation.findByPk(expId, {
        transaction: t,
        lock: t.LOCK.UPDATE
      });
      if (!lockedExp) {
        throw createHttpError(404, 'Không tìm thấy giải trình');
      }

      const emp = await Employee.findByPk(lockedExp.employeeId, {
        attributes: ['id', 'fullName', 'department'],
        transaction: t
      });

      const expWithEmp = { ...lockedExp.toJSON(), employee: emp ? emp.toJSON() : null };
      const stageCheck = evaluateStagePermission(expWithEmp, roleInfo, req.user.id, directory, 'Đơn giải trình chấm công');
      if (!stageCheck.allowed) {
        throw createHttpError(stageCheck.httpStatus, stageCheck.message);
      }

      await lockedExp.update(
        {
          status: 'Rejected',
          approvedBy: req.user.id,
          rejectionReason: cleanRejectionReason
        },
        { transaction: t }
      );

      return lockedExp;
    });

    const io = req.app.get('io');
    if (io) {
      io.to(String(explanation.employeeId)).emit('explanation_status_updated', {
        title: 'Đơn giải trình bị từ chối',
        message: `Đơn giải trình ngày ${explanation.date} của bạn đã bị từ chối. Lý do: ${cleanRejectionReason}`,
        explanation
      });
    }

    return res.json({ message: 'Đã từ chối giải trình', explanation });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error('[Explanation rejectExplanation]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};
