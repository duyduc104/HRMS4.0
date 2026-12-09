const bcrypt = require('bcryptjs');
const svgCaptcha = require('svg-captcha');
const crypto = require('crypto');
const { Op } = require('sequelize');
const Employee = require('../../models/Employee');
const Role = require('../../models/Role');
const ROLES = require('../../constants/roles');
const redisClient = require('../../config/redisClient');
const CryptoService = require('../../services/cryptoService');

const TokenService = require('./tokenService');
const AuthNotificationFacade = require('./authNotificationFacade');
const { defaultAuthContext } = require('./authStrategy');
const { defaultOtpContext } = require('./otpStrategy');

class AuthService {
  /**
   * 1. Tạo Captcha
   */
  static async generateCaptcha() {
    const captcha = svgCaptcha.create({
      size: 5,
      ignoreChars: '0o1i',
      noise: 2,
      color: true,
    });

    const token = crypto.randomUUID();
    // Lưu vào Redis 3 phút (node-redis v4 syntax)
    await redisClient.setEx(`captcha:${token}`, 180, captcha.text.toLowerCase());

    return { token, svg: captcha.data };
  }

  /**
   * Xác minh Captcha
   */
  static async verifyCaptcha(captchaToken, captchaValue) {
    if (!captchaToken || !captchaValue) {
      throw { status: 400, message: 'Vui lòng nhập Captcha để xác minh' };
    }

    const storedCaptcha = await redisClient.get(`captcha:${captchaToken}`);
    if (!storedCaptcha) {
      throw { status: 400, message: 'Mã Captcha đã hết hạn, vui lòng tải lại ảnh mới' };
    }
    
    if (storedCaptcha !== captchaValue.toLowerCase()) {
      throw { status: 400, message: 'Mã Captcha không chính xác' };
    }

    // Xoá captcha sau khi dùng
    await redisClient.del(`captcha:${captchaToken}`);
  }

  /**
   * 2. Đăng ký nhân viên mới
   */
  static async register(data) {
    const { username, password, email, fullName, faceVector, captchaToken, captchaValue, code } = data;
    const cleanUsername = (username || '').trim();
    const cleanEmail = email ? email.trim() : null;

    if (!cleanUsername || !password || !fullName || !cleanEmail) {
      throw { status: 400, message: 'Vui lòng nhập đầy đủ tên đăng nhập, mật khẩu, họ tên và email' };
    }

    const employeeCode = code || `EMP-${Date.now()}`;

    await this.verifyCaptcha(captchaToken, captchaValue);

    const existingUser = await Employee.findOne({
      where: {
        [Op.or]: [
          { username: cleanUsername },
          ...(cleanEmail ? [{ email: cleanEmail }] : [])
        ]
      }
    });
    if (existingUser) {
      if (existingUser.username === cleanUsername) {
        throw { status: 400, message: 'Username đã tồn tại' };
      }
      throw { status: 400, message: 'Email đã được sử dụng bởi tài khoản khác' };
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    let encryptedFaceData = null;
    let faceDataIV = null;

    if (faceVector && Array.isArray(faceVector)) {
      const vectorString = JSON.stringify(faceVector);
      const { iv, encryptedData } = CryptoService.encrypt(vectorString);
      encryptedFaceData = encryptedData;
      faceDataIV = iv;
    }

    const newUser = await Employee.create({
      username: cleanUsername,
      code: employeeCode,
      fullName: fullName.trim(),
      email: cleanEmail,
      passwordHash,
      faceEncoding: encryptedFaceData,
      faceEncodingIV: faceDataIV,
    });

    const defaultRole = await Role.findOne({ where: { name: ROLES.EMPLOYEE } });
    if (defaultRole) {
      await newUser.addRole(defaultRole);
    }

    return { id: newUser.id, username: newUser.username };
  }

  /**
   * 2b. Admin tao tai khoan nhan vien voi role tuy chon (protected - chi admin goi duoc)
   * - Duoc phep gan role: employee, hr_manager, department_manager, admin
   * - Khong yeu cau Captcha (goi tu dashboard admin noi bo)
   */
  static async adminCreateEmployee(data) {
    const { username, password, email, fullName, code, roleName, departmentId, phone, position } = data;

    // Validate role duoc phep
    const allowedRoles = Object.values(ROLES); // ['admin','hr_manager','department_manager','employee']
    const targetRoleName = (roleName || ROLES.EMPLOYEE).toLowerCase();
    if (!allowedRoles.includes(targetRoleName)) {
      throw { status: 400, message: `Role khong hop le. Cac role cho phep: ${allowedRoles.join(', ')}` };
    }

    if (!username || !password) {
      throw { status: 400, message: 'username va password la bat buoc' };
    }

    const employeeCode = code || `EMP-${Date.now()}`;

    const existingUser = await Employee.findOne({ 
      where: {
        [Op.or]: [
          { username },
          ...(email ? [{ email: email.trim() }] : [])
        ]
      }
    });
    if (existingUser) {
      if (existingUser.username === username) {
        throw { status: 400, message: 'Username da ton tai' };
      }
      throw { status: 400, message: 'Email da duoc su dung boi tai khoan khac' };
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const newUser = await Employee.create({
      username,
      code: employeeCode,
      fullName: fullName || username,
      email: email || null,
      passwordHash,
      departmentId: departmentId || null,
      phone: phone || null,
      position: position || null,
    });

    // Gan role duoc chi dinh
    const targetRole = await Role.findOne({ where: { name: targetRoleName } });
    if (!targetRole) {
      throw { status: 400, message: `Khong tim thay role '${targetRoleName}' trong he thong` };
    }
    await newUser.addRole(targetRole);

    return { id: newUser.id, username: newUser.username, role: targetRoleName };
  }
  /**
   * Helper xử lý chung sau khi xác thực thành công (tạo token, notify, force logout)
   */
  static async _handleLoginSuccess(user, requiresExt, io, isFaceLogin = false, image = null) {
    const rolePriority = { admin: 1, hr_manager: 2, department_manager: 3, team_lead: 4, accountant: 5, employee: 6 };
    const userRoles = (user.roles && user.roles.length > 0 ? user.roles.map(r => r.name) : [ROLES.EMPLOYEE])
      .slice()
      .sort((a, b) => (rolePriority[a] || 99) - (rolePriority[b] || 99));
    const primaryRole = userRoles[0];
    const loginTime = Date.now();

    // Notify Telegram
    AuthNotificationFacade.notifyLogin(user, new Date().toLocaleString('vi-VN'), isFaceLogin, image);

    // Force logout các phiên khác
    AuthNotificationFacade.forceLogoutOtherSessions(
      io, 
      user.id, 
      loginTime, 
      isFaceLogin ? 'Tài khoản của bạn vừa đăng nhập bằng Face ID ở một nơi khác.' : 'Tài khoản của bạn vừa đăng nhập ở một nơi khác (thiết bị hoặc trình duyệt mới).'
    );

    // Sinh Token
    const token = TokenService.generateAuthToken(user, loginTime, primaryRole, userRoles);

    return {
      message: isFaceLogin ? 'Login bằng Face thành công' : 'Login thành công',
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.fullName,
        department: user.department || '',
        role: primaryRole,
        roles: userRoles,
        requiresExtension: requiresExt
      }
    };
  }

  /**
   * 3. Đăng nhập truyền thống (ủy thác qua AuthLoginContext - Strategy 'password')
   */
  static async login(username, password, extensionActive, io) {
    const { user, requiresExt } = await defaultAuthContext.authenticate('password', {
      identifier: username,
      password,
      extensionActive,
    });
    return this._handleLoginSuccess(user, requiresExt, io, false);
  }

  /**
   * 4. Đăng nhập bằng Khuôn mặt (ủy thác qua AuthLoginContext - Strategy 'faceid')
   */
  static async loginFace(username, faceVector, image, extensionActive, io) {
    const { user, requiresExt } = await defaultAuthContext.authenticate('faceid', {
      identifier: username,
      faceVector,
      extensionActive,
    });
    return this._handleLoginSuccess(user, requiresExt, io, true, image);
  }

  /**
   * 5. Yêu cầu OTP để đăng ký FaceID
   */
  static async requestFaceOtp(userId) {
    const user = await Employee.findByPk(userId);
    if (!user) throw { status: 404, message: 'Không tìm thấy user' };

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const redisKey = `OTP_FACE_${user.id}`;
    await redisClient.setEx(redisKey, 300, otp);

    const isSent = AuthNotificationFacade.sendFaceIDOtp(user, otp);
    if (!isSent) {
      throw { status: 400, message: 'Hệ thống Telegram chưa sẵn sàng. Bạn phải kết nối bot Telegram trước.' };
    }
  }

  /**
   * 6. Cập nhật FaceID với OTP
   */
  static async registerFace(employeeId, faceVector, otp) {
    const user = await Employee.findByPk(employeeId);
    if (!user) throw { status: 404, message: 'Không tìm thấy nhân viên' };
    if (!otp) throw { status: 400, message: 'Vui lòng nhập mã OTP' };
    if (!faceVector || !Array.isArray(faceVector) || faceVector.length === 0) {
      throw { status: 400, message: 'Dữ liệu khuôn mặt không hợp lệ' };
    }

    const redisKey = `OTP_FACE_${user.id}`;
    const savedOtp = await redisClient.get(redisKey);
    
    if (!savedOtp) throw { status: 400, message: 'Mã OTP đã hết hạn hoặc chưa được tạo' };
    if (savedOtp !== otp) throw { status: 400, message: 'Mã OTP không chính xác' };

    await redisClient.del(redisKey);

    const vectorString = JSON.stringify(faceVector);
    const { iv, encryptedData } = CryptoService.encrypt(vectorString);

    user.faceEncoding = encryptedData;
    user.faceEncodingIV = iv;
    await user.save();
  }

  /**
   * 7. Yêu cầu OTP đổi mật khẩu
   */
  static async requestPasswordUpdateOTP(userId, method, currentPassword) {
    const user = await Employee.findByPk(userId);
    if (!user) throw { status: 404, message: 'Không tìm thấy user' };
    if (!currentPassword) throw { status: 400, message: 'Vui lòng cung cấp mật khẩu hiện tại' };

    const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isMatch) throw { status: 400, message: 'Mật khẩu hiện tại không chính xác' };

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const redisKey = `OTP_PASSWORD_${user.id}`;
    await redisClient.setEx(redisKey, 180, otp); // 3 phút

    // Sử dụng Strategy Pattern để gửi OTP theo phương thức được yêu cầu (Email, Telegram...)
    return await defaultOtpContext.deliverOtp(method, user, otp);
  }

  /**
   * 8. Cập nhật mật khẩu
   */
  static async updatePassword(userId, currentPassword, newPassword, otp, io) {
    if (!currentPassword || !newPassword) {
      throw { status: 400, message: 'Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới' };
    }
    if (String(newPassword).length < 6) {
      throw { status: 400, message: 'Mật khẩu mới phải có ít nhất 6 ký tự' };
    }
    const user = await Employee.findByPk(userId);
    if (!user) throw { status: 404, message: 'Không tìm thấy user' };

    const redisKey = `OTP_PASSWORD_${user.id}`;
    const savedOtp = await redisClient.get(redisKey);

    if (!savedOtp) throw { status: 400, message: 'OTP chưa được tạo hoặc đã hết hạn.' };
    if (savedOtp !== otp) throw { status: 400, message: 'OTP không chính xác.' };

    const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isMatch) throw { status: 400, message: 'Mật khẩu hiện tại không chính xác.' };

    const salt = await bcrypt.genSalt(10);
    user.passwordHash = await bcrypt.hash(newPassword, salt);
    await user.save();

    await redisClient.del(redisKey);

    AuthNotificationFacade.notifyPasswordChanged(user, new Date().toLocaleString('vi-VN'));
    AuthNotificationFacade.forceLogoutOtherSessions(io, user.id, Date.now(), 'Mật khẩu của bạn vừa được thay đổi. Vui lòng đăng nhập lại.');
  }
}

module.exports = AuthService;
