const { DocumentCategory, Document, sequelize } = require('../models');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NAME_LENGTH = 255;
const MAX_TREE_DEPTH = 50;

const createHttpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const isValidUuid = (value) => typeof value === 'string' && UUID_REGEX.test(value.trim());

const parseOrderValue = (raw, fallback) => {
  if (raw === undefined || raw === null || raw === '') {
    return { value: fallback };
  }
  const num = Number(raw);
  if (!Number.isInteger(num) || num < -100000 || num > 100000) {
    return { error: 'Thứ tự sắp xếp (order) phải là số nguyên hợp lệ' };
  }
  return { value: num };
};

const normalizeParentId = (raw) => {
  if (raw === undefined) return { provided: false, value: undefined };
  if (raw === null || raw === '') return { provided: true, value: null };
  if (!isValidUuid(raw)) {
    return { error: 'Mã danh mục cha (parentId) không đúng định dạng UUID' };
  }
  return { provided: true, value: raw.trim() };
};

// Lấy toàn bộ danh mục tài liệu, công văn trong hệ thống theo thứ tự sắp xếp
exports.getCategories = async (req, res) => {
  try {
    const categories = await DocumentCategory.findAll({
      order: [['order', 'ASC'], ['createdAt', 'ASC']]
    });
    // Trả về dạng mảng phẳng, frontend sẽ tự dựng cây (tree)
    return res.json(categories);
  } catch (error) {
    console.error('Lỗi lấy danh mục tài liệu:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// Tạo mới một danh mục tài liệu (hỗ trợ phân cấp cây thư mục cha - con qua parentId)
exports.createCategory = async (req, res) => {
  try {
    const { name, parentId, order } = req.body;
    const trimmedName = typeof name === 'string' ? name.trim() : '';
    if (!trimmedName) {
      return res.status(400).json({ message: 'Vui lòng nhập tên danh mục' });
    }
    if (trimmedName.length > MAX_NAME_LENGTH) {
      return res.status(400).json({ message: `Tên danh mục không được vượt quá ${MAX_NAME_LENGTH} ký tự` });
    }

    const parentCheck = normalizeParentId(parentId);
    if (parentCheck.error) {
      return res.status(400).json({ message: parentCheck.error });
    }

    const orderCheck = parseOrderValue(order, 0);
    if (orderCheck.error) {
      return res.status(400).json({ message: orderCheck.error });
    }

    const targetParentId = parentCheck.provided ? parentCheck.value : null;
    if (targetParentId) {
      const parentExists = await DocumentCategory.findByPk(targetParentId, { attributes: ['id'] });
      if (!parentExists) {
        return res.status(404).json({ message: 'Không tìm thấy danh mục cha được chỉ định' });
      }
    }

    const newCategory = await DocumentCategory.create({
      name: trimmedName,
      parentId: targetParentId,
      order: orderCheck.value
    });

    return res.status(201).json(newCategory);
  } catch (error) {
    console.error('Lỗi tạo danh mục tài liệu:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// Cập nhật thông tin danh mục tài liệu (chống vòng lặp cây nhiều cấp, validate UUID/name/order, bọc Transaction)
exports.updateCategory = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({ message: 'Mã danh mục không đúng định dạng UUID' });
    }
    const categoryId = id.trim();
    const { name, parentId, order } = req.body;

    let trimmedName;
    if (name !== undefined) {
      trimmedName = typeof name === 'string' ? name.trim() : '';
      if (!trimmedName) {
        return res.status(400).json({ message: 'Tên danh mục không được để trống' });
      }
      if (trimmedName.length > MAX_NAME_LENGTH) {
        return res.status(400).json({ message: `Tên danh mục không được vượt quá ${MAX_NAME_LENGTH} ký tự` });
      }
    }

    const parentCheck = normalizeParentId(parentId);
    if (parentCheck.error) {
      return res.status(400).json({ message: parentCheck.error });
    }

    const orderCheck = parseOrderValue(order, undefined);
    if (orderCheck.error) {
      return res.status(400).json({ message: orderCheck.error });
    }

    if (parentCheck.provided && parentCheck.value && parentCheck.value.toLowerCase() === categoryId.toLowerCase()) {
      return res.status(400).json({ message: 'Danh mục không thể là danh mục cha của chính nó' });
    }

    const updatedCategory = await sequelize.transaction(async (t) => {
      const category = await DocumentCategory.findByPk(categoryId, {
        transaction: t,
        lock: t.LOCK.UPDATE
      });
      if (!category) {
        throw createHttpError(404, 'Không tìm thấy danh mục');
      }

      // Kiểm tra tồn tại parentId & chống vòng lặp gián tiếp (Cycle: A -> B -> C -> A) bằng 1 query duy nhất
      if (parentCheck.provided && parentCheck.value) {
        const allNodes = await DocumentCategory.findAll({
          attributes: ['id', 'parentId'],
          transaction: t,
          raw: true
        });

        const parentById = new Map(
          allNodes.map((node) => [String(node.id).toLowerCase(), node.parentId ? String(node.parentId).toLowerCase() : null])
        );

        const targetParentKey = parentCheck.value.toLowerCase();
        if (!parentById.has(targetParentKey)) {
          throw createHttpError(404, 'Không tìm thấy danh mục cha được chỉ định');
        }

        const selfKey = categoryId.toLowerCase();
        const visited = new Set();
        let cursor = targetParentKey;
        let depth = 0;

        while (cursor) {
          if (cursor === selfKey) {
            throw createHttpError(400, 'Không thể di chuyển danh mục vào bên trong danh mục con của chính nó');
          }
          if (visited.has(cursor) || depth > MAX_TREE_DEPTH) {
            throw createHttpError(400, 'Phát hiện cấu trúc cây danh mục bị vòng lặp không hợp lệ');
          }
          visited.add(cursor);
          cursor = parentById.get(cursor) || null;
          depth++;
        }
      }

      await category.update({
        name: trimmedName !== undefined ? trimmedName : category.name,
        parentId: parentCheck.provided ? parentCheck.value : category.parentId,
        order: orderCheck.value !== undefined ? orderCheck.value : category.order
      }, { transaction: t });

      return category;
    });

    return res.json(updatedCategory);
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    console.error('Lỗi cập nhật danh mục tài liệu:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// Xóa một danh mục tài liệu (Transaction + UPDLOCK chống Race Condition)
exports.deleteCategory = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({ message: 'Mã danh mục không đúng định dạng UUID' });
    }
    const categoryId = id.trim();

    await sequelize.transaction(async (t) => {
      const category = await DocumentCategory.findByPk(categoryId, {
        transaction: t,
        lock: t.LOCK.UPDATE
      });
      if (!category) {
        throw createHttpError(404, 'Không tìm thấy danh mục');
      }

      const children = await DocumentCategory.count({
        where: { parentId: categoryId },
        transaction: t
      });
      if (children > 0) {
        throw createHttpError(400, 'Không thể xóa danh mục có chứa danh mục con');
      }

      const docCount = await Document.count({
        where: { categoryId },
        transaction: t
      });
      if (docCount > 0) {
        throw createHttpError(
          400,
          `Không thể xóa danh mục vì vẫn còn ${docCount} tài liệu thuộc danh mục này. Vui lòng chuyển tài liệu sang danh mục khác trước.`
        );
      }

      await category.destroy({ transaction: t });
    });

    return res.json({ message: 'Đã xóa danh mục' });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    if (error.name === 'SequelizeForeignKeyConstraintError') {
      return res.status(400).json({ message: 'Không thể xóa danh mục vì đang được tham chiếu bởi dữ liệu khác' });
    }
    console.error('Lỗi xóa danh mục tài liệu:', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};
