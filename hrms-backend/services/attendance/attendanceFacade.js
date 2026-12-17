/**
 * =========================================================================
 * DESIGN PATTERN: FACADE PATTERN (Mặt tiền hệ thống Chấm công đa thành phần)
 * =========================================================================
 * 
 * Mục đích:
 * - Cung cấp một giao diện đơn giản, thống nhất (Unified Interface) cho quy trình
 *   Chấm công (Attendance), vốn tích hợp rất nhiều hệ thống con (Subsystems) phức tạp:
 *   1. FaceBiometricSubsystem: Giải mã AES-256 vector gốc, so khớp Euclidean Face ID (mặc định 0.45 / FACE_MATCH_THRESHOLD), cấp verifyToken 2 phút.
 *   2. GeofenceSubsystem: Định vị GPS, tính khoảng cách Haversine tới toạ độ văn phòng, kiểm tra bán kính cho phép.
 *   3. ExtensionMonitorSubsystem: Giám sát Heartbeat của Chrome Extension lọc web (ngưỡng 5 phút).
 *   4. AttendancePersistenceSubsystem: Truy vấn & lưu trữ trạng thái chấm công vào/ra (Late/Present).
 *   5. AttendanceNotifierSubsystem: Gửi thông báo tức thì qua Telegram Bot & cảnh báo vi phạm tháng qua Socket.IO.
 * 
 * Lợi ích:
 * - Giảm sự phụ thuộc (Decoupling): AttendanceController không còn bị gắn chặt với 7 thư viện / model khác nhau.
 * - Dễ bảo trì & Kiểm thử: Từng Subsystem có thể kiểm thử độc lập mà không ảnh hưởng luồng nghiệp vụ chính.
 */

const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const Attendance = require('../../models/Attendance');
const AttendanceExplanation = require('../../models/AttendanceExplanation');
const Employee = require('../../models/Employee');
const ExtensionHeartbeat = require('../../models/ExtensionHeartbeat');
const Setting = require('../../models/Setting');
const { getVietnamDate } = require('../../utils/dateUtils');
const CryptoService = require('../cryptoService');
const FaceVectorService = require('../faceVectorService');
const telegramBot = require('../telegramBot');
const { getDistanceFromLatLonInMeters } = require('../../utils/geoUtils');

const JWT_SECRET = process.env.JWT_SECRET || 'secret_key';
const DEFAULT_OFFICE_LAT = 21.01595;
const DEFAULT_OFFICE_LNG = 105.85526;
const DEFAULT_ALLOWED_RADIUS = 1000;

/**
 * -------------------------------------------------------------
 * 1. Subsystem: Sinh trắc học khuôn mặt & Xác thực bảo mật 2 bước
 * -------------------------------------------------------------
 */
class FaceBiometricSubsystem {
  /**
   * So khớp vector khuôn mặt và cấp verifyToken tạm thời
   */
  static async verifyFace(userId, faceVector) {
    if (!FaceVectorService.isValidVector(faceVector)) {
      throw { status: 400, message: 'Dữ liệu khuôn mặt không hợp lệ' };
    }

    const user = await Employee.findByPk(userId);
    if (!user || !user.faceEncoding || !user.faceEncodingIV) {
      throw { status: 400, message: 'Bạn chưa đăng ký Face ID.' };
    }

    const decryptedString = CryptoService.decrypt(user.faceEncoding, user.faceEncodingIV);
    if (!decryptedString) {
      throw { status: 500, message: 'Lỗi giải mã khuôn mặt' };
    }

    let storedVector;
    try {
      storedVector = JSON.parse(decryptedString);
    } catch (parseErr) {
      throw { status: 500, message: 'Dữ liệu khuôn mặt bị hỏng' };
    }

    // So khớp theo ngưỡng mặc định của FaceVectorService (0.45 hoặc FACE_MATCH_THRESHOLD)
    const isMatch = FaceVectorService.compareFace(faceVector, storedVector);
    if (!isMatch) {
      throw { status: 401, message: 'Khuôn mặt không khớp!' };
    }

    // Cấp verifyToken có hiệu lực 2 phút
    const verifyToken = jwt.sign({ id: userId, verified: true }, JWT_SECRET, { expiresIn: '2m' });
    return { message: 'Khuôn mặt hợp lệ', verifyToken };
  }

  /**
   * Kiểm tra tính hợp lệ của verifyToken trước khi check-in / check-out
   */
  static verifyTemporaryToken(verifyToken, userId) {
    if (!verifyToken) {
      throw { status: 400, message: 'Thiếu token xác minh khuôn mặt' };
    }

    try {
      const decoded = jwt.verify(verifyToken, JWT_SECRET);
      if (decoded.id !== userId || !decoded.verified) {
        throw new Error('Invalid token');
      }
      return decoded;
    } catch (err) {
      throw { status: 401, message: 'Xác minh khuôn mặt thất bại hoặc đã hết hạn. Vui lòng thử lại.' };
    }
  }
}

/**
 * -------------------------------------------------------------
 * 2. Subsystem: Định vị địa lý văn phòng (GPS Geofencing)
 * -------------------------------------------------------------
 */
class GeofenceSubsystem {
  static async validateLocation(user, latitude, longitude) {
    // 1. Kiểm tra cài đặt toàn cục: Cho phép chấm công Remote toàn công ty (áp dụng cho CẢ Check-in VÀ Check-out)
    const gpsReqSetting = await Setting.findByPk('REQUIRE_GPS_ATTENDANCE');
    const rawVal = gpsReqSetting ? String(gpsReqSetting.value).trim().toLowerCase() : 'true';
    if (rawVal === 'false' || rawVal === '0') {
      return { exempted: true, reason: 'GLOBAL_REMOTE_MODE' };
    }

    // 2. Kiểm tra quyền chấm công từ xa riêng lẻ của từng nhân viên
    if (user.allowRemoteAttendance) {
      return { exempted: true, reason: 'USER_REMOTE_EXEMPT' };
    }

    if (latitude === undefined || latitude === null || longitude === undefined || longitude === null) {
      throw { status: 400, message: 'Vui lòng cấp quyền truy cập Vị trí (GPS) để chấm công!' };
    }

    // Lấy cài đặt toạ độ văn phòng từ DB (nếu có) hoặc fallback mặc định
    const latSetting = await Setting.findByPk('OFFICE_LAT');
    const lngSetting = await Setting.findByPk('OFFICE_LNG');
    const radiusSetting = await Setting.findByPk('ALLOWED_RADIUS');

    const officeLat = latSetting ? parseFloat(latSetting.value) : DEFAULT_OFFICE_LAT;
    const officeLng = lngSetting ? parseFloat(lngSetting.value) : DEFAULT_OFFICE_LNG;
    const allowedRadius = radiusSetting ? parseInt(radiusSetting.value) : DEFAULT_ALLOWED_RADIUS;

    const distance = getDistanceFromLatLonInMeters(latitude, longitude, officeLat, officeLng);
    console.log(`[Attendance] User ${user.fullName} distance to office: ${distance}m`);

    if (distance > allowedRadius) {
      throw {
        status: 400,
        message: `Bạn đang ở cách công ty ${Math.round(distance)}m. Vui lòng di chuyển vào khu vực văn phòng! (Cho phép: ${allowedRadius}m)`
      };
    }

    return { distance, allowedRadius };
  }
}

/**
 * -------------------------------------------------------------
 * 3. Subsystem: Giám sát hoạt động Chrome Extension
 * -------------------------------------------------------------
 */
class ExtensionMonitorSubsystem {
  static async validateExtensionActive(userId, userRoles = []) {
    const isAdmin = userRoles.includes('admin');
    if (isAdmin) {
      return { exempted: true };
    }

    // Kiểm tra cấu hình yêu cầu/miễn trừ Extension theo từng nhân viên và vai trò
    const { EmployeeExtensionRequirement, RoleExtensionRequirement, Role } = require('../../models');
    const empReq = await EmployeeExtensionRequirement.findOne({ where: { employeeId: userId } });
    if (empReq && empReq.isRequired === false) {
      return { exempted: true };
    }
    if (!empReq && userRoles.length > 0) {
      const roles = await Role.findAll({ where: { name: userRoles }, attributes: ['id'] });
      if (roles.length > 0) {
        const roleReqs = await RoleExtensionRequirement.findAll({
          where: { roleId: roles.map(r => r.id) }
        });
        if (roleReqs.length > 0 && roleReqs.some(r => r.isRequired === false)) {
          return { exempted: true };
        }
      }
    }

    const OFFLINE_THRESHOLD = 5 * 60 * 1000; // 5 phút
    const heartbeat = await ExtensionHeartbeat.findOne({ where: { employeeId: userId } });

    if (!heartbeat) {
      throw {
        status: 403,
        message: 'Bạn chưa cài Extension HRMS Web Filter! Vui lòng cài đặt extension trên trình duyệt trước khi chấm công.',
        code: 'EXTENSION_NOT_INSTALLED'
      };
    }

    const timeDiff = new Date() - new Date(heartbeat.lastPing);
    if (timeDiff > OFFLINE_THRESHOLD) {
      throw {
        status: 403,
        message: 'Extension HRMS Web Filter không hoạt động! Vui lòng bật extension và đăng nhập trước khi chấm công.',
        code: 'EXTENSION_OFFLINE'
      };
    }

    return { active: true };
  }
}

/**
 * -------------------------------------------------------------
 * 4. Subsystem: Thông báo & Cảnh báo vi phạm (Telegram + Socket.IO)
 * -------------------------------------------------------------
 */
class AttendanceNotifierSubsystem {
  static notifyCheckIn(userId, status, now, image) {
    if (telegramBot && typeof telegramBot.notifyUserAction === 'function') {
      const statusText = status === 'Late' ? '⚠️ Đi trễ' : '✅ Đúng giờ';
      const imgToSend = image || 'https://cdn-icons-png.flaticon.com/512/3592/3592881.png';
      telegramBot.notifyUserAction(
        userId,
        `📍 <b>THÔNG BÁO CHẤM CÔNG (VÀO)</b>\nBạn vừa Check-in bằng khuôn mặt thành công.\n- Trạng thái: ${statusText}\n- Thời gian: ${now.toLocaleTimeString('vi-VN')}`,
        imgToSend
      );
    }
  }

  static notifyCheckOut(userId, now, image) {
    if (telegramBot && typeof telegramBot.notifyUserAction === 'function') {
      const imgToSend = image || 'https://cdn-icons-png.flaticon.com/512/3592/3592878.png';
      telegramBot.notifyUserAction(
        userId,
        `👋 <b>THÔNG BÁO CHẤM CÔNG (RA)</b>\nBạn vừa Check-out ra về thành công.\n- Thời gian: ${now.toLocaleTimeString('vi-VN')}\nChúc bạn nghỉ ngơi vui vẻ!`,
        imgToSend
      );
    }
  }

  static async evaluateAndSendWarnings(userId, now, io) {
    try {
      const todayStrLocal = getVietnamDate(now);
      const [currentYearStr, currentMonthStr] = todayStrLocal.split('-');
      const currentYear = Number(currentYearStr);
      const currentMonth = Number(currentMonthStr);
      const lastDay = new Date(currentYear, currentMonth, 0).getDate();
      const startDate = `${currentYearStr}-${currentMonthStr}-01`;
      const endDate = `${currentYearStr}-${currentMonthStr}-${String(lastDay).padStart(2, '0')}`;

      const [monthStats, approvedExps] = await Promise.all([
        Attendance.findAll({
          where: {
            employeeId: userId,
            date: {
              [Op.between]: [startDate, endDate]
            }
          }
        }),
        AttendanceExplanation.findAll({
          where: {
            employeeId: userId,
            status: 'Approved',
            date: {
              [Op.between]: [startDate, endDate]
            }
          },
          attributes: ['date']
        })
      ]);

      const approvedExpDates = new Set(approvedExps.map((e) => String(e.date)));
      const effectiveStats = monthStats.filter((r) => !approvedExpDates.has(String(r.date)));

      const lateCount = effectiveStats.filter(r => r.status === 'Late').length;
      const absentCount = effectiveStats.filter(r => r.status === 'Absent').length;
      const missingCheckoutCount = effectiveStats.filter(r => r.checkInTime && !r.checkOutTime && r.date < todayStrLocal).length;

      if (lateCount >= 3 || absentCount >= 5 || missingCheckoutCount >= 3) {
        let warningReason = [];
        if (lateCount >= 3) warningReason.push(`Đi trễ ${lateCount} lần`);
        if (absentCount >= 5) warningReason.push(`Vắng mặt ${absentCount} lần`);
        if (missingCheckoutCount >= 3) warningReason.push(`Quên chấm công ra ${missingCheckoutCount} lần`);

        const warningMsg = `Bạn đã ${warningReason.join(' và ')} trong tháng này!`;

        const latestIssue = [...effectiveStats]
          .filter(r => r.status === 'Late' || (r.checkInTime && !r.checkOutTime && r.date < todayStrLocal) || r.status === 'Absent')
          .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];

        const suggestedExplanationType = latestIssue
          ? (latestIssue.status === 'Late' ? 'Late' : 'Missing_Punch')
          : (lateCount > 0 ? 'Late' : 'Missing_Punch');

        // Gửi Realtime Socket
        if (io) {
          io.to(userId.toString()).emit('hrms_attendance_warning', {
            message: warningMsg,
            lateCount,
            absentCount,
            missingCheckoutCount,
            latestViolationDate: latestIssue?.date || todayStrLocal,
            latestCheckInTime: latestIssue?.checkInTime || null,
            latestCheckOutTime: latestIssue?.checkOutTime || null,
            suggestedExplanationType
          });
        }

        // Gửi Telegram Bot
        if (telegramBot && typeof telegramBot.notifyUserAction === 'function') {
          telegramBot.notifyUserAction(
            userId,
            `🚨 <b>CẢNH BÁO VI PHẠM CHẤM CÔNG</b>\n${warningMsg}\nVui lòng chú ý thời gian làm việc để không ảnh hưởng đến đánh giá thi đua!`
          );
        }
      }
    } catch (warnErr) {
      console.error('[AttendanceFacade] Warning check error:', warnErr);
    }
  }
}

/**
 * =============================================================
 * 5. FACADE CLASS: ATTENDANCE FACADE
 * =============================================================
 * Giao diện hợp nhất duy nhất cho Controller gọi đến
 */
class AttendanceFacade {
  /**
   * Facade Method 1: Xác minh khuôn mặt (Face Verification)
   */
  static async verifyFace({ userId, faceVector }) {
    return await FaceBiometricSubsystem.verifyFace(userId, faceVector);
  }

  /**
   * Facade Method 2: Điều phối toàn bộ quy trình Chấm công vào (Check-in)
   */
  static async checkIn({ userId, userRoles = [], verifyToken, latitude, longitude, image, io }) {
    console.log(`[Attendance] Check-in attempt for user ID: ${userId}, Location: ${latitude}, ${longitude}`);

    // Bước 1: Kiểm tra tính hợp lệ của token xác minh sinh trắc học
    FaceBiometricSubsystem.verifyTemporaryToken(verifyToken, userId);

    // Bước 2: Tải thông tin người dùng
    const user = await Employee.findByPk(userId);
    if (!user) {
      throw { status: 404, message: 'Không tìm thấy nhân viên' };
    }

    // Bước 3: Kiểm tra định vị GPS Geofencing
    const geoResult = await GeofenceSubsystem.validateLocation(user, latitude, longitude);

    // Bước 4: Kiểm tra trạng thái hoạt động của Extension
    await ExtensionMonitorSubsystem.validateExtensionActive(userId, userRoles);

    // Bước 5: Kiểm tra tránh trùng lặp chấm công hôm nay (Múi giờ Việt Nam UTC+7)
    const today = getVietnamDate();
    const existingRecord = await Attendance.findOne({
      where: {
        employeeId: userId,
        date: today,
      }
    });

    if (existingRecord && existingRecord.checkInTime) {
      throw {
        status: 400,
        message: 'Bạn đã chấm công vào hôm nay rồi!',
        data: { attendance: existingRecord }
      };
    }

    // Bước 6: Xác định trạng thái đi làm theo giờ cấu hình hệ thống (WORK_START_TIME + LATE_GRACE_MINUTES)
    const [startTimeSetting, graceSetting] = await Promise.all([
      Setting.findByPk('WORK_START_TIME'),
      Setting.findByPk('LATE_GRACE_MINUTES')
    ]);
    const workStartStr = (startTimeSetting && startTimeSetting.value) ? startTimeSetting.value : '08:30';
    const graceMinutes = graceSetting ? (parseInt(graceSetting.value, 10) || 0) : 0;
    const [cfgHour, cfgMin] = workStartStr.split(':').map(v => parseInt(v, 10) || 0);
    const deadlineTotalMinutes = cfgHour * 60 + cfgMin + graceMinutes;

    const now = new Date();
    const vnTimeParts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(now);
    const checkInHour = parseInt(vnTimeParts.find(p => p.type === 'hour')?.value || '0', 10);
    const checkInMinute = parseInt(vnTimeParts.find(p => p.type === 'minute')?.value || '0', 10);
    const actualTotalMinutes = checkInHour * 60 + checkInMinute;

    let status = 'Present';
    if (actualTotalMinutes > deadlineTotalMinutes) {
      status = 'Late';
    }

    // Bước 7: Lưu bản ghi chấm công vào CSDL (nếu hôm nay đã có bản ghi rỗng/Absent thì cập nhật thay vì tạo trùng)
    const checkInNote = geoResult?.exempted
      ? 'Chấm công từ xa (Remote - Face ID)'
      : 'Chấm công tại văn phòng (Face ID + GPS)';

    let attendance;
    if (existingRecord) {
      attendance = await existingRecord.update({
        checkInTime: now,
        status: status,
        notes: checkInNote,
      });
    } else {
      attendance = await Attendance.create({
        employeeId: userId,
        date: today,
        checkInTime: now,
        status: status,
        notes: checkInNote,
      });
    }

    console.log(`[Attendance] ✅ Check-in successful for ${user.fullName} at ${now.toLocaleTimeString()}`);

    // Bước 8: Gửi thông báo Telegram
    AttendanceNotifierSubsystem.notifyCheckIn(userId, status, now, image);

    // Bước 9: Kiểm tra và phát cảnh báo vi phạm tháng (Realtime Socket + Telegram)
    await AttendanceNotifierSubsystem.evaluateAndSendWarnings(userId, now, io);

    return {
      message: 'Chấm công vào thành công!',
      attendance: {
        id: attendance.id,
        date: attendance.date,
        checkInTime: attendance.checkInTime,
        status: attendance.status,
      }
    };
  }

  /**
   * Facade Method 3: Điều phối quy trình Chấm công ra (Check-out)
   */
  static async checkOut({ userId, verifyToken, latitude, longitude, image }) {
    console.log(`[Attendance] Check-out attempt for user ID: ${userId}, Location: ${latitude}, ${longitude}`);

    // Bước 1: Kiểm tra tính hợp lệ của token xác minh sinh trắc học
    FaceBiometricSubsystem.verifyTemporaryToken(verifyToken, userId);

    // Bước 2: Tải thông tin người dùng
    const user = await Employee.findByPk(userId);
    if (!user) {
      throw { status: 400, message: 'Không tìm thấy người dùng' };
    }

    // Bước 3: Kiểm tra định vị GPS Geofencing
    await GeofenceSubsystem.validateLocation(user, latitude, longitude);

    // Bước 4: Kiểm tra bản ghi chấm công hợp lệ hôm nay (Múi giờ Việt Nam UTC+7)
    const today = getVietnamDate();
    const attendance = await Attendance.findOne({
      where: {
        employeeId: userId,
        date: today,
      }
    });

    if (!attendance || !attendance.checkInTime) {
      throw { status: 400, message: 'Bạn chưa chấm công vào hôm nay!' };
    }

    if (attendance.checkOutTime) {
      throw { status: 400, message: 'Bạn đã chấm công ra hôm nay rồi!' };
    }

    // Bước 5: Cập nhật giờ ra và lưu DB
    const now = new Date();
    attendance.checkOutTime = now;
    await attendance.save();

    console.log(`[Attendance] ✅ Check-out successful for ${user.fullName} at ${now.toLocaleTimeString()}`);

    // Bước 6: Gửi thông báo Telegram
    AttendanceNotifierSubsystem.notifyCheckOut(userId, now, image);

    return {
      message: 'Chấm công ra thành công!',
      attendance: {
        id: attendance.id,
        date: attendance.date,
        checkInTime: attendance.checkInTime,
        checkOutTime: attendance.checkOutTime,
        status: attendance.status,
      }
    };
  }
}

module.exports = {
  AttendanceFacade,
  FaceBiometricSubsystem,
  GeofenceSubsystem,
  ExtensionMonitorSubsystem,
  AttendanceNotifierSubsystem,
};
