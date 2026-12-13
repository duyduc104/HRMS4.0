/**
 * =========================================================================
 * DESIGN PATTERN: STRATEGY PATTERN + TEMPLATE METHOD PATTERN (Xác thực Đăng nhập)
 * =========================================================================
 *
 * Mục đích:
 * - Strategy Pattern: Đóng gói các phương thức đăng nhập (Password, FaceID, OAuth/SSO...)
 *   thành các lớp độc lập cùng triển khai giao diện chung (AuthStrategy) và điều phối qua
 *   AuthLoginContext ở runtime (tuân thủ Open/Closed Principle - OCP).
 * - Template Method Pattern: Định nghĩa bộ khung luồng đăng nhập chuẩn trong AuthStrategy.authenticate()
 *   (Validate input -> Tìm tài khoản -> Xác thực thông tin -> Kiểm tra trạng thái hoạt động
 *   -> Kiểm tra yêu cầu Extension) để triệt tiêu hoàn toàn code trùng lặp giữa các chiến lược.
 *
 * Cấu trúc:
 * 1. AuthStrategy (Abstract Strategy / Template Base Class)
 * 2. PasswordLoginStrategy (Concrete Strategy)
 * 3. FaceIDLoginStrategy (Concrete Strategy)
 * 4. AuthLoginContext (Context quản lý & thực thi Strategy theo runtime)
 */

const bcrypt = require('bcryptjs');
const { Op } = require('sequelize');
const Employee = require('../../models/Employee');
const Role = require('../../models/Role');
const EmployeeExtensionRequirement = require('../../models/EmployeeExtensionRequirement');
const RoleExtensionRequirement = require('../../models/RoleExtensionRequirement');
const FaceVectorService = require('../../services/faceVectorService');
const CryptoService = require('../../services/cryptoService');

/**
 * 1. Abstract Strategy + Template Base Class
 */
class AuthStrategy {
  /**
   * Template Method: Quy trình đăng nhập chuẩn dùng chung cho mọi chiến lược
   * @param {object} credentials - { identifier, password?, faceVector?, extensionActive }
   * @returns {Promise<{ user: object, requiresExt: boolean }>}
   */
  async authenticate(credentials = {}) {
    this.validateInput(credentials);

    const user = await this.findEmployee(credentials.identifier);

    await this.verifyCredentials(user, credentials);

    this.ensureAccountActive(user);

    const requiresExt = await this.checkExtensionRequirement(user);
    if (requiresExt && !credentials.extensionActive) {
      throw {
        status: 403,
        message:
          'Tài khoản của bạn YÊU CẦU bật HRMS Extension để đăng nhập. Vui lòng cài đặt và bật Extension!',
        errorCode: 'EXTENSION_REQUIRED',
      };
    }

    return { user, requiresExt };
  }

  /**
   * Hook kiểm tra dữ liệu đầu vào (lớp con override theo yêu cầu riêng)
   */
  validateInput(_credentials) {
    // Mặc định không làm gì; lớp con ghi đè để kiểm tra payload
  }

  /**
   * Abstract Method: Xác thực thông tin đăng nhập (BẮT BUỘC lớp con triển khai)
   */
  async verifyCredentials(_user, _credentials) {
    throw new Error(
      'Phương thức verifyCredentials() phải được triển khai bởi lớp con (Concrete Strategy)!'
    );
  }

  /**
   * Tìm kiếm Employee theo username hoặc email kèm danh sách Role
   */
  async findEmployee(identifier) {
    const cleanId = (identifier || '').trim();
    if (!cleanId) return null;
    return Employee.findOne({
      where: {
        [Op.or]: [{ username: cleanId }, { email: cleanId }],
      },
      include: [{ model: Role, as: 'roles' }],
    });
  }

  /**
   * Kiểm tra tài khoản còn đang hoạt động hay đã bị vô hiệu hóa / thôi việc
   */
  ensureAccountActive(user) {
    if (!user || user.isDeleted || user.status === 'resigned' || user.status === 'inactive') {
      throw {
        status: 403,
        message: 'Tài khoản của bạn đã ngừng hoạt động hoặc đã thôi việc, không thể đăng nhập',
      };
    }
  }

  /**
   * Kiểm tra yêu cầu bắt buộc cài đặt HRMS Extension theo user hoặc theo role
   */
  async checkExtensionRequirement(user) {
    let requiresExt = false;
    const empReq = await EmployeeExtensionRequirement.findOne({
      where: { employeeId: user.id },
    });

    if (empReq) {
      requiresExt = empReq.isRequired;
    } else if (user.roles && user.roles.length > 0) {
      const roleIds = user.roles.map((r) => r.id);
      const roleReqs = await RoleExtensionRequirement.findAll({
        where: { roleId: roleIds },
      });
      if (roleReqs.length > 0) {
        const hasExemption = roleReqs.some((r) => r.isRequired === false);
        requiresExt = hasExemption ? false : roleReqs.some((r) => r.isRequired === true);
      }
    }
    return requiresExt;
  }
}

/**
 * 2. Concrete Strategy: Đăng nhập bằng Mật khẩu (bcrypt)
 */
class PasswordLoginStrategy extends AuthStrategy {
  validateInput({ identifier, password }) {
    const cleanId = (identifier || '').trim();
    if (!cleanId || !password) {
      throw { status: 400, message: 'Vui lòng nhập đầy đủ tên đăng nhập/email và mật khẩu' };
    }
  }

  async verifyCredentials(user, { password }) {
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw { status: 401, message: 'Sai tên đăng nhập/email hoặc mật khẩu' };
    }
  }
}

/**
 * 3. Concrete Strategy: Đăng nhập bằng Sinh trắc học Khuôn mặt (Face ID)
 */
class FaceIDLoginStrategy extends AuthStrategy {
  validateInput({ faceVector }) {
    if (!FaceVectorService.isValidVector(faceVector)) {
      throw { status: 400, message: 'Dữ liệu khuôn mặt không hợp lệ' };
    }
  }

  async verifyCredentials(user, { faceVector }) {
    if (!user) {
      throw {
        status: 401,
        message: 'Không tìm thấy người dùng với tên đăng nhập hoặc email này',
      };
    }

    // Kiểm tra trạng thái tài khoản trước khi đối chiếu sinh trắc học
    this.ensureAccountActive(user);

    if (!user.faceEncoding || !user.faceEncodingIV) {
      throw {
        status: 401,
        message: 'Tài khoản chưa đăng ký khuôn mặt. Vui lòng đăng ký lại với Face ID.',
      };
    }

    const decryptedString = CryptoService.decrypt(user.faceEncoding, user.faceEncodingIV);
    if (!decryptedString) {
      throw {
        status: 500,
        message: 'Lỗi giải mã dữ liệu khuôn mặt. Vui lòng đăng ký lại Face ID.',
      };
    }

    let storedVector;
    try {
      storedVector = JSON.parse(decryptedString);
    } catch {
      throw {
        status: 500,
        message: 'Dữ liệu khuôn mặt bị hỏng. Vui lòng đăng ký lại Face ID.',
      };
    }

    // Đối chiếu vector khuôn mặt theo ngưỡng mặc định (0.45 hoặc FACE_MATCH_THRESHOLD)
    const isMatch = FaceVectorService.compareFace(faceVector, storedVector);
    if (!isMatch) {
      throw { status: 401, message: 'Khuôn mặt không khớp' };
    }
  }
}

/**
 * 4. Context: Điều phối và ủy thác xác thực cho Strategy tương ứng tại runtime
 */
class AuthLoginContext {
  constructor() {
    this.strategies = new Map();
    this.registerStrategy('password', new PasswordLoginStrategy());
    this.registerStrategy('faceid', new FaceIDLoginStrategy());
  }

  /**
   * Đăng ký thêm phương thức đăng nhập mới (Open/Closed Principle)
   * @param {string} method - Tên định danh (vd: 'password', 'faceid', 'google')
   * @param {AuthStrategy} strategy - Instance kế thừa AuthStrategy
   */
  registerStrategy(method, strategy) {
    if (!strategy || typeof strategy.authenticate !== 'function') {
      throw new Error(`Strategy cho method "${method}" phải cài đặt hàm authenticate()`);
    }
    this.strategies.set(method.toLowerCase(), strategy);
  }

  hasStrategy(method) {
    return Boolean(method && this.strategies.has(method.toLowerCase()));
  }

  async authenticate(method, credentials) {
    if (!method || !this.hasStrategy(method)) {
      throw { status: 400, message: `Phương thức đăng nhập "${method}" không được hỗ trợ` };
    }
    const strategy = this.strategies.get(method.toLowerCase());
    return strategy.authenticate(credentials);
  }
}

// Instance Singleton Context mặc định dùng chung toàn ứng dụng
const defaultAuthContext = new AuthLoginContext();

module.exports = {
  AuthStrategy,
  PasswordLoginStrategy,
  FaceIDLoginStrategy,
  AuthLoginContext,
  defaultAuthContext,
};
