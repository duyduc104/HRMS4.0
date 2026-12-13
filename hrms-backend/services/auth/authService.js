const bcrypt = require('bcryptjs');
const svgCaptcha = require('svg-captcha');
const crypto = require('crypto');
const { Op } = require('sequelize');
const { Employee, Role, sequelize } = require('../../models');
const ROLES = require('../../constants/roles');
const redisClient = require('../../config/redisClient');
const CryptoService = require('../../services/cryptoService');
const FaceVectorService = require('../../services/faceVectorService');

const TokenService = require('./tokenService');
const AuthNotificationFacade = require('./authNotificationFacade');
const { defaultAuthContext } = require('./authStrategy');
const { defaultOtpContext } = require('./otpStrategy');

const MAX_VERIFY_ATTEMPTS = 3;
const CAPTCHA_TTL_SECONDS = 180;
const FACE_OTP_TTL_SECONDS = 300;
const PASSWORD_OTP_TTL_SECONDS = 180;
const OTP_COOLDOWN_SECONDS = 60;
const LOGIN_LOCK_SECONDS = 300; // Khóa tạm 5 phút sau 3 lần đăng nhập sai liên tiếp
const TOKEN_MAX_TTL_SECONDS = 86400; // 1 ngày (khớp expiresIn: '1d' của TokenService)
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const generateSecureOtp = () => String(crypto.randomInt(100000, 1000000));

const safeEqual = (a, b) => {
  const bufA = Buffer.from(String(a ?? ''), 'utf8');
  const bufB = Buffer.from(String(b ?? ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

class AuthService {
  /**
   * Helper: Chặn spam gửi OTP trong khoảng cooldown
   */
  static async _assertOtpCooldown(cooldownKey) {
    if (!redisClient?.isReady) return;
    const ttl = await redisClient.ttl(cooldownKey);
    if (ttl > 0) {
      throw {
        status: 429,
        message: `Vui lòng chờ ${ttl} giây trước khi yêu cầu gửi lại mã OTP.`
      };
    }
  }

  /**
   * Helper: Xác minh OTP tối đa 3 lần sai; sai đến lần thứ 3 tự hủy OTP ngay lập tức
   */
  static async _verifyOtpWithLimit(redisKey, inputOtp, ttlSeconds) {
    const cleanOtp = String(inputOtp ?? '').trim();
    if (!cleanOtp) {
      throw { status: 400, message: 'Vui lòng nhập mã OTP' };
    }

    const savedOtp = await redisClient.get(redisKey);
    if (!savedOtp) {
      throw { status: 400, message: 'Mã OTP đã hết hạn hoặc chưa được tạo' };
    }

    const attemptKey = `${redisKey}:attempts`;
    if (!safeEqual(savedOtp, cleanOtp)) {
      const attempts = await redisClient.incr(attemptKey);
      if (attempts === 1) {
        await redisClient.expire(attemptKey, ttlSeconds);
      }

      if (attempts >= MAX_VERIFY_ATTEMPTS) {
        await redisClient.del([redisKey, attemptKey]);
        throw {
          status: 400,
          message: `Bạn đã nhập sai OTP quá ${MAX_VERIFY_ATTEMPTS} lần. Mã OTP đã bị hủy, vui lòng yêu cầu mã mới.`
        };
      }

      const remaining = MAX_VERIFY_ATTEMPTS - attempts;
      throw {
        status: 400,
        message: `Mã OTP không chính xác (còn ${remaining} lần thử).`
      };
    }
  }

  static async _clearOtpKeys(redisKey) {
    await redisClient.del([redisKey, `${redisKey}:attempts`]);
  }

  /**
   * Helper: Chống brute-force đăng nhập tối đa 3 lần sai liên tiếp theo identifier
   */
  static async _assertNotLoginLocked(identifier) {
    const cleanId = String(identifier || '').trim().toLowerCase();
    if (!cleanId || !redisClient?.isReady) return null;

    const lockKey = `auth:login_lock:${cleanId}`;
    const ttl = await redisClient.ttl(lockKey);
    if (ttl > 0) {
      throw {
        status: 429,
        errorCode: 'LOGIN_LOCKED',
        message: `Tài khoản tạm khóa đăng nhập do nhập sai ${MAX_VERIFY_ATTEMPTS} lần liên tiếp. Vui lòng thử lại sau ${ttl} giây.`
      };
    }
    return cleanId;
  }

  static async _recordLoginFailure(cleanId, originalError) {
    if (!cleanId || !redisClient?.isReady) {
      throw originalError;
    }

    const failKey = `auth:login_fail:${cleanId}`;
    const lockKey = `auth:login_lock:${cleanId}`;
    const attempts = await redisClient.incr(failKey);
    if (attempts === 1) {
      await redisClient.expire(failKey, LOGIN_LOCK_SECONDS);
    }

    if (attempts >= MAX_VERIFY_ATTEMPTS) {
      await redisClient.setEx(lockKey, LOGIN_LOCK_SECONDS, '1');
      await redisClient.del(failKey);
      throw {
        status: 429,
        errorCode: 'LOGIN_LOCKED',
        message: `Bạn đã nhập sai thông tin đăng nhập ${MAX_VERIFY_ATTEMPTS} lần liên tiếp. Tài khoản tạm khóa đăng nhập trong ${Math.ceil(LOGIN_LOCK_SECONDS / 60)} phút.`
      };
    }

    const remaining = MAX_VERIFY_ATTEMPTS - attempts;
    throw {
      ...originalError,
      message: `${originalError.message} (còn ${remaining} lần thử)`
    };
  }

  static async _clearLoginFailures(cleanId) {
    if (!cleanId || !redisClient?.isReady) return;
    await redisClient.del([`auth:login_fail:${cleanId}`, `auth:login_lock:${cleanId}`]);
  }

  /**
   * Thu hồi JWT cụ thể (dùng cho Logout)
   */
  static async logout(token, tokenExp = null) {
    if (!token || !redisClient?.isReady) return;
    const nowSec = Math.floor(Date.now() / 1000);
    const remainingSec = tokenExp ? Math.max(1, tokenExp - nowSec) : TOKEN_MAX_TTL_SECONDS;
    await redisClient.setEx(`auth:blacklist:${hashToken(token)}`, remainingSec, '1');
  }

  /**
   * Thu hồi toàn bộ JWT cũ của user (dùng khi đổi mật khẩu)
   */
  static async revokeAllUserTokens(userId) {
    if (!userId || !redisClient?.isReady) return;
    await redisClient.setEx(`auth:revoked_before:${userId}`, TOKEN_MAX_TTL_SECONDS, String(Date.now()));
  }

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
    await redisClient.setEx(`captcha:${token}`, CAPTCHA_TTL_SECONDS, captcha.text.toLowerCase());

    return { token, svg: captcha.data };
  }

  /**
   * Xác minh Captcha (tối đa 3 lần sai, sai lần thứ 3 hủy Captcha ngay)
   */
  static async verifyCaptcha(captchaToken, captchaValue) {
    if (!captchaToken || !captchaValue) {
      throw { status: 400, message: 'Vui lòng nhập Captcha để xác minh' };
    }

    const captchaKey = `captcha:${captchaToken}`;
    const attemptKey = `captcha_attempts:${captchaToken}`;
    const storedCaptcha = await redisClient.get(captchaKey);
    if (!storedCaptcha) {
      throw { status: 400, message: 'Mã Captcha đã hết hạn, vui lòng tải lại ảnh mới' };
    }

    const normalizedInput = String(captchaValue).trim().toLowerCase();
    if (!safeEqual(storedCaptcha, normalizedInput)) {
      const attempts = await redisClient.incr(attemptKey);
      if (attempts === 1) {
        await redisClient.expire(attemptKey, CAPTCHA_TTL_SECONDS);
      }

      if (attempts >= MAX_VERIFY_ATTEMPTS) {
        await redisClient.del([captchaKey, attemptKey]);
        throw {
          status: 400,
          message: `Bạn đã nhập sai Captcha quá ${MAX_VERIFY_ATTEMPTS} lần. Vui lòng tải lại mã Captcha mới.`
        };
      }

      const remaining = MAX_VERIFY_ATTEMPTS - attempts;
      throw { status: 400, message: `Mã Captcha không chính xác (còn ${remaining} lần thử)` };
    }

    await redisClient.del([captchaKey, attemptKey]);
  }

  /**
   * 2. Đăng ký nhân viên mới (bọc Transaction tạo User + gán Role)
   */
  static async register(data) {
    const { username, password, email, fullName, faceVector, captchaToken, captchaValue, code } = data;
    const cleanUsername = String(username || '').trim();
    const cleanEmail = email ? String(email).trim().toLowerCase() : null;
    const cleanFullName = String(fullName || '').trim();

    if (!cleanUsername || !password || !cleanFullName || !cleanEmail) {
      throw { status: 400, message: 'Vui lòng nhập đầy đủ tên đăng nhập, mật khẩu, họ tên và email' };
    }
    if (String(password).length < 6) {
      throw { status: 400, message: 'Mật khẩu phải có ít nhất 6 ký tự' };
    }
    if (!EMAIL_REGEX.test(cleanEmail)) {
      throw { status: 400, message: 'Định dạng email không hợp lệ' };
    }

    const employeeCode = code ? String(code).trim() : `EMP-${Date.now()}`;

    await this.verifyCaptcha(captchaToken, captchaValue);

    const existingUser = await Employee.findOne({
      where: {
        [Op.or]: [
          { username: cleanUsername },
          { email: cleanEmail }
        ]
      },
      attributes: ['id', 'username', 'email']
    });
    if (existingUser) {
      if (existingUser.username === cleanUsername) {
        throw { status: 400, message: 'Username đã tồn tại' };
      }
      throw { status: 400, message: 'Email đã được sử dụng bởi tài khoản khác' };
    }

    let encryptedFaceData = null;
    let faceDataIV = null;

    if (faceVector !== undefined && faceVector !== null) {
      if (!FaceVectorService.isValidVector(faceVector)) {
        throw { status: 400, message: 'Dữ liệu khuôn mặt không hợp lệ' };
      }
      const vectorString = JSON.stringify(faceVector);
      const { iv, encryptedData } = CryptoService.encrypt(vectorString);
      encryptedFaceData = encryptedData;
      faceDataIV = iv;
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    try {
      const newUser = await sequelize.transaction(async (t) => {
        const defaultRole = await Role.findOne({
          where: { name: ROLES.EMPLOYEE },
          transaction: t
        });

        const created = await Employee.create({
          username: cleanUsername,
          code: employeeCode,
          fullName: cleanFullName,
          email: cleanEmail,
          passwordHash,
          faceEncoding: encryptedFaceData,
          faceEncodingIV: faceDataIV,
        }, { transaction: t });

        if (defaultRole) {
          await created.addRole(defaultRole, { transaction: t });
        }
        return created;
      });

      return { id: newUser.id, username: newUser.username };
    } catch (err) {
      if (err.name === 'SequelizeUniqueConstraintError') {
        throw { status: 400, message: 'Username, email hoặc mã nhân viên đã tồn tại trong hệ thống' };
      }
      throw err;
    }
  }

  /**
   * 2b. Admin tạo tài khoản nhân viên với role tùy chọn (Transaction + kiểm tra Role trước khi tạo User)
   */
  static async adminCreateEmployee(data) {
    const { username, password, email, fullName, code, roleName, departmentId, phone, position } = data;
    const cleanUsername = String(username || '').trim();
    const cleanEmail = email ? String(email).trim().toLowerCase() : null;
    const cleanFullName = fullName ? String(fullName).trim() : cleanUsername;

    const allowedRoles = Object.values(ROLES);
    const targetRoleName = String(roleName || ROLES.EMPLOYEE).trim().toLowerCase();
    if (!allowedRoles.includes(targetRoleName)) {
      throw { status: 400, message: `Role khong hop le. Cac role cho phep: ${allowedRoles.join(', ')}` };
    }

    if (!cleanUsername || !password) {
      throw { status: 400, message: 'username va password la bat buoc' };
    }
    if (String(password).length < 6) {
      throw { status: 400, message: 'Mat khau phai co it nhat 6 ky tu' };
    }
    if (cleanEmail && !EMAIL_REGEX.test(cleanEmail)) {
      throw { status: 400, message: 'Dinh dang email khong hop le' };
    }

    const employeeCode = code ? String(code).trim() : `EMP-${Date.now()}`;

    const [existingUser, targetRole] = await Promise.all([
      Employee.findOne({
        where: {
          [Op.or]: [
            { username: cleanUsername },
            ...(cleanEmail ? [{ email: cleanEmail }] : [])
          ]
        },
        attributes: ['id', 'username', 'email']
      }),
      Role.findOne({ where: { name: targetRoleName } })
    ]);

    if (!targetRole) {
      throw { status: 400, message: `Khong tim thay role '${targetRoleName}' trong he thong` };
    }

    if (existingUser) {
      if (existingUser.username === cleanUsername) {
        throw { status: 400, message: 'Username da ton tai' };
      }
      throw { status: 400, message: 'Email da duoc su dung boi tai khoan khac' };
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    try {
      const newUser = await sequelize.transaction(async (t) => {
        const created = await Employee.create({
          username: cleanUsername,
          code: employeeCode,
          fullName: cleanFullName,
          email: cleanEmail,
          passwordHash,
          departmentId: departmentId || null,
          phone: phone ? String(phone).trim() : null,
          position: position ? String(position).trim() : null,
        }, { transaction: t });

        await created.addRole(targetRole, { transaction: t });
        return created;
      });

      return { id: newUser.id, username: newUser.username, role: targetRoleName };
    } catch (err) {
      if (err.name === 'SequelizeUniqueConstraintError') {
        throw { status: 400, message: 'Username, email hoac ma nhan vien da ton tai' };
      }
      throw err;
    }
  }

  /**
   * Helper xử lý chung sau khi xác thực thành công (tạo token, notify, force logout)
   */
  static async _handleLoginSuccess(user, requiresExt, io, isFaceLogin = false, image = null) {
    const rolePriority = { admin: 1, hr_manager: 2, department_manager: 3, team_lead: 4, accountant: 5, employee: 6 };
    const userRoles = (user.roles && user.roles.length > 0 ? user.roles.map((r) => r.name) : [ROLES.EMPLOYEE])
      .slice()
      .sort((a, b) => (rolePriority[a] || 99) - (rolePriority[b] || 99));
    const primaryRole = userRoles[0];
    const loginTime = Date.now();

    AuthNotificationFacade.notifyLogin(user, new Date().toLocaleString('vi-VN'), isFaceLogin, image);

    AuthNotificationFacade.forceLogoutOtherSessions(
      io,
      user.id,
      loginTime,
      isFaceLogin
        ? 'Tài khoản của bạn vừa đăng nhập bằng Face ID ở một nơi khác.'
        : 'Tài khoản của bạn vừa đăng nhập ở một nơi khác (thiết bị hoặc trình duyệt mới).'
    );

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
   * 3. Đăng nhập truyền thống (giới hạn sai tối đa 3 lần liên tiếp)
   */
  static async login(username, password, extensionActive, io) {
    const cleanId = await this._assertNotLoginLocked(username);
    try {
      const { user, requiresExt } = await defaultAuthContext.authenticate('password', {
        identifier: username,
        password,
        extensionActive,
      });
      await this._clearLoginFailures(cleanId);
      return this._handleLoginSuccess(user, requiresExt, io, false);
    } catch (error) {
      if (error && error.status === 401) {
        await this._recordLoginFailure(cleanId, error);
      }
      throw error;
    }
  }

  /**
   * 4. Đăng nhập bằng Khuôn mặt (giới hạn sai tối đa 3 lần liên tiếp)
   */
  static async loginFace(username, faceVector, image, extensionActive, io) {
    const cleanId = await this._assertNotLoginLocked(username);
    try {
      const { user, requiresExt } = await defaultAuthContext.authenticate('faceid', {
        identifier: username,
        faceVector,
        extensionActive,
      });
      await this._clearLoginFailures(cleanId);
      return this._handleLoginSuccess(user, requiresExt, io, true, image);
    } catch (error) {
      if (error && error.status === 401) {
        await this._recordLoginFailure(cleanId, error);
      }
      throw error;
    }
  }

  /**
   * 5. Yêu cầu OTP để đăng ký FaceID (CSPRNG + Cooldown 60s + dọn OTP nếu gửi lỗi)
   */
  static async requestFaceOtp(userId) {
    const user = await Employee.findByPk(userId);
    if (!user) throw { status: 404, message: 'Không tìm thấy user' };

    const redisKey = `OTP_FACE_${user.id}`;
    const cooldownKey = `${redisKey}:cooldown`;
    await this._assertOtpCooldown(cooldownKey);

    const otp = generateSecureOtp();
    await redisClient.setEx(redisKey, FACE_OTP_TTL_SECONDS, otp);
    await redisClient.del(`${redisKey}:attempts`);
    await redisClient.setEx(cooldownKey, OTP_COOLDOWN_SECONDS, '1');

    const isSent = AuthNotificationFacade.sendFaceIDOtp(user, otp);
    if (!isSent) {
      await redisClient.del([redisKey, `${redisKey}:attempts`, cooldownKey]);
      throw { status: 400, message: 'Hệ thống Telegram chưa sẵn sàng. Bạn phải kết nối bot Telegram trước.' };
    }
  }

  /**
   * 6. Cập nhật FaceID với OTP (sai tối đa 3 lần tự hủy OTP)
   */
  static async registerFace(employeeId, faceVector, otp) {
    const user = await Employee.findByPk(employeeId);
    if (!user) throw { status: 404, message: 'Không tìm thấy nhân viên' };
    if (!FaceVectorService.isValidVector(faceVector)) {
      throw { status: 400, message: 'Dữ liệu khuôn mặt không hợp lệ' };
    }

    const redisKey = `OTP_FACE_${user.id}`;
    await this._verifyOtpWithLimit(redisKey, otp, FACE_OTP_TTL_SECONDS);

    const vectorString = JSON.stringify(faceVector);
    const { iv, encryptedData } = CryptoService.encrypt(vectorString);

    user.faceEncoding = encryptedData;
    user.faceEncodingIV = iv;
    await user.save();

    await this._clearOtpKeys(redisKey);
  }

  /**
   * 7. Yêu cầu OTP đổi mật khẩu (CSPRNG + Cooldown 60s + dọn OTP nếu gửi lỗi)
   */
  static async requestPasswordUpdateOTP(userId, method, currentPassword) {
    const user = await Employee.findByPk(userId);
    if (!user) throw { status: 404, message: 'Không tìm thấy user' };
    if (!currentPassword) throw { status: 400, message: 'Vui lòng cung cấp mật khẩu hiện tại' };

    const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isMatch) throw { status: 400, message: 'Mật khẩu hiện tại không chính xác' };

    const redisKey = `OTP_PASSWORD_${user.id}`;
    const cooldownKey = `${redisKey}:cooldown`;
    await this._assertOtpCooldown(cooldownKey);

    const otp = generateSecureOtp();
    await redisClient.setEx(redisKey, PASSWORD_OTP_TTL_SECONDS, otp);
    await redisClient.del(`${redisKey}:attempts`);
    await redisClient.setEx(cooldownKey, OTP_COOLDOWN_SECONDS, '1');

    try {
      return await defaultOtpContext.deliverOtp(method, user, otp);
    } catch (error) {
      await redisClient.del([redisKey, `${redisKey}:attempts`, cooldownKey]);
      throw error;
    }
  }

  /**
   * 8. Cập nhật mật khẩu (sai OTP tối đa 3 lần tự hủy OTP + thu hồi toàn bộ JWT cũ)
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
    await this._verifyOtpWithLimit(redisKey, otp, PASSWORD_OTP_TTL_SECONDS);

    const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isMatch) throw { status: 400, message: 'Mật khẩu hiện tại không chính xác.' };

    const salt = await bcrypt.genSalt(10);
    user.passwordHash = await bcrypt.hash(newPassword, salt);
    await user.save();

    await this._clearOtpKeys(redisKey);
    await this.revokeAllUserTokens(user.id);

    AuthNotificationFacade.notifyPasswordChanged(user, new Date().toLocaleString('vi-VN'));
    AuthNotificationFacade.forceLogoutOtherSessions(
      io,
      user.id,
      Date.now(),
      'Mật khẩu của bạn vừa được thay đổi. Vui lòng đăng nhập lại.'
    );
  }
}

module.exports = AuthService;
