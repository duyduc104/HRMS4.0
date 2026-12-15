const { Department, Employee, DepartmentPermission, sequelize } = require('../models');
const { getPagination, formatPaginatedResponse } = require('../utils/pagination');

const MAX_NAME_LENGTH = 255;
const MAX_DESCRIPTION_LENGTH = 255;
const UNPAGINATED_SAFETY_LIMIT = 500;

const createHttpError = (statusCode, message, extra = {}) =>
  Object.assign(new Error(message), { statusCode, extra });

const parsePositiveIntId = (raw) => {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
};

const validateDescription = (description) => {
  if (description === undefined) return { value: undefined };
  if (description === null) return { value: null };
  if (typeof description !== 'string') {
    return { error: 'Mô tả phòng ban phải là chuỗi văn bản' };
  }
  const trimmed = description.trim();
  if (trimmed.length > MAX_DESCRIPTION_LENGTH) {
    return { error: `Mô tả phòng ban không được vượt quá ${MAX_DESCRIPTION_LENGTH} ký tự` };
  }
  return { value: trimmed };
};

// Controller quản lý danh mục phòng ban trong hệ thống

// Lấy danh sách các phòng ban chưa bị xóa mềm (Hỗ trợ phân trang)
exports.getAll = async (req, res) => {
  try {
    const { isPaginated, page, limit, offset } = getPagination(req, 10, 100);
    const queryOptions = {
      where: { isDeleted: false },
      order: [['createdAt', 'ASC']]
    };

    if (isPaginated) {
      queryOptions.limit = limit;
      queryOptions.offset = offset;
      const { count, rows } = await Department.findAndCountAll(queryOptions);
      return formatPaginatedResponse(res, count, rows, page, limit);
    }

    queryOptions.limit = UNPAGINATED_SAFETY_LIMIT;
    const departments = await Department.findAll(queryOptions);
    return res.json(departments);
  } catch (error) {
    console.error('[Department getAll]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// Thêm mới một phòng ban (tự động khôi phục nếu trùng tên với phòng ban đã xóa mềm)
exports.create = async (req, res) => {
  try {
    const { name, description } = req.body;
    const trimmedName = typeof name === 'string' ? name.trim() : '';
    if (!trimmedName) {
      return res.status(400).json({ message: 'Tên phòng ban là bắt buộc' });
    }
    if (trimmedName.length > MAX_NAME_LENGTH) {
      return res.status(400).json({ message: `Tên phòng ban không được vượt quá ${MAX_NAME_LENGTH} ký tự` });
    }

    const descCheck = validateDescription(description);
    if (descCheck.error) {
      return res.status(400).json({ message: descCheck.error });
    }

    const { dept, restored } = await sequelize.transaction(async (t) => {
      const existing = await Department.findOne({
        where: { name: trimmedName },
        transaction: t,
        lock: t.LOCK.UPDATE
      });

      if (existing) {
        if (!existing.isDeleted) {
          throw createHttpError(400, 'Tên phòng ban đã tồn tại');
        }
        // Khôi phục phòng ban đã xóa mềm để không bị kẹt ràng buộc UNIQUE trên cột name
        existing.isDeleted = false;
        if (descCheck.value !== undefined) {
          existing.description = descCheck.value;
        }
        await existing.save({ transaction: t });
        return { dept: existing, restored: true };
      }

      const created = await Department.create(
        {
          name: trimmedName,
          description: descCheck.value ?? null
        },
        { transaction: t }
      );
      return { dept: created, restored: false };
    });

    return res.status(201).json({
      message: restored ? 'Khôi phục và thêm phòng ban thành công' : 'Thêm phòng ban thành công',
      department: dept
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    if (error.name === 'SequelizeUniqueConstraintError') {
      return res.status(400).json({ message: 'Tên phòng ban đã tồn tại' });
    }
    console.error('[Department create]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// Cập nhật tên hoặc mô tả phòng ban theo ID (Khóa dòng trong Transaction để chống Stale Read khi đổi tên đồng thời)
exports.update = async (req, res) => {
  try {
    const deptId = parsePositiveIntId(req.params.id);
    if (!deptId) {
      return res.status(400).json({ message: 'Mã phòng ban không hợp lệ' });
    }

    const { name, description } = req.body;
    const trimmedName = typeof name === 'string' ? name.trim() : undefined;
    if (name !== undefined) {
      if (!trimmedName) {
        return res.status(400).json({ message: 'Tên phòng ban không được để trống' });
      }
      if (trimmedName.length > MAX_NAME_LENGTH) {
        return res.status(400).json({ message: `Tên phòng ban không được vượt quá ${MAX_NAME_LENGTH} ký tự` });
      }
    }

    const descCheck = validateDescription(description);
    if (descCheck.error) {
      return res.status(400).json({ message: descCheck.error });
    }

    const dept = await sequelize.transaction(async (t) => {
      // Đọc & khóa dòng Department ngay trong transaction để đảm bảo oldName luôn mới nhất
      const lockedDept = await Department.findOne({
        where: { id: deptId, isDeleted: false },
        transaction: t,
        lock: t.LOCK.UPDATE
      });

      if (!lockedDept) {
        throw createHttpError(404, 'Không tìm thấy phòng ban');
      }

      const oldName = lockedDept.name;

      if (trimmedName) lockedDept.name = trimmedName;
      if (descCheck.value !== undefined) lockedDept.description = descCheck.value;
      await lockedDept.save({ transaction: t });

      if (trimmedName && trimmedName !== oldName) {
        await Employee.update(
          { department: trimmedName },
          { where: { department: oldName }, transaction: t }
        );
        await DepartmentPermission.update(
          { department: trimmedName },
          { where: { department: oldName }, transaction: t }
        );
      }

      return lockedDept;
    });

    return res.json({ message: 'Cập nhật thành công', department: dept });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    if (error.name === 'SequelizeUniqueConstraintError') {
      return res.status(400).json({ message: 'Tên phòng ban đã tồn tại' });
    }
    console.error('[Department update]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// Xóa mềm phòng ban (bọc Transaction + khóa dòng để chống Race Condition khi kiểm tra nhân viên)
exports.delete = async (req, res) => {
  try {
    const deptId = parsePositiveIntId(req.params.id);
    if (!deptId) {
      return res.status(400).json({ message: 'Mã phòng ban không hợp lệ' });
    }

    await sequelize.transaction(async (t) => {
      const dept = await Department.findOne({
        where: { id: deptId, isDeleted: false },
        transaction: t,
        lock: t.LOCK.UPDATE
      });

      if (!dept) {
        throw createHttpError(404, 'Không tìm thấy phòng ban');
      }

      const activeEmployeeCount = await Employee.count({
        where: { department: dept.name, isDeleted: false },
        transaction: t
      });

      if (activeEmployeeCount > 0) {
        throw createHttpError(
          400,
          `Không thể xóa phòng ban "${dept.name}" vì vẫn còn ${activeEmployeeCount} nhân viên đang trực thuộc. Vui lòng điều chuyển nhân viên sang phòng ban khác trước.`,
          { employeeCount: activeEmployeeCount }
        );
      }

      await dept.update({ isDeleted: true }, { transaction: t });
    });

    return res.json({ message: 'Đã xóa mềm phòng ban' });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message, ...(error.extra || {}) });
    }
    console.error('[Department delete]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};
