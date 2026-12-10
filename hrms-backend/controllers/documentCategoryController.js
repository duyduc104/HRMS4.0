const { DocumentCategory, Document } = require('../models');

// Ham nay dung de lay toan bo danh muc tai lieu, cong van trong he thong theo thu tu sap xep
exports.getCategories = async (req, res) => {
  try {
    const categories = await DocumentCategory.findAll({
      order: [['order', 'ASC'], ['createdAt', 'ASC']]
    });
    // Trả về dạng mảng phẳng, frontend sẽ tự dựng cây (tree)
    res.json(categories);
  } catch (error) {
    console.error('Lỗi lấy danh mục tài liệu:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

// Ham nay dung de tao moi mot danh muc tai lieu (ho tro phan cap cay thu muc cha - con qua parentId)
exports.createCategory = async (req, res) => {
  try {
    const { name, parentId, order } = req.body;
    if (!name) return res.status(400).json({ message: 'Vui lòng nhập tên danh mục' });

    const newCategory = await DocumentCategory.create({
      name,
      parentId: parentId || null,
      order: order || 0
    });

    res.status(201).json(newCategory);
  } catch (error) {
    console.error('Lỗi tạo danh mục tài liệu:', error);
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

// Ham nay dung de cap nhat thong tin danh muc tai lieu (ten, danh muc cha, thu tu)
exports.updateCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, parentId, order } = req.body;
    
    const category = await DocumentCategory.findByPk(id);
    if (!category) return res.status(404).json({ message: 'Không tìm thấy danh mục' });

    if (parentId !== undefined && parentId !== null && String(parentId) === String(id)) {
      return res.status(400).json({ message: 'Danh mục không thể là danh mục cha của chính nó' });
    }

    await category.update({
      name: name !== undefined ? name : category.name,
      parentId: parentId !== undefined ? parentId : category.parentId,
      order: order !== undefined ? order : category.order
    });

    res.json(category);
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};

// Ham nay dung de xoa mot danh muc tai lieu
// Giai thich code khong thuan: Kiem tra rang buoc neu danh muc dang co danh muc con (children > 0) hoac van con tai lieu truc thuoc thi chan khong cho xoa
exports.deleteCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const category = await DocumentCategory.findByPk(id);
    if (!category) return res.status(404).json({ message: 'Không tìm thấy danh mục' });

    // Kiểm tra danh mục con và tài liệu thuộc danh mục này trước khi xóa
    const [children, docCount] = await Promise.all([
      DocumentCategory.count({ where: { parentId: id } }),
      Document.count({ where: { categoryId: id } })
    ]);
    if (children > 0) {
      return res.status(400).json({ message: 'Không thể xóa danh mục có chứa danh mục con' });
    }
    if (docCount > 0) {
      return res.status(400).json({
        message: `Không thể xóa danh mục vì vẫn còn ${docCount} tài liệu thuộc danh mục này. Vui lòng chuyển tài liệu sang danh mục khác trước.`
      });
    }

    await category.destroy();
    res.json({ message: 'Đã xóa danh mục' });
  } catch (error) {
    res.status(500).json({ message: 'Lỗi server', error: error.message });
  }
};
