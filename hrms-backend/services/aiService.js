const { GoogleGenAI } = require('@google/genai');
const { Leave, Payroll, Employee, Attendance, AttendanceExplanation, ScheduledEvent, PolicyDocument, Document } = require('../models');
const { Op } = require('sequelize');
const axios = require('axios');
const Parser = require('rss-parser');
const { getVietnamDate } = require('../utils/dateUtils');
const { calculateLeaveDays } = require('../utils/leaveUtils');

// Configure Google GenAI only if key exists
const apiKey = process.env.GEMINI_API_KEY;
// Lấy tên model từ cấu hình (.env), mặc định dùng gemini-1.5-flash (an toàn hơn cho quota free) hoặc gemini-2.5-flash tùy bạn cấu hình.
const AI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

let ai;
if (apiKey) {
  ai = new GoogleGenAI({ apiKey });
}

// Service tich hop tri tue nhan tao Google Gemini AI Agent, Function Calling va ChatOps
// Giai thich code khong thuan:
// - Su dung SDK @google/genai khoi tao model gemini-2.5-flash ho tro multi-turn chat va function calling.
// - Khai bao hon 15 Function Declarations cho phep AI tu dong quyet dinh goi tool nghiep vu (truy van cham cong, nghi phep, bang luong, tao lich hop Meet, gui mail).
// - ChatOps: AI tra ve block markdown ```chatops chua JSON de Frontend tu dong render Form xin nghi phep hoac ve bieu do dong (bar, line, pie chart).
// - Co che kiem soat quyen han chat che: Nhan vien binh thuong bi chan truy cap so lieu luong hoac cham cong phong ban qua cac tool manager_.

// Cache tin tuc
let cachedNews = [];
let lastNewsFetch = 0;

// Ham nay dung de cao du lieu tin tuc moi nhat tu RSS VnExpress va luu cache trong bo nho RAM 10 phut
async function getNews() {
  const now = Date.now();
  if (cachedNews.length > 0 && (now - lastNewsFetch) < 10 * 60 * 1000) {
    return cachedNews;
  }
  try {
    const parser = new Parser();
    const feed = await parser.parseURL('https://vnexpress.net/rss/tin-moi-nhat.rss');
    cachedNews = feed.items.slice(0, 10).map(i => ({ title: i.title, link: i.link, content: i.contentSnippet }));
    lastNewsFetch = now;
    return cachedNews;
  } catch (e) {
    console.error('Lỗi khi cào tin tức:', e);
    return { error: 'Không thể lấy tin tức' };
  }
}

// Ham nay dung de goi API OpenWeatherMap lay thong tin nhiet do va thoi tiet theo ten thanh pho
async function getWeather(city) {
  const API_KEY = process.env.WEATHER_API_KEY;
  if (!API_KEY) return { error: 'Vui lòng cấu hình WEATHER_API_KEY trong file .env' };
  try {
    const res = await axios.get(`http://api.openweathermap.org/data/2.5/weather?q=${city}&appid=${API_KEY}&units=metric&lang=vi`);
    return {
      name: res.data.name,
      temp: res.data.main.temp,
      description: res.data.weather[0].description
    };
  } catch (e) {
    return { error: 'Không lấy được dữ liệu thời tiết lúc này.' };
  }
}

// Sinh danh sach cac thang theo thu tu thoi gian tang dan (ho tro 1 thang cu the hoac N thang truoc/gan nhat)
function buildMonthBuckets({ months = 6, includeCurrentMonth = true, specificMonth, specificYear } = {}) {
  const todayVN = getVietnamDate();
  const [curY, curM] = todayVN.split('-').map(Number);

  if (specificMonth && Number(specificMonth) >= 1 && Number(specificMonth) <= 12) {
    const m = Number(specificMonth);
    const y = Number(specificYear) || curY;
    const mStr = String(m).padStart(2, '0');
    const lastDay = new Date(y, m, 0).getDate();
    return [{
      month: m,
      year: y,
      key: `${y}-${mStr}`,
      label: `T${mStr}/${y}`,
      startDate: `${y}-${mStr}-01`,
      endDate: `${y}-${mStr}-${String(lastDay).padStart(2, '0')}`
    }];
  }

  const clampedCount = Math.min(Math.max(Number(months) || 6, 1), 12);
  const endOffset = includeCurrentMonth === false ? 1 : 0;
  const buckets = [];

  for (let i = clampedCount - 1 + endOffset; i >= endOffset; i--) {
    const d = new Date(curY, curM - 1 - i, 1);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const mStr = String(m).padStart(2, '0');
    const lastDay = new Date(y, m, 0).getDate();
    buckets.push({
      month: m,
      year: y,
      key: `${y}-${mStr}`,
      label: `T${mStr}/${y}`,
      startDate: `${y}-${mStr}-01`,
      endDate: `${y}-${mStr}-${String(lastDay).padStart(2, '0')}`
    });
  }

  return buckets;
}

// Ham nay dung de xu ly hoi dap thong minh voi AI Agent, dieu phoi Function Calling tra cuu du lieu va sinh ChatOps
async function handleAIQuery(userId, userMessage, userRoles = [], history = [], currentPath = '', notifications = []) {
  if (!ai) {
    return "Hệ thống AI chưa được cấu hình API Key. Vui lòng liên hệ Admin cấu hình GEMINI_API_KEY.";
  }

  let currentEmployee = null;
  try {
    currentEmployee = await Employee.findByPk(userId, {
      attributes: ['id', 'fullName', 'username', 'department', 'email']
    });
  } catch (empErr) {
    console.warn('[AIService] Không tải được thông tin nhân viên:', empErr.message);
  }

  const empFullName = currentEmployee?.fullName || 'Nhân viên';
  const empDepartment = currentEmployee?.department || 'Chưa phân phòng';
  const empUsername = currentEmployee?.username || '';

  let notificationsContext = 'Người dùng hiện chưa có thông báo realtime nào trong phiên này.';
  if (Array.isArray(notifications) && notifications.length > 0) {
    const lines = notifications.map((n, idx) => {
      const statusLabel = n.read ? 'Đã đọc' : 'CHƯA ĐỌC';
      const metaStr = n.actionMeta && Object.keys(n.actionMeta).length > 0
        ? ` | metadata=${JSON.stringify(n.actionMeta)}`
        : '';
      return `${idx + 1}. [id=${n.id}] [${statusLabel}] [type=${n.type}] Tiêu đề: "${n.title}" | Nội dung: "${n.message}" | Link: "${n.link || '/'}" | Lúc: "${n.time}"${metaStr}`;
    });
    notificationsContext = `DANH SÁCH THÔNG BÁO REALTIME CỦA NGƯỜI DÙNG (xếp từ mới nhất đến cũ nhất):\n${lines.join('\n')}`;
  }

  const isAdmin = userRoles.includes('admin') || userRoles.includes('hr_manager');
  const isManager = userRoles.includes('department_manager') || userRoles.includes('team_lead') || isAdmin;

  let roleInstructions = '';
  if (isAdmin) {
    roleInstructions = `
- Danh sách nhân viên (Quản lý): /employees
- Bảng lương (Quản lý): /payroll
- Cài đặt hệ thống (Admin): /settings
- Bảo mật / Access Log / Web Filter (Admin): /security`;
  } else if (isManager) {
    roleInstructions = `
- Danh sách nhân viên (Quản lý): /employees`;
  }

  let formattedHistory = [];
  if (Array.isArray(history)) {
    const cleaned = history
      .filter((m) => m && m.senderId !== 'system' && String(m.content || '').trim() !== '')
      .map((m) => ({
        role: m.senderId === 'me' || m.role === 'user' ? 'user' : 'model',
        text: String(m.content || m.text || '')
      }));

    // Gemini yeu cau tin nhan dau tien trong history phai la 'user' va luon phien user <-> model
    for (const item of cleaned) {
      if (formattedHistory.length === 0 && item.role !== 'user') {
        continue;
      }
      const prev = formattedHistory[formattedHistory.length - 1];
      if (prev && prev.role === item.role) {
        prev.parts[0].text += `\n${item.text}`;
      } else {
        formattedHistory.push({
          role: item.role,
          parts: [{ text: item.text }]
        });
      }
    }
  }

  try {
    const chat = ai.chats.create({
      model: AI_MODEL,
      history: formattedHistory,
      config: {
        systemInstruction: `Bạn là trợ lý AI chuyên biệt của hệ thống HRMS.
QUAN TRỌNG: Bạn được phép trả lời và hỗ trợ MỌI VẤN ĐỀ, tính năng, và dữ liệu thuộc phạm vi hệ thống HRMS này. CHỈ TỪ CHỐI các câu hỏi hoàn toàn không liên quan đến công việc hoặc dự án (ví dụ: toán học đố vui, lịch sử thế giới, lập trình chung, thơ ca...).
KHI CUNG CẤP DỮ LIỆU: Bạn PHẢI KIỂM TRA QUYỀN (Roles) của người dùng hiện tại một cách khắt khe. Bất cứ dữ liệu nào trong hệ thống đều có thể được hỏi, nhưng nếu người dùng không đủ quyền (ví dụ: nhân viên thường muốn xem lương người khác, hoặc xem log bảo mật của admin), hãy từ chối lịch sự và báo rằng họ không có quyền truy cập thông tin này.

Bạn đang trò chuyện với nhân viên: Họ tên="${empFullName}", Tài khoản="${empUsername}", Phòng ban="${empDepartment}", Quyền=[${userRoles.join(', ')}].
Thời gian hiện tại của hệ thống (giờ Việt Nam UTC+7) là: ${new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })} (hãy dùng thông tin này khi người dùng hỏi về ngày tháng năm).
${currentPath ? `Ngữ cảnh màn hình hiện tại của người dùng là: ${currentPath}. Nếu câu hỏi liên quan đến nội dung màn hình hiện tại, hãy cân nhắc sử dụng các tool tương ứng (ví dụ: đang ở /events thì dùng get_my_events) để lấy dữ liệu trang đó.` : ''}

${notificationsContext}

CÁC QUY TẮC QUAN TRỌNG:
1. Nếu bạn phát hiện người dùng đi muộn (dựa vào tool get_attendance_today hoặc thông báo realtime), hãy nhắc nhở và GỢI Ý họ mở chức năng giải trình chấm công. LƯU Ý: Chỉ gọi trực tiếp tool \`create_attendance_explanation\` khi người dùng ĐÃ NÊU RÕ LÝ DO CỤ THỂ và yêu cầu nộp đơn ngay; nếu chưa có lý do hoặc người dùng muốn mở trang giải trình theo thông báo, BẮT BUỘC dùng khối \`chatops\` loại \`execute_notification\` (hoặc \`prefill_explanation\`) để điều hướng vào biểu mẫu giải trình và để trống ô \`reason: ""\` cho nhân viên tự điền!
2. Khi người dùng muốn xem thời tiết hoặc đọc báo, hãy tự động gọi tool get_weather hoặc get_news.
3. Nếu người dùng muốn nhắc nhở, gửi email vào giờ cụ thể, hãy gọi tool schedule_email. Nếu người dùng muốn lên lịch họp (meeting), hãy gọi tool schedule_meeting.
4. Quyền Quản Lý: Nếu user là manager hoặc admin, họ có thể hỏi số liệu chung (hôm nay ai đi muộn, ai nghỉ, tổng lương). Hãy gọi các tool manager_. Nếu họ không có quyền, từ chối nhẹ nhàng.
5. Nếu người dùng hỏi hoặc muốn tra cứu về chính sách/quy định/tài liệu công ty, hãy gọi tool search_policies để tìm, sau đó hướng dẫn họ nhấn vào [Tên Tài liệu](/policies) để xem chi tiết và chat với tài liệu đó.
6. Khi cung cấp link trang nội bộ, hãy dùng markdown (VD: [Bấm vào đây để tới Chấm công](/attendance)).
Các trang nội bộ hợp lệ:
- Trang chủ: /
- Chấm công: /attendance
- Nghỉ phép: /leave
- Hồ sơ: /profile
- Bảng tin: /feed
- Onboarding: /onboarding
- Chính sách: /policies
- Kho tài liệu AI: /documents
- Chat: /chat${roleInstructions}

TÍNH NĂNG CHATOPS (QUAN TRỌNG):
1. Khi người dùng muốn xin nghỉ phép (tạo đơn), hãy trả về CHÍNH XÁC một khối mã markdown ngôn ngữ là \`chatops\` với JSON chứa thông tin đơn nghỉ phép để giao diện tự hiển thị Form xác nhận. (Định dạng startDate/endDate là YYYY-MM-DDTHH:mm:00). Ví dụ:
\`\`\`chatops
{
  "type": "leave_request",
  "leaveType": "Annual",
  "startDate": "2026-07-21T08:00:00",
  "endDate": "2026-07-21T17:00:00",
  "reason": "Nghỉ ốm"
}
\`\`\`

2. Khi người dùng hoặc Quản lý yêu cầu "vẽ biểu đồ / vẽ sơ đồ / thống kê qua các tháng":
- Nếu hỏi cho **cá nhân** (lương, đi muộn, ngày công, nghỉ phép các tháng trước): BẮT BUỘC gọi tool \`get_my_monthly_analytics\`.
- Nếu Quản lý/Admin/Kế toán hỏi **toàn công ty / phòng ban / nhân viên** của **tháng trước hoặc nhiều tháng trước** (đi muộn, chuyên cần, nghỉ phép, quỹ lương): BẮT BUỘC gọi tool \`manager_get_monthly_analytics\` (truyền \`months\` hoặc \`specificMonth\`/\`specificYear\` hoặc \`startMonth\`/\`endMonth\` đúng với yêu cầu). TUYỆT ĐỐI KHÔNG tự bịa số liệu.
- Giữ nguyên thứ tự thời gian tăng dần từ tháng cũ đến tháng mới khi vẽ biểu đồ xu hướng nhiều tháng.
- Trả về khối mã \`chatops\` đúng chuẩn sau để giao diện tự vẽ biểu đồ (hỗ trợ \`chartType\`: \`"bar"\`, \`"line"\`, \`"pie"\`; luôn đặt \`xKey\` là khóa nhãn trục X/phân loại và \`yKey\` là khóa giá trị số):
\`\`\`chatops
{
  "type": "chart",
  "chartData": {
    "chartType": "bar",
    "title": "Biểu đồ Đi muộn 6 tháng gần nhất",
    "xKey": "name",
    "yKey": "value",
    "unit": "lượt",
    "data": [
      { "name": "T07/2026", "value": 4 },
      { "name": "T08/2026", "value": 7 }
    ]
  }
}
\`\`\`

3. ĐỌC VÀ THỰC HIỆN THÔNG BÁO REALTIME (RẤT QUAN TRỌNG):
- Bạn có toàn quyền đọc \`DANH SÁCH THÔNG BÁO REALTIME CỦA NGƯỜI DÙNG\` ở trên.
- Khi người dùng hỏi "Tôi có thông báo gì không?", "Đọc thông báo mới cho tôi": hãy tóm tắt rõ ràng các thông báo (ưu tiên CHƯA ĐỌC) và hỏi xem họ có muốn thực hiện ngay nội dung thông báo đó không.
- Khi người dùng yêu cầu **thực hiện / xử lý nội dung thông báo** (VD: "Thực hiện thông báo vừa nhận", "Xử lý thông báo mới nhất", "Vào giải trình theo thông báo", "Mở form giải trình giúp tôi") HOẶC muốn vào tạo giải trình/đơn nghỉ mà chưa nêu lý do:
  + Nếu thông báo liên quan đến **cảnh báo chấm công / nhắc giải trình đi muộn / quên chấm công / đơn giải trình bị từ chối**: Nếu chưa biết chính xác ngày hoặc giờ check-in vi phạm từ thông báo, hãy gọi tool \`get_unexplained_attendance_violations\` để lấy ngày và giờ thực tế gần nhất. Sau đó trả về khối mã \`chatops\` với \`"type": "execute_notification"\`, \`"actionType": "prefill_explanation"\`, \`"autoNavigate": true\`, điền sẵn \`employeeName\`, \`department\`, \`date\` (YYYY-MM-DD), \`recordedTime\`, \`proposedCheckIn\` ("08:00"), \`proposedCheckOut\` ("17:00"), \`explanationType\` ("Late" | "Missing_Punch" | "Leave_Early"), nhưng **TUYỆT ĐỐI BẮT BUỘC ĐỂ \`"reason": ""\` LÀ CHUỖI RỖNG** để nhân viên tự tay nhập lý do thực tế!
  + Nếu thông báo là **đơn nghỉ phép bị từ chối cần tạo lại**: dùng \`"actionType": "prefill_leave"\`, \`"targetPath": "/leave?tab=my-leave"\`, điền sẵn \`employeeName\`, \`department\`, \`leaveType\`, \`startDate\`, \`endDate\`, và **BẮT BUỘC ĐỂ \`"reason": ""\` TRỐNG**.
  + Nếu thông báo là **Quản lý cần duyệt đơn giải trình / đơn nghỉ phép**: dùng \`"actionType": "review_explanation"\` (\`"/leave?tab=explanation-approval"\`) hoặc \`"actionType": "review_leave"\` (\`"/leave?tab=approval"\`).
  + Các thông báo khác (Mời họp, Chính sách mới, Tin nhắn, Bảng lương, Bảo mật): dùng \`"actionType": "navigate"\` và đặt \`"targetPath"\` là \`link\` tương ứng của thông báo (nếu link là Google Meet \`https://...\` thì đặt \`"targetPath": "/events"\` và \`"externalUrl": "<link meet>"\`).
  + Mẫu khối \`chatops\` chuẩn để hệ thống tự động mở trang và điền sẵn thông tin:
\`\`\`chatops
{
  "type": "execute_notification",
  "autoNavigate": true,
  "notificationId": "id_thong_bao_neu_co",
  "actionType": "prefill_explanation",
  "targetPath": "/leave?tab=my-explanation",
  "title": "Mở biểu mẫu Giải trình chấm công",
  "prefill": {
    "employeeName": "${empFullName}",
    "department": "${empDepartment}",
    "date": "2026-12-16",
    "recordedTime": "Check-in lúc 08:25 (Đi muộn)",
    "proposedCheckIn": "08:00",
    "proposedCheckOut": "17:00",
    "explanationType": "Late",
    "reason": "",
    "notificationTitle": "Cảnh báo vi phạm chấm công"
  }
}
\`\`\``,
        tools: [
          {
            functionDeclarations: [
              {
                name: "get_leave_balance",
                description: "Lấy thông tin số ngày phép của nhân viên đang chat.",
                parameters: { type: "OBJECT", properties: {} }
              },
              {
                name: "get_leave_requests",
                description: "Lấy danh sách các đơn nghỉ phép gần đây của nhân viên đang chat.",
                parameters: { type: "OBJECT", properties: {} }
              },
              {
                name: "get_salary",
                description: "Lấy thông tin lương của nhân viên đang chat trong một tháng cụ thể.",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    month: { type: "NUMBER", description: "Tháng (1-12)" },
                    year: { type: "NUMBER", description: "Năm (VD: 2026)" }
                  },
                  required: ["month"]
                }
              },
              {
                name: "get_my_monthly_analytics",
                description: "Lấy thống kê theo từng tháng của chính nhân viên đang chat qua các tháng trước/gần đây (số ngày đi làm, số lần đi muộn, giờ công, lương thực nhận) để tra cứu hoặc vẽ biểu đồ cá nhân.",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    months: { type: "NUMBER", description: "Số tháng gần nhất cần lấy tính lùi từ hiện tại (VD: 3, 6, 12; mặc định 6)" },
                    specificMonth: { type: "NUMBER", description: "Chỉ lấy 1 tháng cụ thể (1-12) nếu người dùng hỏi đích danh 1 tháng" },
                    specificYear: { type: "NUMBER", description: "Năm của tháng cụ thể (VD: 2026)" }
                  }
                }
              },
              {
                name: "get_attendance_today",
                description: "Lấy thông tin giờ vào/ra của người dùng trong ngày hôm nay.",
                parameters: { type: "OBJECT", properties: {} }
              },
              {
                name: "get_attendance_late_this_month",
                description: "Đếm số lần đi muộn của người dùng trong tháng này.",
                parameters: { type: "OBJECT", properties: {} }
              },
              {
                name: "check_missing_punch",
                description: "Kiểm tra tình trạng chấm công của một ngày cụ thể (để xem có quên chấm công không).",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    date: { type: "STRING", description: "Ngày cần tra (YYYY-MM-DD)" }
                  },
                  required: ["date"]
                }
              },
              {
                name: "get_unexplained_attendance_violations",
                description: "Lấy danh sách các ngày đi muộn, quên chấm công ra hoặc vắng mặt gần đây của nhân viên chưa nộp đơn giải trình (kèm giờ check-in/check-out thực tế và họ tên/phòng ban) để chuẩn bị điền sẵn form giải trình.",
                parameters: { type: "OBJECT", properties: {} }
              },
              {
                name: "create_attendance_explanation",
                description: "Tạo đơn giải trình chấm công khi đi muộn hoặc quên chấm công.",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    type: { type: "STRING", enum: ["Late", "Missing_Punch", "Leave_Early"], description: "Loại giải trình" },
                    date: { type: "STRING", description: "Ngày (YYYY-MM-DD)" },
                    reason: { type: "STRING", description: "Lý do giải trình" }
                  },
                  required: ["type", "date", "reason"]
                }
              },
              {
                name: "manager_get_leave_today",
                description: "Dành cho quản lý: Lấy danh sách nhân viên đang nghỉ phép hôm nay.",
                parameters: { type: "OBJECT", properties: {} }
              },
              {
                name: "manager_get_late_this_week",
                description: "Dành cho quản lý: Liệt kê danh sách nhân viên đi muộn trong tuần này.",
                parameters: { type: "OBJECT", properties: {} }
              },
              {
                name: "manager_get_total_payroll",
                description: "Dành cho quản lý/kế toán: Lấy tổng quỹ lương phải trả trong một tháng.",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    month: { type: "NUMBER", description: "Tháng (1-12)" },
                    year: { type: "NUMBER", description: "Năm (VD: 2026)" }
                  },
                  required: ["month", "year"]
                }
              },
              {
                name: "manager_get_monthly_analytics",
                description: "Dành cho quản lý/admin/kế toán: Thống kê dữ liệu các tháng trước để phân tích và vẽ biểu đồ (hỗ trợ xu hướng qua N tháng gần nhất HOẶC chi tiết theo từng nhân viên/phòng ban trong 1 tháng cụ thể).",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    metric: {
                      type: "STRING",
                      enum: ["late", "attendance", "leave", "payroll"],
                      description: "Loại số liệu: 'late' (đi muộn), 'attendance' (chuyên cần/ngày công), 'leave' (nghỉ phép), 'payroll' (quỹ lương)"
                    },
                    months: {
                      type: "NUMBER",
                      description: "Số tháng gần nhất cần thống kê theo chuỗi thời gian (VD: 3, 6, 12; mặc định 6). Bao gồm cả các tháng trước."
                    },
                    includeCurrentMonth: {
                      type: "BOOLEAN",
                      description: "Có bao gồm tháng hiện tại không (mặc định true; đặt false nếu người dùng nói rõ 'các tháng trước' không tính tháng này)"
                    },
                    specificMonth: {
                      type: "NUMBER",
                      description: "Nếu người dùng hỏi sâu vào 1 tháng cụ thể (VD: tháng 8), truyền số tháng (1-12) để lấy chi tiết theo từng nhân viên và phòng ban"
                    },
                    specificYear: {
                      type: "NUMBER",
                      description: "Năm của specificMonth (VD: 2026)"
                    }
                  },
                  required: ["metric"]
                }
              },
              {
                name: "schedule_email",
                description: "Lên lịch hẹn giờ tự động gửi email/thông báo.",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    timeStr: { type: "STRING", description: "Thời gian (HH:mm DD/MM/YYYY) (VD: 15:30 15/06/2026)" },
                    to: { type: "STRING", description: "Email người nhận (dùng ALL để gửi tất cả, DEPT:TenPhong cho phòng ban)" },
                    subject: { type: "STRING", description: "Chủ đề" },
                    body: { type: "STRING", description: "Nội dung" }
                  },
                  required: ["timeStr", "to", "subject", "body"]
                }
              },
              {
                name: "schedule_meeting",
                description: "Lên lịch một cuộc họp (meeting).",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    title: { type: "STRING", description: "Tiêu đề cuộc họp" },
                    timeStr: { type: "STRING", description: "Thời gian (HH:mm DD/MM/YYYY) (VD: 15:30 15/06/2026)" },
                    participants: { type: "STRING", description: "Người tham gia (Email hoặc 'ALL' hoặc 'DEPT:TenPhong')" },
                    location: { type: "STRING", description: "Địa điểm hoặc Link meeting (có thể bỏ trống, hệ thống sẽ tự sinh ID)" }
                  },
                  required: ["title", "timeStr", "participants"]
                }
              },
              {
                name: "search_policies",
                description: "Tìm kiếm các tài liệu, chính sách, quy định của công ty.",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    keyword: { type: "STRING", description: "Từ khóa tìm kiếm (có thể để trống để lấy tất cả)" }
                  }
                }
              },
              {
                name: "get_weather",
                description: "Lấy thời tiết hiện tại của một thành phố.",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    city: { type: "STRING", description: "Tên thành phố (VD: Hanoi, Ho Chi Minh)" }
                  },
                  required: ["city"]
                }
              },
              {
                name: "get_news",
                description: "Đọc tin tức mới nhất từ VNExpress.",
                parameters: { type: "OBJECT", properties: {} }
              },
              {
                name: "get_security_violations",
                description: "Lấy danh sách các vi phạm truy cập mạng (truy cập URL bị chặn) gần đây của nhân viên. Dành cho admin hoặc quản lý.",
                parameters: { type: "OBJECT", properties: {} }
              },
              {
                name: "get_my_events",
                description: "Lấy danh sách các cuộc họp, sự kiện hoặc lịch làm việc sắp tới của nhân viên đang chat.",
                parameters: { type: "OBJECT", properties: {} }
              }
            ]
          }
        ]
      }
    });

    let response = await chat.sendMessage({ message: userMessage });

    // Handle function calls loop (xu ly dong thoi TOAN BO parallel functionCalls de khong bi loi Gemini 400)
    const executeSingleToolCall = async (call) => {
      console.log(`[AI] Calling function: ${call.name}`);
      const args = call.args || {};
      let functionResult = {};

      if (call.name === 'get_leave_balance') {
        const currentYear = Number(getVietnamDate().split('-')[0]);
        const yearStart = `${currentYear}-01-01`;
        const yearEnd = `${currentYear}-12-31`;
        const leaves = await Leave.findAll({
          where: {
            employeeId: userId,
            leaveType: 'Annual',
            status: 'Approved',
            startDate: { [Op.lte]: yearEnd },
            endDate: { [Op.gte]: yearStart }
          }
        });
        const usedDays = calculateLeaveDays(leaves, new Date(`${yearStart}T00:00:00`), new Date(`${yearEnd}T23:59:59`));
        functionResult = { total_annual_leave: 12, used_leave: usedDays, remaining_leave: Math.max(0, 12 - usedDays) };
      } else if (call.name === 'get_leave_requests') {
        const userLeaves = await Leave.findAll({ where: { employeeId: userId }, order: [['createdAt', 'DESC']], limit: 5 });
        functionResult = userLeaves.length === 0 ? { message: "Bạn chưa có đơn nghỉ phép nào." } : { leaves: userLeaves.map(l => ({ id: l.id, leaveType: l.leaveType, startDate: l.startDate, endDate: l.endDate, reason: l.reason, status: l.status, createdAt: l.createdAt })) };
      } else if (call.name === 'get_salary') {
        const month = args.month;
        const year = args.year || Number(getVietnamDate().split('-')[0]);
        const payroll = await Payroll.findOne({ where: { employeeId: userId, periodMonth: month, periodYear: year } });
        functionResult = payroll ? { month, year, baseSalary: payroll.baseSalary, allowance: payroll.allowance, deductions: payroll.deductions, netSalary: payroll.netSalary, status: payroll.status } : { error: `Không tìm thấy dữ liệu lương tháng ${month}/${year}` };
      } else if (call.name === 'get_my_monthly_analytics') {
        const buckets = buildMonthBuckets({
          months: args.months || 6,
          includeCurrentMonth: true,
          specificMonth: args.specificMonth,
          specificYear: args.specificYear
        });
        const rangeStart = buckets[0].startDate;
        const rangeEnd = buckets[buckets.length - 1].endDate;

        const [attRows, payRows, leaveRows, approvedExpRows] = await Promise.all([
          Attendance.findAll({
            where: { employeeId: userId, date: { [Op.between]: [rangeStart, rangeEnd] } },
            attributes: ['date', 'status']
          }),
          Payroll.findAll({
            where: {
              employeeId: userId,
              [Op.or]: buckets.map((b) => ({ periodMonth: b.month, periodYear: b.year }))
            },
            attributes: ['periodMonth', 'periodYear', 'netSalary', 'workedHours', 'status']
          }),
          Leave.findAll({
            where: {
              employeeId: userId,
              status: 'Approved',
              startDate: { [Op.lte]: rangeEnd },
              endDate: { [Op.gte]: rangeStart }
            }
          }),
          AttendanceExplanation.findAll({
            where: {
              employeeId: userId,
              status: 'Approved',
              date: { [Op.between]: [rangeStart, rangeEnd] }
            },
            attributes: ['date']
          })
        ]);

        const approvedExpSet = new Set(approvedExpRows.map((e) => String(e.date)));

        const monthlyStats = buckets.map((b) => {
          const monthAtt = attRows.filter((a) => String(a.date).startsWith(b.key));
          const lateCount = monthAtt.filter((a) => a.status === 'Late' && !approvedExpSet.has(String(a.date))).length;
          const presentDays = monthAtt.filter((a) => ['Present', 'Late', 'Half-day'].includes(a.status)).length;
          const pay = payRows.find((p) => Number(p.periodMonth) === b.month && Number(p.periodYear) === b.year);
          const leaveDays = calculateLeaveDays(leaveRows, new Date(`${b.startDate}T00:00:00`), new Date(`${b.endDate}T23:59:59`));

          return {
            period: b.label,
            month: b.month,
            year: b.year,
            presentDays,
            lateCount,
            leaveDays,
            workedHours: pay ? Number(pay.workedHours || 0) : 0,
            netSalary: pay ? Math.round(Number(pay.netSalary || 0)) : 0,
            payrollStatus: pay ? pay.status : 'Chưa tạo'
          };
        });

        functionResult = { months: monthlyStats };
      } else if (call.name === 'get_attendance_today') {
        const today = getVietnamDate();
        const att = await Attendance.findOne({ where: { employeeId: userId, date: today } });
        functionResult = att ? { status: att.status, checkIn: att.checkInTime, checkOut: att.checkOutTime } : { error: "Bạn chưa chấm công hôm nay." };
      } else if (call.name === 'get_attendance_late_this_month') {
        const todayVN = getVietnamDate();
        const [yearStr, monthStr] = todayVN.split('-');
        const y = Number(yearStr);
        const m = Number(monthStr);
        const lastDay = new Date(y, m, 0).getDate();
        const startOfMonth = `${yearStr}-${monthStr}-01`;
        const endOfMonth = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
        const [lateRows, approvedExps] = await Promise.all([
          Attendance.findAll({
            where: { employeeId: userId, date: { [Op.between]: [startOfMonth, endOfMonth] }, status: 'Late' },
            attributes: ['date']
          }),
          AttendanceExplanation.findAll({
            where: { employeeId: userId, date: { [Op.between]: [startOfMonth, endOfMonth] }, status: 'Approved' },
            attributes: ['date']
          })
        ]);
        const approvedDates = new Set(approvedExps.map((e) => String(e.date)));
        const lateCount = lateRows.filter((r) => !approvedDates.has(String(r.date))).length;
        functionResult = { late_count: lateCount, month: m };
      } else if (call.name === 'check_missing_punch') {
        const att = await Attendance.findOne({ where: { employeeId: userId, date: args.date } });
        functionResult = att ? { status: att.status, checkIn: att.checkInTime, checkOut: att.checkOutTime } : { error: `Không có dữ liệu chấm công ngày ${args.date}` };
      } else if (call.name === 'get_unexplained_attendance_violations') {
        const todayVN = getVietnamDate();
        const lookbackDate = getVietnamDate(new Date(Date.now() - 45 * 86400000));
        const [issues, explanations] = await Promise.all([
          Attendance.findAll({
            where: {
              employeeId: userId,
              date: { [Op.between]: [lookbackDate, todayVN] },
              [Op.or]: [
                { status: { [Op.in]: ['Late', 'Absent'] } },
                { checkInTime: { [Op.ne]: null }, checkOutTime: null, date: { [Op.lt]: todayVN } }
              ]
            },
            order: [['date', 'DESC']],
            limit: 10
          }),
          AttendanceExplanation.findAll({
            where: {
              employeeId: userId,
              date: { [Op.between]: [lookbackDate, todayVN] },
              status: { [Op.ne]: 'Rejected' }
            },
            attributes: ['date', 'status', 'type']
          })
        ]);
        const explainedSet = new Set(explanations.map((e) => String(e.date)));
        const unexplained = issues
          .filter((r) => !explainedSet.has(String(r.date)))
          .map((r) => ({
            date: r.date,
            status: r.status,
            checkInTime: r.checkInTime ? new Date(r.checkInTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }) : null,
            checkOutTime: r.checkOutTime ? new Date(r.checkOutTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }) : null,
            suggestedExplanationType: r.status === 'Late' ? 'Late' : 'Missing_Punch'
          }));
        functionResult = {
          employeeName: empFullName,
          department: empDepartment,
          today: todayVN,
          unexplainedCount: unexplained.length,
          latestUnexplained: unexplained[0] || null,
          records: unexplained
        };
      } else if (call.name === 'create_attendance_explanation') {
        try {
          const monthStr = String(args.date || '').substring(0, 7);
          const count = monthStr ? await AttendanceExplanation.count({
            where: { employeeId: userId, date: { [Op.startsWith]: monthStr } }
          }) : 0;
          if (count >= 3) {
            functionResult = { error: "Bạn đã vượt quá giới hạn 3 lần giải trình trong tháng này." };
          } else {
            const { getUserRoleInfo, getInitialApprovalStatus } = require('../controllers/leaveController');
            const initialStatus = getInitialApprovalStatus(getUserRoleInfo({ roles: userRoles }));
            const exp = await AttendanceExplanation.create({ employeeId: userId, type: args.type, date: args.date, reason: args.reason, status: initialStatus });
            functionResult = { success: true, explanation_id: exp.id, status: initialStatus };
          }
        } catch (err) {
          functionResult = { error: "Lỗi tạo đơn giải trình." };
        }
      } else if (call.name === 'manager_get_leave_today') {
        if (!isManager) {
          functionResult = { error: "Bạn không có quyền truy cập chức năng này." };
        } else {
          const today = getVietnamDate();
          const leaves = await Leave.findAll({
            where: { status: 'Approved', startDate: { [Op.lte]: today }, endDate: { [Op.gte]: today } },
            include: [{ model: Employee, as: 'employee', attributes: ['fullName', 'department'] }]
          });
          functionResult = { count: leaves.length, employees: leaves.map(l => ({ name: l.employee?.fullName, department: l.employee?.department, reason: l.reason })) };
        }
      } else if (call.name === 'manager_get_late_this_week') {
        if (!isManager) {
          functionResult = { error: "Bạn không có quyền truy cập chức năng này." };
        } else {
          const todayVN = getVietnamDate();
          const [y, m, d] = todayVN.split('-').map(Number);
          const baseDate = new Date(y, m - 1, d, 12, 0, 0);
          const dayOfWeek = baseDate.getDay();
          const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
          const monday = new Date(baseDate);
          monday.setDate(baseDate.getDate() + diffToMonday);
          const sunday = new Date(monday);
          sunday.setDate(monday.getDate() + 6);
          const startOfWeek = getVietnamDate(monday);
          const endOfWeek = getVietnamDate(sunday);
          const lates = await Attendance.findAll({
            where: { date: { [Op.between]: [startOfWeek, endOfWeek] }, status: 'Late' },
            include: [{ model: Employee, as: 'employee', attributes: ['fullName', 'department'] }]
          });
          functionResult = { count: lates.length, records: lates.map(l => ({ name: l.employee?.fullName, date: l.date, checkIn: l.checkInTime })) };
        }
      } else if (call.name === 'manager_get_total_payroll') {
        const canViewPayroll = isAdmin || userRoles.includes('accountant');
        if (!canViewPayroll) {
          functionResult = { error: "Bạn không có quyền truy cập chức năng này." };
        } else {
          const payrolls = await Payroll.findAll({ where: { periodMonth: args.month, periodYear: args.year } });
          const total = payrolls.reduce((sum, p) => sum + parseFloat(p.netSalary || 0), 0);
          functionResult = { month: args.month, year: args.year, total_payroll: Math.round(total) };
        }
      } else if (call.name === 'manager_get_monthly_analytics') {
        const metric = args.metric || 'late';
        const canViewPayroll = isAdmin || userRoles.includes('accountant');

        if (metric === 'payroll' && !canViewPayroll) {
          functionResult = { error: "Chỉ Admin, HR Manager hoặc Kế toán mới có quyền xem thống kê quỹ lương." };
        } else if (metric !== 'payroll' && !isManager && !canViewPayroll) {
          functionResult = { error: "Bạn không có quyền xem thống kê quản lý toàn công ty." };
        } else {
          const buckets = buildMonthBuckets({
            months: args.months || 6,
            includeCurrentMonth: args.includeCurrentMonth !== false,
            specificMonth: args.specificMonth,
            specificYear: args.specificYear
          });
          const rangeStart = buckets[0].startDate;
          const rangeEnd = buckets[buckets.length - 1].endDate;
          const isSingleMonth = Boolean(args.specificMonth);

          if (metric === 'payroll') {
            const payrolls = await Payroll.findAll({
              where: {
                [Op.or]: buckets.map((b) => ({ periodMonth: b.month, periodYear: b.year }))
              },
              include: [{ model: Employee, as: 'employee', attributes: ['id', 'fullName', 'department'] }]
            });

            if (isSingleMonth) {
              const b = buckets[0];
              const byDepartment = {};
              const byEmployee = payrolls.map((p) => {
                const dept = p.employee?.department || 'Chưa phân phòng';
                const net = Math.round(Number(p.netSalary || 0));
                byDepartment[dept] = (byDepartment[dept] || 0) + net;
                return {
                  name: p.employee?.fullName || 'Nhân viên',
                  department: dept,
                  netSalary: net,
                  status: p.status
                };
              });
              functionResult = {
                period: b.label,
                totalNetPayroll: byEmployee.reduce((s, e) => s + e.netSalary, 0),
                employeeCount: byEmployee.length,
                byDepartment: Object.entries(byDepartment).map(([name, value]) => ({ name, value })),
                byEmployee
              };
            } else {
              const monthlyTrend = buckets.map((b) => {
                const rows = payrolls.filter((p) => Number(p.periodMonth) === b.month && Number(p.periodYear) === b.year);
                const totalNet = Math.round(rows.reduce((s, r) => s + Number(r.netSalary || 0), 0));
                const totalGross = Math.round(
                  rows.reduce((s, r) => s + Number(r.baseSalary || 0) + Number(r.allowance || 0) + Number(r.overtimePay || 0), 0)
                );
                return {
                  name: b.label,
                  period: b.label,
                  totalNetPayroll: totalNet,
                  totalGrossPayroll: totalGross,
                  headcount: rows.length
                };
              });
              functionResult = { metric: 'payroll', monthlyTrend };
            }
          } else if (metric === 'leave') {
            const leaves = await Leave.findAll({
              where: {
                status: 'Approved',
                startDate: { [Op.lte]: rangeEnd },
                endDate: { [Op.gte]: rangeStart }
              },
              include: [{ model: Employee, as: 'employee', attributes: ['id', 'fullName', 'department'] }]
            });

            if (isSingleMonth) {
              const b = buckets[0];
              const mStart = new Date(`${b.startDate}T00:00:00`);
              const mEnd = new Date(`${b.endDate}T23:59:59`);
              const byEmpMap = {};
              const byDeptMap = {};

              for (const lv of leaves) {
                const days = calculateLeaveDays([lv], mStart, mEnd);
                if (days <= 0) continue;
                const empName = lv.employee?.fullName || 'Nhân viên';
                const dept = lv.employee?.department || 'Chưa phân phòng';
                byEmpMap[empName] = (byEmpMap[empName] || 0) + days;
                byDeptMap[dept] = (byDeptMap[dept] || 0) + days;
              }

              functionResult = {
                period: b.label,
                byEmployee: Object.entries(byEmpMap).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
                byDepartment: Object.entries(byDeptMap).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
              };
            } else {
              const monthlyTrend = buckets.map((b) => {
                const mStart = new Date(`${b.startDate}T00:00:00`);
                const mEnd = new Date(`${b.endDate}T23:59:59`);
                const totalLeaveDays = leaves.reduce((sum, lv) => sum + calculateLeaveDays([lv], mStart, mEnd), 0);
                const requestCount = leaves.filter((lv) => String(lv.startDate) <= b.endDate && String(lv.endDate) >= b.startDate).length;
                return {
                  name: b.label,
                  period: b.label,
                  leaveDays: totalLeaveDays,
                  requestCount
                };
              });
              functionResult = { metric: 'leave', monthlyTrend };
            }
          } else {
            // metric === 'late' hoac 'attendance'
            const attRows = await Attendance.findAll({
              where: { date: { [Op.between]: [rangeStart, rangeEnd] } },
              include: [{ model: Employee, as: 'employee', attributes: ['id', 'fullName', 'department'] }]
            });

            if (isSingleMonth) {
              const b = buckets[0];
              const targetRows = metric === 'late'
                ? attRows.filter((a) => a.status === 'Late')
                : attRows.filter((a) => ['Present', 'Late', 'Half-day'].includes(a.status));

              const byEmpMap = {};
              const byDeptMap = {};
              for (const r of targetRows) {
                const empName = r.employee?.fullName || 'Nhân viên';
                const dept = r.employee?.department || 'Chưa phân phòng';
                byEmpMap[empName] = (byEmpMap[empName] || 0) + 1;
                byDeptMap[dept] = (byDeptMap[dept] || 0) + 1;
              }

              functionResult = {
                period: b.label,
                metric,
                totalRecords: targetRows.length,
                byEmployee: Object.entries(byEmpMap).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
                byDepartment: Object.entries(byDeptMap).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
              };
            } else {
              const monthlyTrend = buckets.map((b) => {
                const rows = attRows.filter((a) => String(a.date).startsWith(b.key));
                const lateCount = rows.filter((a) => a.status === 'Late').length;
                const presentCount = rows.filter((a) => ['Present', 'Late', 'Half-day'].includes(a.status)).length;
                const absentCount = rows.filter((a) => a.status === 'Absent').length;
                return {
                  name: b.label,
                  period: b.label,
                  value: metric === 'late' ? lateCount : presentCount,
                  lateCount,
                  presentCount,
                  absentCount
                };
              });
              functionResult = { metric, monthlyTrend };
            }
          }
        }
      } else if (call.name === 'schedule_email') {
        try {
          const [timePart, datePart] = args.timeStr.split(' ');
          const [hours, minutes] = timePart.split(':');
          const [day, month, year] = datePart.split('/');
          const scheduledAt = new Date(`${year}-${month}-${day}T${hours}:${minutes}:00`);
          if (isNaN(scheduledAt.getTime()) || scheduledAt < new Date()) {
             functionResult = { error: "Thời gian không hợp lệ hoặc nằm trong quá khứ." };
          } else {
            let finalRecipients = args.to;
            if (args.to === 'ALL') {
              const allEmps = await Employee.findAll({ where: { isDeleted: false }, attributes: ['email'] });
              finalRecipients = allEmps.map(e => e.email).filter(Boolean).join(', ');
            } else if (args.to.startsWith('DEPT:')) {
              const deptName = args.to.substring(5);
              const deptEmps = await Employee.findAll({ where: { department: deptName, isDeleted: false }, attributes: ['email'] });
              finalRecipients = deptEmps.map(e => e.email).filter(Boolean).join(', ');
            }
            if (!finalRecipients) {
               functionResult = { error: `Không tìm thấy email hợp lệ cho ${args.to}` };
            } else {
              await ScheduledEvent.create({
                creatorId: userId,
                title: `AI lên lịch: ${args.subject}`,
                type: 'EMAIL',
                scheduledAt: scheduledAt,
                status: 'PENDING',
                payload: { to: finalRecipients, subject: args.subject, body: args.body, attachments: [] }
              });
              functionResult = { success: true, message: "Đã lên lịch gửi mail thành công." };
            }
          }
        } catch (err) {
          functionResult = { error: "Lỗi hệ thống khi tạo lịch." };
        }
      } else if (call.name === 'schedule_meeting') {
        try {
          const [timePart, datePart] = args.timeStr.split(' ');
          const [hours, minutes] = timePart.split(':');
          const [day, month, year] = datePart.split('/');
          const scheduledAt = new Date(`${year}-${month}-${day}T${hours}:${minutes}:00`);
          if (isNaN(scheduledAt.getTime()) || scheduledAt < new Date()) {
             functionResult = { error: "Thời gian không hợp lệ hoặc nằm trong quá khứ." };
          } else {
            let finalRecipients = args.participants;
            if (args.participants === 'ALL') {
              const allEmps = await Employee.findAll({ where: { isDeleted: false }, attributes: ['email'] });
              finalRecipients = allEmps.map(e => e.email).filter(Boolean).join(', ');
            } else if (args.participants.startsWith('DEPT:')) {
              const deptName = args.participants.substring(5);
              const deptEmps = await Employee.findAll({ where: { department: deptName, isDeleted: false }, attributes: ['email'] });
              finalRecipients = deptEmps.map(e => e.email).filter(Boolean).join(', ');
            }
            if (!finalRecipients) {
               functionResult = { error: `Không tìm thấy email hợp lệ cho ${args.participants}` };
            } else {
              let meetLink = args.location;
              if (!meetLink) {
                try {
                  const googleCalendarController = require('../controllers/googleCalendarController');
                  const { google } = require('googleapis');
                  const authClient = await googleCalendarController.getAuthenticatedClient(userId);
                  if (authClient) {
                    const calendar = google.calendar({ version: 'v3', auth: authClient });
                    const resGcal = await calendar.events.insert({
                      calendarId: 'primary',
                      resource: {
                        summary: `Họp: ${args.title}`,
                        start: { dateTime: scheduledAt.toISOString() },
                        end: { dateTime: new Date(scheduledAt.getTime() + 60*60*1000).toISOString() },
                        conferenceData: {
                          createRequest: {
                            requestId: require('crypto').randomUUID(),
                            conferenceSolutionKey: { type: 'hangoutsMeet' }
                          }
                        }
                      },
                      conferenceDataVersion: 1
                    });
                    meetLink = resGcal.data.hangoutLink;
                  }
                } catch (googleErr) {
                  console.error('Lỗi tạo Google Meet từ AI:', googleErr);
                }
              }
              
              if (!meetLink) {
                meetLink = `https://meet.jit.si/HRMS_Meeting_${Math.random().toString(36).substring(2, 12)}`;
              }

              await ScheduledEvent.create({
                creatorId: userId,
                title: `Họp: ${args.title}`,
                type: 'MEETING',
                scheduledAt: scheduledAt,
                status: 'PENDING',
                meetLink: meetLink,
                payload: { 
                  to: finalRecipients, 
                  subject: `Mời họp: ${args.title}`, 
                  body: `Bạn được mời tham gia cuộc họp: ${args.title}\nThời gian: ${args.timeStr}\nLink họp: ${meetLink}`,
                  participants: finalRecipients, 
                  title: args.title, 
                  location: meetLink, 
                  attachments: [] 
                }
              });
              functionResult = { success: true, message: "Đã lên lịch họp thành công." };
            }
          }
        } catch (err) {
          functionResult = { error: "Lỗi hệ thống khi tạo lịch họp." };
        }
      } else if (call.name === 'search_policies') {
        try {
          const keyword = args.keyword || '';
          const whereCondition = { status: 'PUBLISHED' };
          if (keyword) {
            whereCondition.title = { [Op.like]: `%${keyword}%` };
          }

          const docWhere = { status: 'PUBLISHED' };
          if (keyword) {
            docWhere.title = { [Op.like]: `%${keyword}%` };
          }

          const [policies, docs] = await Promise.all([
            PolicyDocument.findAll({
              where: whereCondition,
              attributes: ['id', 'title', 'category', 'description', 'targetRoles'],
              limit: 20
            }),
            Document.findAll({
              where: docWhere,
              attributes: ['id', 'title', 'fileName', 'visibility', 'targetRoles', 'targetEmployees', 'senderId'],
              limit: 20
            })
          ]);

          const normalizedUserRoles = (userRoles || []).map(r => (typeof r === 'string' ? r : r.name || '').toLowerCase().replace(/\s+/g, '_'));
          const accessiblePolicies = isAdmin || normalizedUserRoles.includes('hr_manager')
            ? policies
            : policies.filter(p => {
                const targets = Array.isArray(p.targetRoles) ? p.targetRoles.map(t => String(t).toLowerCase().replace(/\s+/g, '_')) : [];
                if (targets.length === 0 || targets.includes('all')) return true;
                return targets.some(t => normalizedUserRoles.includes(t));
              });

          const accessibleDocs = isAdmin
            ? docs
            : docs.filter(d => {
                if (d.visibility === 'PUBLIC' || String(d.senderId) === String(userId)) return true;
                const roleTargets = Array.isArray(d.targetRoles) ? d.targetRoles.map(t => String(t).toLowerCase().replace(/\s+/g, '_')) : [];
                const empTargets = Array.isArray(d.targetEmployees) ? d.targetEmployees.map(e => String(typeof e === 'object' && e ? e.id : e)) : [];
                return empTargets.includes(String(userId)) || roleTargets.some(t => normalizedUserRoles.includes(t));
              });

          const items = [
            ...accessiblePolicies.slice(0, 8).map(p => ({ id: p.id, title: p.title, type: 'policy', page: '/policies', category: p.category, description: p.description })),
            ...accessibleDocs.slice(0, 8).map(d => ({ id: d.id, title: d.title, type: 'document', page: '/documents', fileName: d.fileName }))
          ];

          functionResult = items.length > 0 
            ? { count: items.length, items }
            : { message: "Không tìm thấy chính sách hoặc tài liệu nào khớp với từ khóa." };
        } catch (err) {
          functionResult = { error: "Lỗi hệ thống khi tìm tài liệu." };
        }
      } else if (call.name === 'get_security_violations') {
        try {
          if (!isAdmin) {
            functionResult = { error: "Chỉ Admin mới có quyền xem dữ liệu bảo mật." };
          } else {
            const { WebAccessLog } = require('../models');
            const violations = await WebAccessLog.findAll({
              where: { action: 'blocked' },
              include: [{ model: Employee, as: 'employee', attributes: ['fullName', 'email'] }],
              order: [['timestamp', 'DESC']],
              limit: 20
            });
            functionResult = violations.length > 0 
              ? { count: violations.length, violations: violations.map(v => ({ employee: v.employee?.fullName, url: v.url, time: v.timestamp })) }
              : { message: "Không có vi phạm truy cập nào gần đây." };
          }
        } catch (err) {
          console.error(err);
          functionResult = { error: "Lỗi khi lấy dữ liệu bảo mật." };
        }
      } else if (call.name === 'get_my_events') {
        try {
          const emp = await Employee.findByPk(userId, { attributes: ['email'] });
          const userEmail = emp ? emp.email : null;

          const userConditions = [ { creatorId: userId } ];
          if (userEmail) {
            userConditions.push({ payload: { [Op.like]: `%${userEmail}%` } });
          }

          const startOfToday = new Date();
          startOfToday.setHours(0, 0, 0, 0);

          const events = await ScheduledEvent.findAll({
            where: {
              [Op.or]: userConditions,
              scheduledAt: {
                [Op.gte]: startOfToday
              }
            },
            order: [['scheduledAt', 'ASC']],
            limit: 10
          });
          const now = new Date();
          functionResult = events.length > 0 
            ? { 
                count: events.length, 
                events: events.map(e => ({ 
                  title: e.title, 
                  type: e.type, 
                  scheduledAt: e.scheduledAt, 
                  status: e.status,
                  timeStatus: new Date(e.scheduledAt) < now ? "Đã diễn ra" : "Sắp tới"
                })) 
              }
            : { message: "Bạn không có cuộc họp hay sự kiện nào trong hôm nay và sắp tới." };
        } catch (err) {
          console.error(err);
          functionResult = { error: "Lỗi khi lấy danh sách sự kiện." };
        }
      } else if (call.name === 'get_weather') {
        functionResult = await getWeather(args.city);
      } else if (call.name === 'get_news') {
        functionResult = await getNews();
      }

      const safeResponse = (typeof functionResult === 'object' && functionResult !== null && !Array.isArray(functionResult)) 
        ? functionResult 
        : { result: functionResult };

      return {
        functionResponse: {
          name: call.name,
          response: safeResponse
        }
      };
    };

    while (response.functionCalls && response.functionCalls.length > 0) {
      const responseParts = await Promise.all(
        response.functionCalls.map((call) => executeSingleToolCall(call))
      );
      response = await chat.sendMessage({
        message: responseParts
      });
    }

    return response.text;
  } catch (error) {
    console.error("[AI Service Error]:", error);
    if (error.status === 429) {
      let delay = 60;
      const match = error.message && error.message.match(/retry in ([\d\.]+)s/);
      if (match && match[1]) {
        delay = Math.ceil(parseFloat(match[1]));
      }
      throw new Error(`RATE_LIMIT:${delay}`);
    }
    return "Xin lỗi, đã xảy ra lỗi trong lúc phân tích dữ liệu.";
  }
}

// Ham nay dung de phan tich cau lenh giong noi (Voice Command / Voice Search) thanh JSON da y dinh:
// Ho tro: dieu huong chuc nang (navigate), tim kiem nhan vien/tai lieu/chuc nang (search), tao don nghi phep (leave_request), tao giai trinh cham cong (explanation_request)
async function parseVoiceToForm(text) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return { intent: 'unknown' };

  // Fallback rút gọn từ khóa tìm kiếm nếu không có AI hoặc AI quá tải
  const extractFallbackSearchQuery = (raw) => {
    return raw
      .replace(/^(hãy|vui lòng|cho tôi|giúp tôi|tôi muốn|mở|đi tới|đi đến|vào|chuyển sang|tìm kiếm|tìm|tra cứu|xem)\s+/gi, '')
      .replace(/^(trang|mục|phần|chức năng|phân hệ)\s+/gi, '')
      .trim() || raw;
  };

  if (!ai) {
    return { intent: 'search', query: extractFallbackSearchQuery(cleanText) };
  }

  try {
    const nowVN = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
    const todayDateVN = nowVN.slice(0, 10);
    const prompt = `Bạn là trợ lý điều khiển & tìm kiếm giọng nói thông minh (Voice Intent Parser) cho hệ thống quản trị nhân sự HRMS.
Người dùng vừa nói: "${cleanText}"
Thời điểm hiện tại (giờ Việt Nam UTC+7): ${nowVN}

Hãy phân loại câu nói vào ĐÚNG 1 trong 4 intent dưới đây và trả về DUY NHẤT một chuỗi JSON hợp lệ (không bọc \`\`\`json):

1. Nếu người dùng muốn MỞ / ĐI TỚI một trang chức năng cụ thể trong hệ thống:
Danh sách đường dẫn hợp lệ:
- "/" : Tổng quan, Dashboard, Trang chủ
- "/attendance" : Chấm công, Điểm danh, Check-in, Check-out, Lịch sử chấm công
- "/leave" : Nghỉ phép, Đơn nghỉ của tôi
- "/leave?tab=approval" : Duyệt đơn nghỉ phép, Theo dõi đơn nghỉ
- "/leave?tab=my-explanation" : Giải trình của tôi, Lịch sử giải trình
- "/leave?tab=explanation-approval" : Duyệt giải trình chấm công
- "/payroll" : Bảng lương, Phiếu lương, Tiền lương, Ứng lương, Tạm ứng
- "/employees" : Quản lý nhân viên, Danh sách nhân sự
- "/documents" : Kho tài liệu, Văn bản công ty
- "/policies" : Chính sách, Nội quy, Quy định công ty
- "/chat" : Tin nhắn, Trò chuyện, Mạng nội bộ, Chat
- "/events" : Lịch họp, Sự kiện
- "/ai-tools" : Công cụ AI, Kiểm tra lừa đảo, Xác thực tài liệu
- "/onboarding" : Onboarding, Hội nhập nhân viên mới
- "/profile" : Hồ sơ cá nhân, Tài khoản của tôi
- "/security" : Bảo mật, Nhật ký truy cập, Phân quyền RBAC, Web Filter
- "/settings" : Cài đặt hệ thống, Cấu hình, Phòng ban, Quản lý Menu Sidebar
JSON trả về:
{ "intent": "navigate", "path": "<đường_dẫn>", "label": "<tên chức năng tiếng Việt>" }

2. Nếu người dùng muốn TẠO ĐƠN XIN NGHỈ PHÉP cụ thể (có nhắc xin nghỉ ngày nào / buổi nào / lý do):
- "sáng": 08:00:00 đến 12:00:00; "chiều": 13:00:00 đến 17:00:00; cả ngày / không nói rõ buổi: 08:00:00 đến 17:00:00.
- leaveType: "Sick" (nếu ốm/khám bệnh), "Personal" (việc riêng/cưới hỏi), "Unpaid" (không lương), mặc định "Annual".
JSON trả về:
{ "intent": "leave_request", "leaveType": "Annual", "startDate": "YYYY-MM-DDTHH:mm:00", "endDate": "YYYY-MM-DDTHH:mm:00", "reason": "<lý do>" }

3. Nếu người dùng muốn TẠO ĐƠN GIẢI TRÌNH CHẤM CÔNG cụ thể (đi muộn, quên chấm công, về sớm kèm ngày/lý do):
- type: "Late" (đi muộn/trễ), "Missing_Punch" (quên chấm công/quên check-in/check-out), "Leave_Early" (về sớm).
- date: "YYYY-MM-DD" (mặc định hôm nay "${todayDateVN}" nếu không nói rõ ngày).
- reason: chỉ điền nếu người dùng nói rõ lý do, nếu người dùng KHÔNG nói lý do thì bắt buộc để chuỗi rỗng "".
JSON trả về:
{ "intent": "explanation_request", "date": "${todayDateVN}", "type": "Late", "reason": "<lý do hoặc chuỗi rỗng>" }

4. Nếu người dùng muốn TÌM KIẾM nhân viên, đồng nghiệp, nhắn tin cho ai đó, hoặc tìm từ khóa chung:
JSON trả về:
{ "intent": "search", "query": "<từ khóa cốt lõi đã lược bỏ các từ thừa như 'tìm', 'tìm kiếm', 'nhân viên'>" }`;

    const response = await ai.models.generateContent({
      model: AI_MODEL,
      contents: prompt,
    });
    
    const resultText = response.text.replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(resultText);
    if (!parsed || !parsed.intent || parsed.intent === 'unknown') {
      return { intent: 'search', query: extractFallbackSearchQuery(cleanText) };
    }
    return parsed;
  } catch (error) {
    console.error("[AI Voice Parser Error]:", error);
    // Kể cả khi AI bị Rate Limit 429 hoặc lỗi mạng, vẫn trả về tìm kiếm từ khóa để người dùng không bị gián đoạn!
    return { intent: 'search', query: extractFallbackSearchQuery(cleanText) };
  }
}

// Ham nay dung de phan tich doan tin nhan/email de phat hien lua dao, danh gia muc do rui ro va dua ra canh bao
async function detectScamText(text) {
  if (!ai) return { error: "AI chưa được cấu hình" };
  const prompt = `Bạn là chuyên gia phân tích bảo mật. Phân tích đoạn văn bản sau và cho biết:
1. Mức độ rủi ro lừa đảo: THẤP / TRUNG BÌNH / CAO / RẤT CAO
2. Loại lừa đảo (nếu có): giả mạo ngân hàng, chiếm đoạt tài khoản, trúng thưởng, giả cơ quan nhà nước, v.v.
3. Các dấu hiệu nghi vấn cụ thể
4. Gợi ý hành động cho người dùng

Văn bản cần phân tích:
"""${text}"""

Trả về JSON với format DUY NHẤT:
{
  "riskLevel": "THẤP|TRUNG BÌNH|CAO|RẤT CAO",
  "scamType": "...",
  "redFlags": ["...", "..."],
  "recommendation": "...",
  "confidence": 0-100
}`;

  try {
    const result = await ai.models.generateContent({
      model: AI_MODEL,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: { responseMimeType: 'application/json' }
    });
    return JSON.parse(result.text);
  } catch (error) {
    console.error("[AI Scam Detection Error]:", error);
    return { error: "Lỗi khi phân tích lừa đảo" };
  }
}

// Ham nay dung de nhan dien giay to tuy than (CCCD, Ho chieu) qua anh base64 bang Vision AI va phat hien gia mao
async function analyzeDocument(imageBase64, mimeType = 'image/jpeg') {
  if (!ai) return { error: "AI chưa được cấu hình" };
  
  // Extract base64 without data URL prefix if present
  let base64Data = imageBase64;
  if (imageBase64.includes('base64,')) {
    base64Data = imageBase64.split('base64,')[1];
  }

  const prompt = `Phân tích giấy tờ trong ảnh và kiểm tra tính hợp lệ:
1. Loại giấy tờ (CCCD, hộ chiếu, hóa đơn, v.v.)
2. Trích xuất thông tin chính (số ID, tên, ngày sinh, ngày cấp...)
3. Dấu hiệu bất thường: font chữ không đồng nhất, logo mờ/bị chỉnh sửa, thông tin mâu thuẫn
4. Đánh giá tổng thể: HỢP LỆ / NGHI NGỜ / GIẢ MẠO

Trả về JSON với format DUY NHẤT:
{
  "documentType": "...",
  "extractedInfo": { "id": "...", "name": "...", "dob": "..." },
  "anomalies": ["...", "..."],
  "verdict": "HỢP LỆ|NGHI NGỜ|GIẢ MẠO",
  "confidence": 0-100,
  "notes": "..."
}`;

  try {
    const result = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType, data: base64Data } },
          { text: prompt }
        ]
      }],
      config: { responseMimeType: 'application/json' }
    });
    return JSON.parse(result.text);
  } catch (error) {
    console.error("[AI Document Analysis Error]:", error);
    return { error: "Lỗi khi phân tích giấy tờ" };
  }
}

module.exports = { handleAIQuery, parseVoiceToForm, detectScamText, analyzeDocument };
