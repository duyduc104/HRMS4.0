const { DepartmentPermission, EmployeePermission, Employee, Role, sequelize } = require('../models');

// Danh sách Modules & Actions hỗ trợ trong hệ thống
const SYSTEM_MODULES = [
  { key: 'ATTENDANCE', label: 'Quản lý Chấm công' },
  { key: 'LEAVE', label: 'Quản lý Nghỉ phép' },
  { key: 'PAYROLL', label: 'Quản lý Bảng lương & Ứng lương' },
  { key: 'EMPLOYEES', label: 'Quản lý Nhân sự' },
  { key: 'POLICIES', label: 'Chính sách & Quy định' },
  { key: 'DOCUMENTS', label: 'Kho Tài liệu Doanh nghiệp' },
  { key: 'CHAT', label: 'Mạng nội bộ & Chat' },
  { key: 'EVENTS', label: 'Lịch & Sự kiện' },
  { key: 'SETTINGS', label: 'Cấu hình & Phân quyền' }
];

const SYSTEM_ACTIONS = [
  { key: 'VIEW', label: 'Xem' },
  { key: 'CREATE', label: 'Tạo mới' },
  { key: 'EDIT', label: 'Sửa' },
  { key: 'DELETE', label: 'Xóa' },
  { key: 'APPROVE', label: 'Duyệt' },
  { key: 'DOWNLOAD', label: 'Tải file' },
  { key: 'EXPORT', label: 'Xuất file' }
];

const VALID_MODULE_KEYS = new Set(SYSTEM_MODULES.map((m) => m.key));
const VALID_ACTION_KEYS = new Set(SYSTEM_ACTIONS.map((a) => a.key));
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DEPT_LENGTH = 255;
const MAX_PERMISSIONS_BATCH = SYSTEM_MODULES.length * SYSTEM_ACTIONS.length; // 63

const isValidUuid = (value) => typeof value === 'string' && UUID_REGEX.test(value.trim());

// Validate & khử trùng mảng permissions theo cặp (module, action)
function validateAndNormalizePermissions(permissions) {
  if (!Array.isArray(permissions)) {
    return { error: 'Danh sách permissions phải là một mảng hợp lệ' };
  }
  if (permissions.length > MAX_PERMISSIONS_BATCH * 2) {
    return { error: `Số lượng bản ghi phân quyền vượt quá giới hạn cho phép` };
  }

  const dedupMap = new Map();
  for (const p of permissions) {
    if (!p || typeof p !== 'object') {
      return { error: 'Phần tử trong danh sách permissions không hợp lệ' };
    }
    const mod = typeof p.module === 'string' ? p.module.trim().toUpperCase() : '';
    const act = typeof p.action === 'string' ? p.action.trim().toUpperCase() : '';
    if (!VALID_MODULE_KEYS.has(mod)) {
      return { error: `Module phân quyền không hợp lệ: ${mod || '(rỗng)'}` };
    }
    if (!VALID_ACTION_KEYS.has(act)) {
      return { error: `Action phân quyền không hợp lệ: ${act || '(rỗng)'}` };
    }
    if (typeof p.isAllowed !== 'boolean') {
      return { error: `Giá trị isAllowed cho [${mod}:${act}] phải là kiểu boolean (true/false)` };
    }
    dedupMap.set(`${mod}:${act}`, { module: mod, action: act, isAllowed: p.isAllowed });
  }

  return { items: Array.from(dedupMap.values()) };
}

// === 1. Lấy danh sách Metadata Modules & Actions ===
exports.getMeta = async (req, res) => {
  return res.json({
    modules: SYSTEM_MODULES,
    actions: SYSTEM_ACTIONS
  });
};

// === 2. Lấy ma trận quyền Phòng ban / Role ===
exports.getDepartmentPermissions = async (req, res) => {
  try {
    const permissions = await DepartmentPermission.findAll({
      order: [['department', 'ASC'], ['module', 'ASC'], ['action', 'ASC']]
    });
    return res.json(permissions);
  } catch (error) {
    console.error('Lỗi getDepartmentPermissions:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// === 3. Lưu / Cập nhật ma trận quyền Phòng ban (Transaction + khử N+1 bằng 1 findAll + bulkCreate + chỉ update ô đổi giá trị) ===
exports.updateDepartmentPermissions = async (req, res) => {
  try {
    const { department, permissions } = req.body;
    const cleanDept = typeof department === 'string' ? department.trim() : '';

    if (!cleanDept || cleanDept.length > MAX_DEPT_LENGTH) {
      return res.status(400).json({ message: 'Tên phòng ban / vai trò không hợp lệ' });
    }

    const validated = validateAndNormalizePermissions(permissions);
    if (validated.error) {
      return res.status(400).json({ message: validated.error });
    }

    await sequelize.transaction(async (t) => {
      const existingList = await DepartmentPermission.findAll({
        where: { department: cleanDept },
        transaction: t
      });

      const existingMap = new Map(
        existingList.map((row) => [`${row.module}:${row.action}`, row])
      );

      const toCreate = [];
      for (const item of validated.items) {
        const key = `${item.module}:${item.action}`;
        const existing = existingMap.get(key);
        if (existing) {
          if (Boolean(existing.isAllowed) !== item.isAllowed) {
            await existing.update({ isAllowed: item.isAllowed }, { transaction: t });
          }
        } else {
          toCreate.push({
            department: cleanDept,
            module: item.module,
            action: item.action,
            isAllowed: item.isAllowed
          });
        }
      }

      if (toCreate.length > 0) {
        await DepartmentPermission.bulkCreate(toCreate, { transaction: t });
      }
    });

    return res.json({ message: `Đã cập nhật ma trận phân quyền cho phòng ban / vai trò [${cleanDept}] thành công!` });
  } catch (error) {
    console.error('Lỗi updateDepartmentPermissions:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// === 4. Lấy ma trận quyền riêng của Nhân viên ===
exports.getEmployeePermissions = async (req, res) => {
  try {
    const { employeeId } = req.params;
    if (!isValidUuid(employeeId)) {
      return res.status(400).json({ message: 'Mã nhân viên không đúng định dạng UUID' });
    }

    const permissions = await EmployeePermission.findAll({
      where: { employeeId: employeeId.trim() },
      order: [['module', 'ASC'], ['action', 'ASC']]
    });
    return res.json(permissions);
  } catch (error) {
    console.error('Lỗi getEmployeePermissions:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// === 5. Lưu / Cập nhật ma trận quyền riêng cho Nhân viên (Transaction + khử N+1 + kiểm tra tồn tại nhân viên) ===
exports.updateEmployeePermissions = async (req, res) => {
  try {
    const { employeeId } = req.params;
    if (!isValidUuid(employeeId)) {
      return res.status(400).json({ message: 'Mã nhân viên không đúng định dạng UUID' });
    }
    const cleanEmpId = employeeId.trim();

    const validated = validateAndNormalizePermissions(req.body?.permissions);
    if (validated.error) {
      return res.status(400).json({ message: validated.error });
    }

    const employee = await Employee.findOne({
      where: { id: cleanEmpId, isDeleted: false },
      attributes: ['id']
    });
    if (!employee) {
      return res.status(404).json({ message: 'Không tìm thấy nhân viên' });
    }

    await sequelize.transaction(async (t) => {
      const existingList = await EmployeePermission.findAll({
        where: { employeeId: cleanEmpId },
        transaction: t
      });

      const existingMap = new Map(
        existingList.map((row) => [`${row.module}:${row.action}`, row])
      );

      const toCreate = [];
      for (const item of validated.items) {
        const key = `${item.module}:${item.action}`;
        const existing = existingMap.get(key);
        if (existing) {
          if (Boolean(existing.isAllowed) !== item.isAllowed) {
            await existing.update({ isAllowed: item.isAllowed }, { transaction: t });
          }
        } else {
          toCreate.push({
            employeeId: cleanEmpId,
            module: item.module,
            action: item.action,
            isAllowed: item.isAllowed
          });
        }
      }

      if (toCreate.length > 0) {
        await EmployeePermission.bulkCreate(toCreate, { transaction: t });
      }
    });

    return res.json({ message: 'Đã cập nhật ma trận quyền đè cho nhân viên thành công!' });
  } catch (error) {
    console.error('Lỗi updateEmployeePermissions:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// === 6. Bật / Tắt quyền Admin tối cao của Nhân viên ===
exports.toggleEmployeeAdmin = async (req, res) => {
  try {
    const { employeeId } = req.params;
    if (!isValidUuid(employeeId)) {
      return res.status(400).json({ message: 'Mã nhân viên không đúng định dạng UUID' });
    }
    const cleanEmpId = employeeId.trim();

    const { isAdmin } = req.body || {};
    if (typeof isAdmin !== 'boolean') {
      return res.status(400).json({ message: 'Giá trị isAdmin phải là kiểu boolean (true hoặc false)' });
    }

    if (!isAdmin && cleanEmpId.toLowerCase() === String(req.user.id).toLowerCase()) {
      return res.status(400).json({ message: 'Bạn không thể tự tước quyền Admin của chính mình.' });
    }

    const employee = await Employee.findOne({
      where: { id: cleanEmpId, isDeleted: false },
      attributes: ['id', 'fullName', 'status']
    });
    if (!employee) {
      return res.status(404).json({ message: 'Không tìm thấy nhân viên' });
    }
    if (isAdmin && (employee.status === 'resigned' || employee.status === 'inactive')) {
      return res.status(400).json({ message: 'Không thể cấp quyền Admin cho tài khoản đã ngừng hoạt động hoặc đã thôi việc.' });
    }

    const adminRole = await Role.findOne({ where: { name: 'admin' } });
    if (!adminRole) {
      return res.status(404).json({ message: 'Không tìm thấy role admin trong hệ thống' });
    }

    await sequelize.transaction(async (t) => {
      if (isAdmin) {
        await employee.addRole(adminRole, { transaction: t });
      } else {
        await employee.removeRole(adminRole, { transaction: t });
      }
    });

    return res.json({ message: `Đã ${isAdmin ? 'CẤP' : 'TƯỚC'} quyền Admin tối cao cho ${employee.fullName}` });
  } catch (error) {
    console.error('Lỗi toggleEmployeeAdmin:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};
