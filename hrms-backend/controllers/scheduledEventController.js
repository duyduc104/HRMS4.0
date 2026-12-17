// Controller quản lý lịch trình sự kiện, gửi email tự động và đặt lịch họp Google Meet
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Op, fn, col, literal } = require('sequelize');
const { Employee, ScheduledEvent, Attendance } = require('../models');
const { getVietnamDate } = require('../utils/dateUtils');

const ATTACHMENTS_DIR = path.resolve(__dirname, '../public/uploads/attachments');
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_TITLE_LENGTH = 255;
const MAX_EVENTS_LIMIT = 500;
const LATE_WARNING_THRESHOLD = 3;

const isValidUuid = (value) => typeof value === 'string' && UUID_REGEX.test(value.trim());

const isValidHttpUrl = (url) => {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
};

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const getUserScope = (user) => {
  const roles = new Set();
  if (user?.role) roles.add(String(user.role).toLowerCase().replace(/\s+/g, '_'));
  if (Array.isArray(user?.roles)) {
    for (const r of user.roles) {
      const name = typeof r === 'string' ? r : r?.name;
      if (name) roles.add(String(name).toLowerCase().replace(/\s+/g, '_'));
    }
  }
  const isAdminOrHR = roles.has('admin') || roles.has('hr_manager');
  const isDeptManager = roles.has('department_manager');
  return { roles, isAdminOrHR, isDeptManager };
};

// Kiểm tra tệp đính kèm an toàn (chặn Path Traversal, chỉ nhận file trong public/uploads/attachments)
function sanitizeEmailAttachments(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  const safeList = [];
  for (const item of attachments) {
    if (!item || typeof item !== 'object') continue;
    let rawPath = item.path || '';
    if (!rawPath && typeof item.url === 'string' && item.url.startsWith('/uploads/attachments/')) {
      rawPath = path.join(ATTACHMENTS_DIR, path.basename(item.url));
    }
    if (!rawPath || typeof rawPath !== 'string') continue;

    const resolved = path.resolve(rawPath);
    if (!resolved.startsWith(ATTACHMENTS_DIR + path.sep)) {
      throw new Error('Đường dẫn tệp đính kèm không hợp lệ (chỉ chấp nhận file đã tải lên hệ thống).');
    }
    if (!fs.existsSync(resolved)) {
      throw new Error(`Tệp đính kèm không tồn tại: ${path.basename(resolved)}`);
    }
    safeList.push({
      filename: path.basename(String(item.filename || path.basename(resolved))),
      path: resolved
    });
  }
  return safeList;
}

// Giải phân danh sách người nhận ('ALL', 'DEPT:<tên>', hoặc email lẻ) — kiểm tra quyền chặt & KHÔNG N+1
async function resolveRecipients(toInput, reqUser) {
  const { isAdminOrHR, isDeptManager } = getUserScope(reqUser);
  const rawTargets = Array.isArray(toInput)
    ? toInput.map((s) => String(s || '').trim()).filter(Boolean)
    : String(toInput || '').split(',').map((s) => s.trim()).filter(Boolean);

  let includeAll = false;
  const targetDepts = new Set();
  const directEmails = new Set();

  for (const target of rawTargets) {
    if (target === 'ALL') {
      if (!isAdminOrHR) {
        return { errorStatus: 403, errorMessage: 'Chỉ Admin hoặc HR Manager mới được gửi hàng loạt tới toàn công ty (ALL).' };
      }
      includeAll = true;
    } else if (target.startsWith('DEPT:')) {
      const deptName = target.substring(5).trim();
      if (!deptName) continue;
      if (!isAdminOrHR && !(isDeptManager && reqUser.department && reqUser.department === deptName)) {
        return { errorStatus: 403, errorMessage: 'Bạn không có quyền gửi hàng loạt tới phòng ban này.' };
      }
      targetDepts.add(deptName);
    } else if (EMAIL_REGEX.test(target)) {
      directEmails.add(target.toLowerCase());
    }
  }

  const finalEmails = new Set();
  const finalUserIds = new Set();

  if (includeAll) {
    const allEmps = await Employee.findAll({
      where: { isDeleted: false },
      attributes: ['id', 'email']
    });
    for (const e of allEmps) {
      if (e.email) finalEmails.add(e.email.trim());
      finalUserIds.add(e.id);
    }
  } else {
    const queries = [];
    if (targetDepts.size > 0) {
      queries.push(
        Employee.findAll({
          where: { department: { [Op.in]: Array.from(targetDepts) }, isDeleted: false },
          attributes: ['id', 'email']
        })
      );
    }
    if (directEmails.size > 0) {
      queries.push(
        Employee.findAll({
          where: { email: { [Op.in]: Array.from(directEmails) }, isDeleted: false },
          attributes: ['id', 'email']
        })
      );
    }

    const queryResults = await Promise.all(queries);
    for (const list of queryResults) {
      for (const e of list) {
        if (e.email) finalEmails.add(e.email.trim());
        finalUserIds.add(e.id);
      }
    }

    // Giữ lại các email ngoài hệ thống (nếu là khách mời bên ngoài)
    for (const email of directEmails) {
      const existsInSet = Array.from(finalEmails).some((em) => em.toLowerCase() === email);
      if (!existsInSet) finalEmails.add(email);
    }
  }

  return {
    emails: Array.from(finalEmails),
    userIds: Array.from(finalUserIds)
  };
}

// Quét đi muộn >= 3 lần/tháng cho danh sách email người tham gia bằng 1 query SQL GROUP BY + HAVING (triệt tiêu N+1)
async function checkAttendeeLateStatus(emailList) {
  const cleanEmails = (Array.isArray(emailList) ? emailList : String(emailList || '').split(','))
    .map((e) => String(e || '').trim())
    .filter(Boolean);
  if (cleanEmails.length === 0) return [];

  const todayVN = getVietnamDate();
  const [yearStr, monthStr] = todayVN.split('-');
  const month = Number(monthStr);
  const lastDay = new Date(Number(yearStr), month, 0).getDate();
  const startOfMonth = `${yearStr}-${monthStr}-01`;
  const endOfMonth = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`;

  const rows = await Attendance.findAll({
    where: {
      status: 'Late',
      date: { [Op.between]: [startOfMonth, endOfMonth] }
    },
    include: [{
      model: Employee,
      as: 'employee',
      where: {
        email: { [Op.in]: cleanEmails.slice(0, 1000) },
        isDeleted: false
      },
      attributes: ['id', 'fullName', 'email'],
      required: true
    }],
    attributes: [
      'employeeId',
      [fn('COUNT', col('Attendance.id')), 'lateCount']
    ],
    group: ['Attendance.employeeId', 'employee.id', 'employee.fullName', 'employee.email'],
    having: literal(`COUNT([Attendance].[id]) >= ${LATE_WARNING_THRESHOLD}`),
    raw: true,
    nest: true
  });

  return rows.map((r) => ({
    employeeId: r.employee.id,
    employeeName: r.employee.fullName,
    email: r.employee.email,
    lateCount: parseInt(r.lateCount, 10) || 0,
    month
  }));
}

// Smart Event: gom tạo toàn bộ email nhắc đi muộn bằng 1 lệnh bulkCreate (không N+1 + escapeHtml)
async function triggerLateAttendeeReminders(creatorId, emailList) {
  try {
    const lateWarnings = await checkAttendeeLateStatus(emailList);
    if (lateWarnings.length === 0) return;

    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    const now = new Date();

    const reminderRows = lateWarnings.map((w) => {
      const safeName = escapeHtml(w.employeeName);
      return {
        creatorId,
        title: `[AI Nhắc nhở] Tình trạng đi muộn - ${w.employeeName}`,
        type: 'EMAIL',
        scheduledAt: now,
        status: 'PENDING',
        payload: {
          to: w.email,
          subject: `⏰ Nhắc nhở: Bạn đã đi muộn ${w.lateCount} lần trong tháng ${w.month}`,
          body: `<div style="font-family: Arial; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #f59e0b;">⏰ Nhắc nhở chấm công</h2>
            <p>Xin chào <b>${safeName}</b>,</p>
            <p>Hệ thống ghi nhận bạn đã đi muộn <b style="color: #ef4444;">${w.lateCount} lần</b> trong tháng ${w.month}.</p>
            <p>Vui lòng:</p>
            <ul>
              <li>Chú ý giờ giấc làm việc (trước 8:30 sáng)</li>
              <li>Nộp đơn giải trình nếu chưa: <a href="${frontendUrl}/leave?tab=my-explanation">Viết giải trình</a></li>
            </ul>
            <p style="color: #71717a; font-size: 13px;">Email này được gửi tự động bởi AI HRMS khi phát hiện bạn được mời vào một sự kiện.</p>
          </div>`
        }
      };
    });

    await ScheduledEvent.bulkCreate(reminderRows);
    console.log(`[Smart Event] AI đã tạo ${reminderRows.length} email nhắc nhở đi muộn`);
  } catch (lateErr) {
    console.error('[Smart Event] Lỗi khi quét dữ liệu đi muộn:', lateErr);
  }
}

// === 1. Lấy danh sách sự kiện lịch họp / email theo khoảng thời gian & quyền hạn ===
// GET /api/events
exports.getEvents = async (req, res) => {
  try {
    const { start, end } = req.query;
    let whereClause = {
      title: {
        [Op.notLike]: '[[]Invite] %'
      }
    };

    if (start && end) {
      const startDate = new Date(start);
      const endDate = new Date(end);
      if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
        return res.status(400).json({ message: 'Khoảng thời gian start/end không hợp lệ' });
      }
      whereClause.scheduledAt = { [Op.between]: [startDate, endDate] };
    }

    const { isAdminOrHR } = getUserScope(req.user);
    let userEmailLower = null;

    if (!isAdminOrHR) {
      const emp = await Employee.findByPk(req.user.id, { attributes: ['email'] });
      const userEmail = emp?.email ? emp.email.trim() : null;
      userEmailLower = userEmail ? userEmail.toLowerCase() : null;

      const userConditions = [{ creatorId: req.user.id }];
      if (userEmail) {
        userConditions.push({ payload: { [Op.like]: `%${userEmail}%` } });
      }

      whereClause = {
        [Op.and]: [
          whereClause,
          { [Op.or]: userConditions }
        ]
      };
    }

    const events = await ScheduledEvent.findAll({
      where: whereClause,
      include: [{ model: Employee, as: 'creator', attributes: ['id', 'fullName', 'username'] }],
      order: [['scheduledAt', 'ASC']],
      limit: MAX_EVENTS_LIMIT
    });

    // Lọc chính xác lại email (tránh LIKE khớp nhầm chuỗi con, VD 'an@co.com' khớp 'lan@co.com')
    const filteredEvents = isAdminOrHR
      ? events
      : events.filter((ev) => {
          if (String(ev.creatorId) === String(req.user.id)) return true;
          if (!userEmailLower || !ev.payload?.to) return false;
          const recipients = String(ev.payload.to)
            .split(',')
            .map((e) => e.trim().toLowerCase());
          return recipients.includes(userEmailLower);
        });

    return res.json(filteredEvents);
  } catch (error) {
    console.error('[ScheduledEvent getEvents]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// === 2. Lên lịch hẹn giờ gửi email tự động ===
// POST /api/events/email
exports.scheduleEmail = async (req, res) => {
  try {
    const { title, scheduledAt, to, subject, body, attachments } = req.body;

    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    const cleanSubject = typeof subject === 'string' ? subject.trim() : '';
    const cleanBody = typeof body === 'string' ? body.trim() : '';
    if (!cleanTitle || !scheduledAt || !to || !cleanSubject || !cleanBody) {
      return res.status(400).json({ message: 'Vui lòng cung cấp đủ thông tin: title, scheduledAt, to, subject, body' });
    }
    if (cleanTitle.length > MAX_TITLE_LENGTH) {
      return res.status(400).json({ message: `Tiêu đề không được vượt quá ${MAX_TITLE_LENGTH} ký tự` });
    }

    const scheduledDate = new Date(scheduledAt);
    if (isNaN(scheduledDate.getTime())) {
      return res.status(400).json({ message: 'Thời điểm scheduledAt không hợp lệ' });
    }

    let safeAttachments = [];
    try {
      safeAttachments = sanitizeEmailAttachments(attachments);
    } catch (attErr) {
      return res.status(400).json({ message: attErr.message });
    }

    const resolved = await resolveRecipients(to, req.user);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({ message: resolved.errorMessage });
    }
    if (resolved.emails.length === 0) {
      return res.status(400).json({ message: 'Không tìm thấy email người nhận hợp lệ' });
    }

    const event = await ScheduledEvent.create({
      creatorId: req.user.id,
      title: cleanTitle,
      type: 'EMAIL',
      scheduledAt: scheduledDate,
      status: 'PENDING',
      payload: {
        to: resolved.emails.join(', '),
        subject: cleanSubject,
        body: cleanBody,
        attachments: safeAttachments
      }
    });

    await triggerLateAttendeeReminders(req.user.id, resolved.emails);

    return res.status(201).json({ message: 'Đã lên lịch gửi email thành công', event });
  } catch (error) {
    console.error('[ScheduledEvent scheduleEmail]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// === 3. Cập nhật thông tin sự kiện đang PENDING (chống race condition với Cron Job) ===
// PUT /api/events/:id
exports.updateEvent = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({ message: 'Mã sự kiện không đúng định dạng UUID' });
    }

    const { title, scheduledAt, to, subject, body, meetLink } = req.body;

    const event = await ScheduledEvent.findByPk(id.trim());
    if (!event) {
      return res.status(404).json({ message: 'Không tìm thấy sự kiện' });
    }

    const { isAdminOrHR } = getUserScope(req.user);
    if (!isAdminOrHR && String(event.creatorId) !== String(req.user.id)) {
      return res.status(403).json({ message: 'Không có quyền sửa sự kiện này' });
    }

    let nextTitle = event.title;
    if (title !== undefined) {
      const trimmed = typeof title === 'string' ? title.trim() : '';
      if (!trimmed || trimmed.length > MAX_TITLE_LENGTH) {
        return res.status(400).json({ message: `Tiêu đề không hợp lệ (1-${MAX_TITLE_LENGTH} ký tự)` });
      }
      nextTitle = trimmed;
    }

    let nextScheduledAt = event.scheduledAt;
    if (scheduledAt !== undefined) {
      const parsedDate = new Date(scheduledAt);
      if (isNaN(parsedDate.getTime())) {
        return res.status(400).json({ message: 'Thời điểm scheduledAt không hợp lệ' });
      }
      nextScheduledAt = parsedDate;
    }

    let nextMeetLink = event.meetLink;
    if (meetLink !== undefined && meetLink !== null && meetLink !== '') {
      if (!isValidHttpUrl(meetLink)) {
        return res.status(400).json({ message: 'Đường dẫn cuộc họp (meetLink) phải là URL http/https hợp lệ' });
      }
      nextMeetLink = meetLink.trim();
    }

    let nextTo = event.payload?.to;
    if (to !== undefined) {
      const resolved = await resolveRecipients(to, req.user);
      if (resolved.errorStatus) {
        return res.status(resolved.errorStatus).json({ message: resolved.errorMessage });
      }
      if (resolved.emails.length === 0) {
        return res.status(400).json({ message: 'Không tìm thấy email người nhận hợp lệ' });
      }
      nextTo = resolved.emails.join(', ');
    }

    // Cập nhật nguyên tử chỉ khi status vẫn là PENDING (chống race condition với Cron Job)
    const [updatedCount] = await ScheduledEvent.update(
      {
        title: nextTitle,
        scheduledAt: nextScheduledAt,
        meetLink: nextMeetLink,
        payload: {
          ...(event.payload || {}),
          to: nextTo,
          subject: subject !== undefined ? String(subject).trim() : event.payload?.subject,
          body: body !== undefined ? String(body).trim() : event.payload?.body
        }
      },
      {
        where: {
          id: event.id,
          status: 'PENDING'
        }
      }
    );

    if (updatedCount === 0) {
      return res.status(400).json({ message: 'Sự kiện đang được hệ thống xử lý gửi hoặc đã hoàn thành, không thể chỉnh sửa lúc này!' });
    }

    return res.json({ message: 'Đã cập nhật sự kiện thành công' });
  } catch (error) {
    console.error('[ScheduledEvent updateEvent]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// === 4. Xóa sự kiện đã lên lịch theo ID ===
// DELETE /api/events/:id
exports.deleteEvent = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({ message: 'Mã sự kiện không đúng định dạng UUID' });
    }

    const event = await ScheduledEvent.findByPk(id.trim());
    if (!event) {
      return res.status(404).json({ message: 'Không tìm thấy sự kiện' });
    }

    const { isAdminOrHR } = getUserScope(req.user);
    if (!isAdminOrHR && String(event.creatorId) !== String(req.user.id)) {
      return res.status(403).json({ message: 'Không có quyền xóa sự kiện này' });
    }

    if (event.status === 'PROCESSING') {
      return res.status(400).json({ message: 'Sự kiện đang được hệ thống xử lý gửi, không thể xóa lúc này!' });
    }

    await event.destroy();
    return res.json({ message: 'Đã xóa sự kiện thành công' });
  } catch (error) {
    console.error('[ScheduledEvent deleteEvent]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};

// === 5. Tạo lịch họp + Google Meet qua Google Calendar API + thông báo Realtime Socket ===
// POST /api/events/meeting
exports.scheduleMeeting = async (req, res) => {
  try {
    const { title, scheduledAt, endAt, to, body } = req.body;
    let { meetLink } = req.body;

    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    if (!cleanTitle || !scheduledAt || !to) {
      return res.status(400).json({ message: 'Vui lòng cung cấp đủ thông tin: title, scheduledAt, to' });
    }
    if (cleanTitle.length > MAX_TITLE_LENGTH) {
      return res.status(400).json({ message: `Tiêu đề cuộc họp không được vượt quá ${MAX_TITLE_LENGTH} ký tự` });
    }

    const startDate = new Date(scheduledAt);
    if (isNaN(startDate.getTime())) {
      return res.status(400).json({ message: 'Thời gian bắt đầu (scheduledAt) không hợp lệ' });
    }

    let endDate = null;
    if (endAt !== undefined && endAt !== null && endAt !== '') {
      endDate = new Date(endAt);
      if (isNaN(endDate.getTime())) {
        return res.status(400).json({ message: 'Thời gian kết thúc (endAt) không hợp lệ' });
      }
      if (endDate <= startDate) {
        return res.status(400).json({ message: 'Thời gian kết thúc phải lớn hơn thời gian bắt đầu' });
      }
    }

    if (meetLink !== undefined && meetLink !== null && meetLink !== '') {
      if (!isValidHttpUrl(meetLink)) {
        return res.status(400).json({ message: 'Đường dẫn cuộc họp (meetLink) phải là URL http/https hợp lệ' });
      }
      meetLink = meetLink.trim();
    } else {
      meetLink = null;
    }

    // Kiểm tra quyền gửi ALL / DEPT:<name> & giải phân người nhận không N+1
    const resolved = await resolveRecipients(to, req.user);
    if (resolved.errorStatus) {
      return res.status(resolved.errorStatus).json({ message: resolved.errorMessage });
    }
    const finalRecipients = resolved.emails;
    const userIds = resolved.userIds;

    if (finalRecipients.length === 0) {
      return res.status(400).json({ message: 'Không tìm thấy người nhận hợp lệ' });
    }

    if (!meetLink) {
      const googleCalendarController = require('./googleCalendarController');
      const { google } = require('googleapis');
      const authClient = await googleCalendarController.getAuthenticatedClient(req.user.id);

      if (!authClient) {
        return res.status(400).json({
          message: 'GOOGLE_AUTH_REQUIRED',
          error: 'Vui lòng liên kết tài khoản Google Calendar trước khi tạo lịch họp.'
        });
      }

      const calendar = google.calendar({ version: 'v3', auth: authClient });
      const eventDetails = {
        summary: cleanTitle,
        description: typeof body === 'string' ? body.trim() : '',
        start: { dateTime: startDate.toISOString() },
        end: { dateTime: (endDate || new Date(startDate.getTime() + 60 * 60 * 1000)).toISOString() },
        attendees: finalRecipients.map((email) => ({ email })),
        conferenceData: {
          createRequest: {
            requestId: crypto.randomUUID(),
            conferenceSolutionKey: { type: 'hangoutsMeet' }
          }
        }
      };

      try {
        const resGcal = await calendar.events.insert({
          calendarId: 'primary',
          resource: eventDetails,
          conferenceDataVersion: 1
        });
        meetLink = resGcal.data.hangoutLink || null;
      } catch (err) {
        console.error('Google Calendar API Error:', err);
        if (err.message && err.message.includes('invalid_grant')) {
          return res.status(400).json({
            message: 'GOOGLE_AUTH_REQUIRED',
            error: 'Tài khoản Google Calendar đã hết hạn hoặc bị thu hồi quyền. Vui lòng liên kết lại trong cài đặt.'
          });
        }
        return res.status(500).json({ message: 'Lỗi khi tạo phòng họp Google Meet, vui lòng thử lại sau.' });
      }
    }

    const meetingEvent = await ScheduledEvent.create({
      creatorId: req.user.id,
      title: cleanTitle,
      type: 'MEETING',
      scheduledAt: startDate,
      endAt: endDate,
      meetLink,
      status: 'PENDING',
      payload: { to: finalRecipients.join(', ') }
    });

    await triggerLateAttendeeReminders(req.user.id, finalRecipients);

    const io = req.app.get('io');
    if (io) {
      const formattedTime = startDate.toLocaleString('vi-VN');
      for (const uid of userIds) {
        io.to(String(uid)).emit('new_notification', {
          title: `Mời họp: ${cleanTitle}`,
          message: `Lịch họp lúc ${formattedTime}`,
          type: 'MEETING',
          link: meetLink || '/events'
        });
      }
    }

    return res.status(201).json({ message: 'Đã tạo lịch họp và gửi thông báo thành công', event: meetingEvent });
  } catch (error) {
    console.error('[ScheduledEvent scheduleMeeting]', error);
    return res.status(500).json({ message: 'Lỗi server' });
  }
};
