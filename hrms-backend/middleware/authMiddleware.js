const jwt = require('jsonwebtoken');
const Employee = require('../models/Employee');

const JWT_SECRET = process.env.JWT_SECRET || 'secret_key';

const authMiddleware = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Vui lòng đăng nhập để tiếp tục' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, JWT_SECRET);

    const { Role } = require('../models');
    const user = await Employee.findByPk(decoded.id, {
      include: [{ model: Role, as: 'roles', attributes: ['name'] }]
    });
    if (!user || user.isDeleted || user.status === 'resigned' || user.status === 'inactive') {
      return res.status(403).json({ 
        message: 'Tài khoản của bạn đã bị khóa, ngừng hoạt động hoặc đã thôi việc',
        isDeleted: true
      });
    }

    const rolePriority = { admin: 1, hr_manager: 2, department_manager: 3, team_lead: 4, accountant: 5, employee: 6 };
    const dbRoles = (user.roles || []).map(r => r.name);
    const effectiveRoles = (dbRoles.length > 0 ? dbRoles : (decoded.roles || [decoded.role]))
      .slice()
      .sort((a, b) => (rolePriority[a] || 99) - (rolePriority[b] || 99));

    // Gắn thông tin user vào request (ưu tiên roles mới nhất từ DB)
    req.user = {
      id: decoded.id,
      role: effectiveRoles[0] || decoded.role,
      roles: effectiveRoles,
      username: decoded.username,
      department: user.department,
      loginSessionId: String(decoded.loginTime || decoded.iat || 'default'),
      tokenExp: decoded.exp || null,
    };

    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại' });
    }
    return res.status(401).json({ message: 'Token không hợp lệ' });
  }
};

module.exports = authMiddleware;
