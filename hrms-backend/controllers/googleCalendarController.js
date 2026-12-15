const crypto = require('crypto');
const { google } = require('googleapis');
const jwt = require('jsonwebtoken');
const { Employee } = require('../models');
const redisClient = require('../config/redisClient');
const CryptoService = require('../services/cryptoService');

const REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || 'http://localhost:5000/api/events/google/callback';
const OAUTH_STATE_SECRET = process.env.JWT_SECRET || 'secret_key';
const OAUTH_STATE_TTL_SEC = 600; // 10 phút
const ENCRYPTED_TOKEN_PREFIX = 'enc:';

const isGoogleOAuthConfigured = () =>
  Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

const createOAuth2Client = () =>
  new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    REDIRECT_URI
  );

const encryptRefreshToken = (plainToken) => {
  const { iv, encryptedData } = CryptoService.encrypt(String(plainToken));
  return `${ENCRYPTED_TOKEN_PREFIX}${iv}:${encryptedData}`;
};

const decryptRefreshToken = (storedValue) => {
  if (!storedValue || typeof storedValue !== 'string') return null;
  if (!storedValue.startsWith(ENCRYPTED_TOKEN_PREFIX)) {
    // Tương thích ngược với các token plaintext đã lưu trước đây
    return storedValue;
  }
  const rest = storedValue.slice(ENCRYPTED_TOKEN_PREFIX.length);
  const sepIdx = rest.indexOf(':');
  if (sepIdx === -1) return null;
  const iv = rest.slice(0, sepIdx);
  const encryptedData = rest.slice(sepIdx + 1);
  return CryptoService.decrypt(encryptedData, iv);
};

const renderPopupHtml = (title, message, autoClose = true) => `
<!DOCTYPE html>
<html lang="vi">
  <head>
    <meta charset="UTF-8" />
    <title>${title}</title>
  </head>
  <body style="font-family: Arial, sans-serif; padding: 24px; line-height: 1.5;">
    <h2>${title}</h2>
    <p>${message}</p>
    ${autoClose ? '<script>setTimeout(() => { window.close(); }, 3000);</script>' : ''}
  </body>
</html>
`;

// Tạo URL xác thực OAuth2 cho người dùng chuyển hướng sang Google đăng nhập và cấp quyền Calendar
exports.getAuthUrl = async (req, res) => {
  try {
    if (!isGoogleOAuthConfigured()) {
      return res.status(503).json({ message: 'Tính năng Google Calendar chưa được cấu hình trên máy chủ.' });
    }

    const scopes = ['https://www.googleapis.com/auth/calendar.events'];
    const jti = crypto.randomUUID();

    if (redisClient?.isReady) {
      try {
        await redisClient.setEx(`oauth:google_state:${jti}`, OAUTH_STATE_TTL_SEC, String(req.user.id));
      } catch (redisErr) {
        console.warn('[GoogleCalendar] Redis state write failed:', redisErr.message);
      }
    }

    const signedState = jwt.sign(
      { userId: req.user.id, purpose: 'google_calendar_oauth', jti },
      OAUTH_STATE_SECRET,
      { expiresIn: '10m' }
    );

    const oauth2Client = createOAuth2Client();
    const url = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: scopes,
      prompt: 'consent', // Để luôn lấy được refresh_token
      state: signedState
    });

    return res.json({ url });
  } catch (error) {
    console.error('[GoogleCalendar getAuthUrl]', error);
    return res.status(500).json({ message: 'Lỗi tạo đường dẫn xác thực Google Calendar' });
  }
};

// Tiếp nhận callback từ Google OAuth2, xác thực state JWT + one-time jti, mã hóa và lưu refresh_token vào Employee
exports.googleCallback = async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  try {
    if (!isGoogleOAuthConfigured()) {
      return res
        .status(503)
        .send(renderPopupHtml('Chưa cấu hình Google Calendar', 'Máy chủ chưa cấu hình Google OAuth2. Vui lòng liên hệ quản trị viên.', false));
    }

    const { code, state, error: oauthError } = req.query;

    // Xử lý trường hợp người dùng bấm Từ chối / Hủy trên màn hình Google Consent
    if (oauthError) {
      return res
        .status(400)
        .send(renderPopupHtml('Đã hủy liên kết Google Calendar', 'Bạn đã từ chối cấp quyền hoặc hủy quá trình liên kết. Cửa sổ sẽ tự đóng sau vài giây.', true));
    }

    if (!code || !state) {
      return res
        .status(400)
        .send(renderPopupHtml('Liên kết không hợp lệ', 'Thiếu mã xác thực (code) hoặc trạng thái (state). Vui lòng thử lại từ HRMS.', false));
    }

    let userId;
    let stateJti;
    try {
      const decoded = jwt.verify(String(state), OAUTH_STATE_SECRET);
      if (!decoded || decoded.purpose !== 'google_calendar_oauth' || !decoded.userId) {
        return res
          .status(400)
          .send(renderPopupHtml('Trạng thái xác thực không hợp lệ', 'Phiên liên kết không hợp lệ. Vui lòng thử lại từ HRMS.', false));
      }
      userId = decoded.userId;
      stateJti = decoded.jti;
    } catch {
      return res
        .status(400)
        .send(renderPopupHtml('Phiên liên kết đã hết hạn', 'Phiên liên kết Google Calendar đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.', false));
    }

    // Chống replay OAuth state bằng one-time jti trong Redis (nếu Redis sẵn sàng)
    if (stateJti && redisClient?.isReady) {
      try {
        const stateKey = `oauth:google_state:${stateJti}`;
        const expectedUserId = await redisClient.get(stateKey);
        if (!expectedUserId || expectedUserId !== String(userId)) {
          return res
            .status(400)
            .send(renderPopupHtml('Phiên liên kết đã được sử dụng', 'Liên kết xác thực này đã được dùng hoặc đã hết hạn. Vui lòng thử lại từ HRMS.', false));
        }
        await redisClient.del(stateKey);
      } catch (redisErr) {
        console.warn('[GoogleCalendar] Redis state verify failed:', redisErr.message);
      }
    }

    const oauth2Client = createOAuth2Client();
    const { tokens } = await oauth2Client.getToken(String(code));

    if (!tokens || !tokens.refresh_token) {
      const existingEmp = await Employee.findByPk(userId, { attributes: ['id', 'googleRefreshToken'] });
      if (!existingEmp || !existingEmp.googleRefreshToken) {
        return res
          .status(400)
          .send(renderPopupHtml('Chưa nhận được quyền truy cập dài hạn', 'Google chưa cấp refresh token. Vui lòng thu hồi quyền ứng dụng trong Google Account và thử liên kết lại.', false));
      }
    } else {
      const encryptedToken = encryptRefreshToken(tokens.refresh_token);
      await Employee.update(
        { googleRefreshToken: encryptedToken },
        { where: { id: userId } }
      );
    }

    return res.send(
      renderPopupHtml(
        'Liên kết Google Calendar thành công!',
        'Bạn có thể đóng cửa sổ này và tiếp tục tạo lịch họp trên HRMS.',
        true
      )
    );
  } catch (error) {
    console.error('[GoogleCalendar googleCallback]', error);
    return res
      .status(500)
      .send(renderPopupHtml('Lỗi liên kết Google Calendar', 'Đã xảy ra lỗi trong quá trình xác thực với Google. Vui lòng thử lại sau.', false));
  }
};

// Tạo Google OAuth2 client đã xác thực từ refresh_token của nhân viên (tự giải mã AES-256 & tương thích token cũ)
exports.getAuthenticatedClient = async (userId) => {
  if (!userId || !isGoogleOAuthConfigured()) return null;

  const emp = await Employee.findByPk(userId, {
    attributes: ['id', 'googleRefreshToken', 'isDeleted', 'status']
  });
  if (!emp || emp.isDeleted || emp.status === 'resigned' || emp.status === 'inactive' || !emp.googleRefreshToken) {
    return null;
  }

  const plainRefreshToken = decryptRefreshToken(emp.googleRefreshToken);
  if (!plainRefreshToken) return null;

  const client = createOAuth2Client();
  client.setCredentials({ refresh_token: plainRefreshToken });

  // Tự động lưu lại nếu Google xoay vòng (rotate) cấp refresh_token mới
  client.on('tokens', (newTokens) => {
    if (newTokens && newTokens.refresh_token) {
      const encrypted = encryptRefreshToken(newTokens.refresh_token);
      Employee.update(
        { googleRefreshToken: encrypted },
        { where: { id: userId } }
      ).catch((err) => {
        console.error('[GoogleCalendar] Failed to persist rotated refresh_token:', err.message);
      });
    }
  });

  return client;
};
