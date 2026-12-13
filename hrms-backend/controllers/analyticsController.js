const { Employee, Attendance, Payroll, Leave, SecurityViolation } = require('../models');
const { Op, fn, col, literal } = require('sequelize');
const { GoogleGenAI } = require('@google/genai');
const redisClient = require('../config/redisClient');
const { getVietnamDate } = require('../utils/dateUtils');

const CACHE_TTL = {
  OVERVIEW: 60,              // 1 phút
  ATTENDANCE_TREND: 120,     // 2 phút
  DEPARTMENT_ATTENDANCE: 120,// 2 phút
  LEAVE_STATS: 180,          // 3 phút
  PAYROLL_SUMMARY: 300,      // 5 phút
  AI_INSIGHTS: 600,          // 10 phút
};

const MAX_TREND_DAYS = 365;
const AI_PROMPT_RECORD_LIMIT = 50;
const NON_SYNTHETIC_LEAVE_FILTER = {
  [Op.or]: [
    { notes: null },
    { notes: { [Op.notLike]: 'Nghỉ phép được duyệt%' } }
  ]
};

// Chống cache stampede (nhiều manager mở Dashboard cùng lúc khi cache vừa hết hạn)
const inFlightRequests = new Map();

async function getOrSetCache(cacheKey, ttlSeconds, fetcher, forceRefresh = false) {
  if (!forceRefresh && redisClient?.isReady) {
    try {
      const cached = await redisClient.get(cacheKey);
      if (cached) {
        return JSON.parse(cached);
      }
    } catch (err) {
      console.warn(`[AnalyticsCache] Read error (${cacheKey}):`, err.message);
    }
  }

  if (inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey);
  }

  const promise = (async () => {
    const data = await fetcher();
    if (redisClient?.isReady) {
      try {
        await redisClient.setEx(cacheKey, ttlSeconds, JSON.stringify(data));
      } catch (err) {
        console.warn(`[AnalyticsCache] Write error (${cacheKey}):`, err.message);
      }
    }
    return data;
  })().finally(() => {
    inFlightRequests.delete(cacheKey);
  });

  inFlightRequests.set(cacheKey, promise);
  return promise;
}

function parseValidatedYear(yearRaw, fallbackYear) {
  if (yearRaw === undefined || yearRaw === null || yearRaw === '') {
    return { year: fallbackYear };
  }
  const parsed = Number(yearRaw);
  if (!Number.isInteger(parsed) || parsed < 2000 || parsed > 2100) {
    return { error: 'Năm thống kê không hợp lệ (phải là số nguyên từ 2000 đến 2100)' };
  }
  return { year: parsed };
}

function buildFallbackAIInsights(totalEmployees, lateCount, violationCount) {
  return {
    insights: [
      `Tổng nhân sự: ${totalEmployees}`,
      lateCount > 0 ? `Có ${lateCount} nhân sự đi muộn hôm nay.` : 'Hôm nay toàn thể nhân sự đúng giờ.',
      violationCount > 0 ? `Có ${violationCount} vi phạm bảo mật đang chờ duyệt.` : 'Không có vi phạm bảo mật nào tồn đọng.'
    ],
    suggestedActions: []
  };
}

// Controller phân tích dữ liệu và thống kê báo cáo toàn hệ thống HRMS
class AnalyticsController {
  // Lấy số liệu tổng quan: tổng nhân viên, số người đi làm hôm nay, đi trễ, nghỉ phép và tỷ lệ chấm công
  // GET /api/analytics/overview
  static async getOverview(req, res) {
    try {
      const today = getVietnamDate();
      const cacheKey = `analytics:overview:${today}`;

      const payload = await getOrSetCache(cacheKey, CACHE_TTL.OVERVIEW, async () => {
        const activeEmployeeInclude = {
          model: Employee,
          as: 'employee',
          where: { isDeleted: false, status: 'active' },
          attributes: [],
          required: true
        };

        const [totalEmployees, attendanceStatsRows, onLeaveToday] = await Promise.all([
          Employee.count({ where: { isDeleted: false, status: 'active' } }),
          // Gộp đếm presentToday & lateToday vào 1 query duy nhất + COUNT DISTINCT theo employeeId
          // Dùng findAll thay vì findOne để tránh Sequelize (MSSQL) tự chèn ORDER BY [Attendance].[id] gây lỗi 8127 với hàm tổng hợp
          Attendance.findAll({
            where: {
              date: today,
              status: { [Op.in]: ['Present', 'Late', 'Half-day'] },
              ...NON_SYNTHETIC_LEAVE_FILTER
            },
            include: [activeEmployeeInclude],
            attributes: [
              [literal("COUNT(DISTINCT [Attendance].[employeeId])"), 'presentToday'],
              [literal("COUNT(DISTINCT CASE WHEN [Attendance].[status] = 'Late' THEN [Attendance].[employeeId] END)"), 'lateToday']
            ],
            raw: true
          }),
          Leave.count({
            where: {
              status: 'Approved',
              startDate: { [Op.lte]: today },
              endDate: { [Op.gte]: today }
            },
            include: [activeEmployeeInclude],
            distinct: true,
            col: 'employeeId'
          })
        ]);

        const attendanceStats = attendanceStatsRows?.[0];
        const presentToday = parseInt(attendanceStats?.presentToday, 10) || 0;
        const lateToday = parseInt(attendanceStats?.lateToday, 10) || 0;
        const absentToday = Math.max(0, totalEmployees - presentToday - onLeaveToday);

        return {
          totalEmployees,
          presentToday,
          lateToday,
          onLeaveToday,
          absentToday,
          attendanceRate: totalEmployees > 0
            ? Math.min(100, Math.round((presentToday / totalEmployees) * 100))
            : 0,
        };
      });

      return res.json(payload);
    } catch (error) {
      console.error('Analytics overview error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Lấy xu hướng chấm công theo ngày (mặc định 30 ngày, giới hạn tối đa 365 ngày, bỏ qua T7 & CN)
  // GET /api/analytics/attendance-trend?days=30
  static async getAttendanceTrend(req, res) {
    try {
      const rawDays = req.query.days;
      let days = 30;
      if (rawDays !== undefined && rawDays !== null && rawDays !== '') {
        const parsedDays = Number(rawDays);
        if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > MAX_TREND_DAYS) {
          return res.status(400).json({
            message: `Số ngày thống kê không hợp lệ (chỉ chấp nhận số nguyên từ 1 đến ${MAX_TREND_DAYS})`
          });
        }
        days = parsedDays;
      }

      const todayVN = getVietnamDate();
      const cacheKey = `analytics:attendance-trend:${todayVN}:${days}`;

      const results = await getOrSetCache(cacheKey, CACHE_TTL.ATTENDANCE_TREND, async () => {
        const now = new Date();
        const workingDates = [];

        // Xác định danh sách ngày làm việc (trừ T7, CN) theo múi giờ Việt Nam
        for (let i = days - 1; i >= 0; i--) {
          const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
          const dateStr = getVietnamDate(d);

          const [y, m, dayNum] = dateStr.split('-').map(Number);
          const dayOfWeek = new Date(y, m - 1, dayNum, 12, 0, 0).getDay();

          if (dayOfWeek === 0 || dayOfWeek === 6) continue;

          const label = `${String(dayNum).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
          workingDates.push({ dateStr, label });
        }

        if (workingDates.length === 0) {
          return [];
        }

        const minDate = workingDates[0].dateStr;
        const maxDate = workingDates[workingDates.length - 1].dateStr;

        const attendanceCounts = await Attendance.findAll({
          where: {
            date: { [Op.between]: [minDate, maxDate] },
            status: { [Op.in]: ['Present', 'Late', 'Absent', 'Half-day'] },
            ...NON_SYNTHETIC_LEAVE_FILTER
          },
          attributes: [
            'date',
            'status',
            [fn('COUNT', col('id')), 'count']
          ],
          group: ['date', 'status'],
          raw: true
        });

        const countMap = {};
        for (const item of attendanceCounts) {
          const d = String(item.date).substring(0, 10);
          if (!countMap[d]) {
            countMap[d] = { Present: 0, Late: 0, Absent: 0 };
          }
          const cnt = parseInt(item.count, 10) || 0;
          if (item.status === 'Present' || item.status === 'Half-day') {
            countMap[d].Present += cnt;
          } else if (item.status === 'Late') {
            countMap[d].Late += cnt;
          } else if (item.status === 'Absent') {
            countMap[d].Absent += cnt;
          }
        }

        return workingDates.map(({ dateStr, label }) => {
          const dayCounts = countMap[dateStr] || { Present: 0, Late: 0, Absent: 0 };
          return {
            date: dateStr,
            label,
            present: dayCounts.Present,
            late: dayCounts.Late,
            absent: dayCounts.Absent
          };
        });
      });

      return res.json(results);
    } catch (error) {
      console.error('Attendance trend error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Tổng hợp chi phí lương, OT và khấu trừ theo 12 tháng trực tiếp bằng SQL GROUP BY (tối đa 12 dòng trả về)
  // GET /api/analytics/payroll-summary?year=2026
  static async getPayrollSummary(req, res) {
    try {
      const currentVNYear = Number(getVietnamDate().split('-')[0]);
      const { year, error } = parseValidatedYear(req.query.year, currentVNYear);
      if (error) {
        return res.status(400).json({ message: error });
      }

      const cacheKey = `analytics:payroll-summary:${year}`;

      const months = await getOrSetCache(cacheKey, CACHE_TTL.PAYROLL_SUMMARY, async () => {
        const aggregated = await Payroll.findAll({
          where: { periodYear: year },
          attributes: [
            'periodMonth',
            [literal('SUM(CASE WHEN [netSalary] > 0 THEN [netSalary] ELSE ISNULL([baseSalary], 0) END)'), 'totalNet'],
            [literal('SUM(ISNULL([overtimePay], 0))'), 'totalOT'],
            [literal('SUM(ISNULL([deductions], 0))'), 'totalDeduct'],
            [fn('COUNT', col('id')), 'headcount']
          ],
          group: ['periodMonth'],
          raw: true
        });

        const byMonth = {};
        for (const row of aggregated) {
          const m = parseInt(row.periodMonth, 10);
          if (m >= 1 && m <= 12) {
            byMonth[m] = {
              totalNet: parseFloat(row.totalNet) || 0,
              totalOT: parseFloat(row.totalOT) || 0,
              totalDeduct: parseFloat(row.totalDeduct) || 0,
              headcount: parseInt(row.headcount, 10) || 0,
            };
          }
        }

        const result = [];
        for (let m = 1; m <= 12; m++) {
          const d = byMonth[m] || { totalNet: 0, totalOT: 0, totalDeduct: 0, headcount: 0 };
          result.push({
            month: m,
            label: `T${m}`,
            totalNet: Math.round((d.totalNet / 1_000_000) * 10) / 10,
            totalOT: Math.round((d.totalOT / 1_000_000) * 10) / 10,
            totalDeduct: Math.round((d.totalDeduct / 1_000_000) * 10) / 10,
            headcount: d.headcount,
          });
        }
        return result;
      });

      return res.json(months);
    } catch (error) {
      console.error('Payroll summary error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Tính tỷ lệ đi làm chấm công theo từng phòng ban từ đầu tháng đến hôm nay
  // TỐI ƯU: JOIN & GROUP BY trực tiếp trong SQL (loại bỏ Op.in vượt giới hạn 2100 tham số MSSQL)
  // FIX LOGIC: Tính số ngày làm việc đã trôi qua tính đến hôm nay thay vì cả tháng
  // GET /api/analytics/department-attendance
  static async getDepartmentAttendance(req, res) {
    try {
      const todayVN = getVietnamDate();
      const cacheKey = `analytics:department-attendance:${todayVN}`;

      const results = await getOrSetCache(cacheKey, CACHE_TTL.DEPARTMENT_ATTENDANCE, async () => {
        const [yearStr, monthStr, dayStr] = todayVN.split('-');
        const currentYear = Number(yearStr);
        const currentMonth = Number(monthStr);
        const currentDay = Number(dayStr);
        const startDate = `${yearStr}-${monthStr}-01`;

        const deptExprEmployee = "ISNULL(NULLIF(LTRIM(RTRIM([department])), ''), N'Chưa phân')";
        const deptExprJoined = "ISNULL(NULLIF(LTRIM(RTRIM([employee].[department])), ''), N'Chưa phân')";

        const [deptHeadcounts, deptPresentCounts] = await Promise.all([
          Employee.findAll({
            where: { isDeleted: false, status: 'active' },
            attributes: [
              [literal(deptExprEmployee), 'department'],
              [fn('COUNT', col('id')), 'total']
            ],
            group: [literal(deptExprEmployee)],
            raw: true
          }),
          Attendance.findAll({
            where: {
              date: { [Op.between]: [startDate, todayVN] },
              status: { [Op.in]: ['Present', 'Late', 'Half-day'] },
              ...NON_SYNTHETIC_LEAVE_FILTER
            },
            include: [{
              model: Employee,
              as: 'employee',
              where: { isDeleted: false, status: 'active' },
              attributes: [],
              required: true
            }],
            attributes: [
              [literal(deptExprJoined), 'department'],
              [fn('COUNT', col('Attendance.id')), 'presentDays']
            ],
            group: [literal(deptExprJoined)],
            raw: true
          })
        ]);

        const presentByDept = {};
        for (const row of deptPresentCounts) {
          presentByDept[row.department] = parseInt(row.presentDays, 10) || 0;
        }

        // Tính số ngày làm việc đã trôi qua từ ngày 01 đến hôm nay (trừ T7, CN)
        let workingDaysElapsed = 0;
        for (let day = 1; day <= currentDay; day++) {
          const d = new Date(currentYear, currentMonth - 1, day, 12, 0, 0);
          if (d.getDay() !== 0 && d.getDay() !== 6) workingDaysElapsed++;
        }

        return deptHeadcounts.map((row) => {
          const total = parseInt(row.total, 10) || 0;
          const present = presentByDept[row.department] || 0;
          const expectedTotal = total * workingDaysElapsed;
          const rate = expectedTotal > 0 ? Math.round((present / expectedTotal) * 100) : 0;

          return {
            department: row.department,
            totalEmployees: total,
            headcount: total,
            presentDays: present,
            rate: Math.min(100, rate),
          };
        });
      });

      return res.json(results);
    } catch (error) {
      console.error('Department attendance error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Thống kê cơ cấu đơn xin nghỉ phép theo loại (Annual, Sick, Personal, Unpaid) trong năm
  // GET /api/analytics/leave-stats?year=2026
  static async getLeaveStats(req, res) {
    try {
      const currentVNYear = Number(getVietnamDate().split('-')[0]);
      const { year, error } = parseValidatedYear(req.query.year, currentVNYear);
      if (error) {
        return res.status(400).json({ message: error });
      }

      const cacheKey = `analytics:leave-stats:${year}`;

      const result = await getOrSetCache(cacheKey, CACHE_TTL.LEAVE_STATS, async () => {
        const yearStart = `${year}-01-01`;
        const yearEnd = `${year}-12-31`;

        const counts = await Leave.findAll({
          where: {
            status: { [Op.in]: ['Approved', 'Pending', 'Pending_Manager', 'Pending_HR', 'Pending_Admin'] },
            startDate: { [Op.lte]: yearEnd },
            endDate: { [Op.gte]: yearStart }
          },
          attributes: [
            'leaveType',
            [fn('COUNT', col('id')), 'count']
          ],
          group: ['leaveType'],
          raw: true
        });

        const meta = {
          Annual: { name: 'Phép năm', color: '#6366f1' },
          Sick: { name: 'Nghỉ ốm', color: '#f59e0b' },
          Personal: { name: 'Việc riêng', color: '#10b981' },
          Unpaid: { name: 'Không lương', color: '#ef4444' }
        };

        return counts
          .map((c) => ({
            name: meta[c.leaveType]?.name || c.leaveType,
            value: parseInt(c.count, 10) || 0,
            color: meta[c.leaveType]?.color || '#64748b'
          }))
          .filter((item) => item.value > 0);
      });

      return res.json(result);
    } catch (error) {
      console.error('Leave stats error:', error);
      return res.status(500).json({ message: 'Lỗi server' });
    }
  }

  // Gọi Google Gemini AI đưa ra nhận xét thông minh về tình hình nhân sự và đề xuất hành động
  // TỐI ƯU: Cache Redis 10 phút + chống gọi trùng song song + Promise.all + giới hạn bản ghi đưa vào prompt
  // GET /api/analytics/ai-insights?refresh=true
  static async getAIInsights(req, res) {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ message: 'Chưa cấu hình GEMINI_API_KEY' });
      }

      const today = getVietnamDate();
      const forceRefresh = req.query.refresh === 'true';
      const cacheKey = `analytics:ai-insights:${today}`;

      const aiResult = await getOrSetCache(
        cacheKey,
        CACHE_TTL.AI_INSIGHTS,
        async () => {
          const [totalEmployees, lateResult, violationResult] = await Promise.all([
            Employee.count({ where: { isDeleted: false, status: 'active' } }),
            Attendance.findAndCountAll({
              where: { date: today, status: 'Late' },
              include: [{
                model: Employee,
                as: 'employee',
                where: { isDeleted: false, status: 'active' },
                attributes: ['id', 'fullName', 'email', 'department'],
                required: true
              }],
              order: [['checkInTime', 'DESC']],
              limit: AI_PROMPT_RECORD_LIMIT
            }),
            SecurityViolation.findAndCountAll({
              where: { status: { [Op.in]: ['Pending', 'Submitted'] } },
              include: [{
                model: Employee,
                as: 'employee',
                attributes: ['id', 'fullName', 'email', 'department']
              }],
              order: [['blockedCount', 'DESC']],
              limit: AI_PROMPT_RECORD_LIMIT
            })
          ]);

          const lateCount = lateResult.count;
          const lateTodayRecords = lateResult.rows;
          const violationCount = violationResult.count;
          const pendingViolations = violationResult.rows;

          const deptLate = {};
          for (const r of lateTodayRecords) {
            if (!r.employee) continue;
            const d = r.employee.department || 'Chưa phân';
            deptLate[d] = (deptLate[d] || 0) + 1;
          }

          let promptData = `Dữ liệu hệ thống HRMS hôm nay (${today}):\n`;
          promptData += `- Tổng nhân sự: ${totalEmployees}\n`;
          promptData += `- Tổng số người đi muộn hôm nay: ${lateCount}\n`;
          if (lateTodayRecords.length > 0) {
            promptData += `- Phân bổ phòng ban đi muộn (mẫu ${lateTodayRecords.length}/${lateCount}): ${JSON.stringify(deptLate)}\n`;
            promptData += `- Danh sách tiêu biểu người đi muộn hôm nay: ${lateTodayRecords.filter((r) => r.employee).map((r) => `${r.employee.fullName} (${r.employee.email || 'N/A'})`).join(', ')}\n`;
          }

          promptData += `- Tổng số vi phạm bảo mật đang chờ xử lý (Pending/Submitted): ${violationCount}\n`;
          if (pendingViolations.length > 0) {
            promptData += `- Danh sách tiêu biểu người vi phạm bảo mật (top ${pendingViolations.length}/${violationCount}): ${pendingViolations.filter((v) => v.employee).map((v) => `${v.employee.fullName} (${v.employee.email || 'N/A'}) - ${v.blockedCount} lần chặn`).join(', ')}\n`;
          }

          const ai = new GoogleGenAI({ apiKey });
          const prompt = `Bạn là Giám đốc Nhân sự ảo của hệ thống HRMS. Dựa trên dữ liệu dưới đây, hãy đưa ra phân tích sắc bén và đề xuất hành động.
${promptData}

Yêu cầu trả về DUY NHẤT 1 chuỗi JSON (KHÔNG bọc trong \`\`\`json) với định dạng chính xác sau:
{
  "insights": [
    "Nhận xét 1 (ví dụ: Phòng IT đi muộn quá nhiều)",
    "Nhận xét 2 (ví dụ: Có 2 nhân viên vi phạm bảo mật nặng)"
  ],
  "suggestedActions": [
    {
      "action": "schedule_meeting",
      "target": "email1@example.com, email2@example.com",
      "label": "Tạo lịch họp khẩn với Nguyễn Văn A",
      "prefill": { "title": "Họp cảnh cáo đi muộn", "body": "Yêu cầu bạn tham gia họp để giải trình vấn đề đi muộn." }
    },
    {
      "action": "schedule_email",
      "target": "DEPT:IT",
      "label": "Gửi email nhắc nhở toàn phòng IT",
      "prefill": { "title": "Nhắc nhở nội quy", "body": "Mong các bạn chú ý giờ giấc đi làm." }
    }
  ]
}`;

          const response = await ai.models.generateContent({
            model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
            contents: prompt,
          });

          const rawText = typeof response?.text === 'string' ? response.text : '';
          let jsonStr = rawText.replace(/```json/gi, '').replace(/```/g, '').trim();
          const firstBrace = jsonStr.indexOf('{');
          const lastBrace = jsonStr.lastIndexOf('}');
          if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
            jsonStr = jsonStr.substring(firstBrace, lastBrace + 1);
          }

          try {
            const parsed = JSON.parse(jsonStr);
            if (Array.isArray(parsed?.insights) && Array.isArray(parsed?.suggestedActions)) {
              return parsed;
            }
          } catch (_) {
            // Fallback phía dưới nếu LLM trả JSON không hợp lệ
          }

          return buildFallbackAIInsights(totalEmployees, lateCount, violationCount);
        },
        forceRefresh
      );

      return res.json(aiResult);
    } catch (error) {
      console.error('AI Insights error:', error);
      return res.status(500).json({ message: 'Lỗi server khi phân tích AI' });
    }
  }
}

module.exports = AnalyticsController;
