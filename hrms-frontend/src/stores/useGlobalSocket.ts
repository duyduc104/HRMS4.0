import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { useAuthStore } from './useAuthStore';
import { useSettingsStore } from './useSettingsStore';
import { useNotificationStore, type NotificationActionMeta } from './useNotificationStore';
import { toast } from './useToastStore';
import api from '../services/api';

// Hook trung tam lang nghe cac su kien Realtime Socket.io va dieu phoi thong bao toan ung dung
// Giai thich code khong thuan:
// - Ket noi Socket.io Client truyen kem JWT token xac thuc, fallback tu dong giua WebSocket va HTTP Polling.
// - Phat hien dang nhap trung lap (Concurrent Login): So sanh loginTime trong sessionStorage voi socket payload de chi da phien cu, tranh loi da phien khi nguoi dung F5.
// - Tao modal canh bao truc tiep bang DOM JavaScript thuan (document.createElement) voi hieu ung backdrop-filter va bo dem nguoc countdown 5s.
// - Su dung CustomEvent (window.dispatchEvent) de ban su kien ngam den cac component chuong thong bao ma khong gay re-render thua.

// Ham nay dung de hien thi hop thoai canh bao dang nhap tu thiet bi khac voi bo dem nguoc 5 giay va nut dang xuat ngay
function showConcurrentLoginModal(message: string, onLogout: () => void) {
  // Neu da co modal thi khong tao them
  if (document.getElementById('concurrent-login-modal')) return;

  let countdown = 5;
  const overlay = document.createElement('div');
  overlay.id = 'concurrent-login-modal';
  overlay.style.cssText = `
    position: fixed; inset: 0; z-index: 99999;
    background: rgba(0,0,0,0.65); backdrop-filter: blur(4px);
    display: flex; align-items: center; justify-content: center;
    font-family: 'Inter', system-ui, sans-serif;
    animation: fadeIn 0.3s ease;
  `;

  const updateHTML = () => {
    overlay.innerHTML = `
      <style>@keyframes fadeIn { from { opacity:0 } to { opacity:1 } }</style>
      <div style="
        background: #1e1e2e; border: 1px solid #ef4444; border-radius: 16px;
        padding: 32px; max-width: 420px; width: 90%; text-align: center;
        box-shadow: 0 0 40px rgba(239,68,68,0.3);
      ">
        <div style="font-size: 48px; margin-bottom: 16px;">⚠️</div>
        <h2 style="color: #ef4444; font-size: 20px; font-weight: 700; margin-bottom: 12px;">
          Đăng nhập từ nơi khác
        </h2>
        <p style="color: #a1a1aa; font-size: 14px; margin-bottom: 24px; line-height: 1.6;">
          ${message}
        </p>
        <div style="
          font-size: 48px; font-weight: 800; color: #ef4444;
          margin-bottom: 8px; line-height: 1;
        ">${countdown}</div>
        <p style="color: #71717a; font-size: 13px; margin-bottom: 24px;">
          Tự động đăng xuất sau <b style="color:#f87171">${countdown} giây</b>
        </p>
        <div style="display: flex; justify-content: center;">
          <button id="concurrent-logout-btn" style="
            background: #ef4444; color: white; border: none; border-radius: 10px;
            padding: 12px 32px; font-size: 15px; font-weight: 600; cursor: pointer;
            transition: background 0.2s;
          " onmouseover="this.style.background='#dc2626'" onmouseout="this.style.background='#ef4444'">
            Đăng xuất ngay
          </button>
        </div>
      </div>
    `;
    document.getElementById('concurrent-logout-btn')?.addEventListener('click', () => {
      clearInterval(timer);
      overlay.remove();
      onLogout();
    });
  };

  updateHTML();
  document.body.appendChild(overlay);

  const timer = setInterval(() => {
    countdown--;
    if (countdown <= 0) {
      clearInterval(timer);
      overlay.remove();
      onLogout();
    } else {
      updateHTML();
    }
  }, 1000);
}

// Hook nay dung de khoi tao ket noi Socket.io toan cuc va lang nghe cac su kien tu may chu Backend
export function useGlobalSocket() {
  const { token, user, logout } = useAuthStore();
  const employeesRef = useRef<any[]>([]);

  useEffect(() => {
    useNotificationStore.getState().syncUser(user?.id);
  }, [user?.id]);

  useEffect(() => {
    if (!token) return;
    api
      .get('/employees')
      .then((res) => {
        employeesRef.current = res.data?.data || res.data || [];
      })
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    if (!token) return;

    const pushNotification = (
      payload: {
        type?: string;
        title: string;
        message: string;
        link?: string;
        actionMeta?: Partial<NotificationActionMeta>;
      },
      notifyChatbot = false
    ) => {
      const created = useNotificationStore.getState().addNotification(payload);
      if (notifyChatbot) {
        window.dispatchEvent(new CustomEvent('chatbot_realtime_notification', { detail: created }));
      }
      return created;
    };

    const formatRecordedTime = (isoOrTime?: string | null, statusLabel?: string) => {
      if (!isoOrTime) return statusLabel || undefined;
      const d = new Date(isoOrTime);
      if (!Number.isNaN(d.getTime())) {
        const t = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
        return statusLabel ? `Check-in lúc ${t} (${statusLabel})` : `Ghi nhận lúc ${t}`;
      }
      return isoOrTime;
    };

    // Kết nối tới backend theo cấu hình môi trường hoặc tự động theo origin hiện tại (chạy được cả local Vite proxy lẫn production HTTPS)
    const backendUrl = import.meta.env.VITE_API_URL
      ? import.meta.env.VITE_API_URL.replace(/\/api\/?$/, '')
      : window.location.origin;
    const socket = io(backendUrl, {
      auth: { token },
      extraHeaders: { 'ngrok-skip-browser-warning': 'true' },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 10000,
    });

    socket.on('connect', () => {
      console.log('[GlobalSocket] Connected to server');
    });

    // CẬP NHẬT CẤU HÌNH HỆ THỐNG REALTIME (GPS Remote, Ca làm việc, ...)
    socket.on('settings_updated', () => {
      useSettingsStore.getState().fetchSettings();
    });

    // LEAVE REQUESTS
    socket.on('new_leave_request', (data: any) => {
      pushNotification(
        {
          type: 'leave',
          title: data.title,
          message: data.message,
          link: '/leave?tab=approval',
          actionMeta: {
            actionType: 'review_leave',
            targetPath: '/leave?tab=approval',
            itemId: data.leave?.id,
          },
        },
        true
      );
      window.dispatchEvent(new CustomEvent('hrms_leave_updated'));
    });

    socket.on('leave_status_updated', (data: any) => {
      const isRejected = data.leave?.status === 'Rejected';
      const currentUserId = useAuthStore.getState().user?.id;
      const isMyLeave = !data.leave?.employeeId || String(data.leave.employeeId) === String(currentUserId);
      const link = isMyLeave ? '/leave?tab=my-leave' : '/leave?tab=approval';

      pushNotification(
        {
          type: 'leave',
          title: data.title,
          message: data.message,
          link,
          actionMeta: isRejected && isMyLeave
            ? {
                actionType: 'prefill_leave',
                targetPath: '/leave?tab=my-leave',
                leaveType: data.leave?.leaveType || 'Annual',
                startDate: data.leave?.startDate,
                endDate: data.leave?.endDate,
              }
            : {
                actionType: isMyLeave ? 'navigate' : 'review_leave',
                targetPath: link,
                itemId: data.leave?.id,
              },
        },
        isRejected && isMyLeave
      );
      window.dispatchEvent(new CustomEvent('hrms_leave_updated'));
    });

    // EXPLANATIONS
    socket.on('new_explanation_request', (data: any) => {
      pushNotification(
        {
          type: 'explanation',
          title: data.title,
          message: data.message,
          link: '/leave?tab=explanation-approval',
          actionMeta: {
            actionType: 'review_explanation',
            targetPath: '/leave?tab=explanation-approval',
            itemId: data.explanation?.id,
            date: data.explanation?.date,
          },
        },
        true
      );
      window.dispatchEvent(new CustomEvent('hrms_explanation_updated'));
    });

    socket.on('explanation_status_updated', (data: any) => {
      const isRejected = data.explanation?.status === 'Rejected';
      const currentUserId = useAuthStore.getState().user?.id;
      const isMyExp = !data.explanation?.employeeId || String(data.explanation.employeeId) === String(currentUserId);
      const link = isMyExp ? '/leave?tab=my-explanation' : '/leave?tab=explanation-approval';

      pushNotification(
        {
          type: 'explanation',
          title: data.title,
          message: data.message,
          link,
          actionMeta: isRejected && isMyExp
            ? {
                actionType: 'prefill_explanation',
                targetPath: '/leave?tab=my-explanation',
                date: data.explanation?.date,
                explanationType: data.explanation?.type || 'Late',
              }
            : {
                actionType: isMyExp ? 'navigate' : 'review_explanation',
                targetPath: link,
                itemId: data.explanation?.id,
              },
        },
        isRejected && isMyExp
      );
      window.dispatchEvent(new CustomEvent('hrms_explanation_updated'));
    });

    // TIN NHẮN NỘI BỘ REALTIME
    socket.on('receive_message', (data: any) => {
      const currentUser = useAuthStore.getState().user;
      if (currentUser && String(data.senderId) !== String(currentUser.id) && data.senderId !== 'ai-bot') {
        const sender = employeesRef.current.find((e) => String(e.id) === String(data.senderId));
        const senderName = sender ? sender.fullName : 'Đồng nghiệp';
        pushNotification({
          type: 'chat',
          title: `Tin nhắn mới từ ${senderName}`,
          message: data.type === 'image' ? '[Hình ảnh]' : data.content || '...',
          link: `/chat?userId=${data.senderId}`,
        });
      }
    });

    // CẢNH BÁO TRUY CẬP WEB CẤM (DÀNH CHO ADMIN)
    socket.on('new_access_log', (data: any) => {
      const currentUser = useAuthStore.getState().user;
      if (!currentUser) return;
      const isAdmin =
        currentUser.role === 'admin' ||
        currentUser.roles?.some((r: any) => (typeof r === 'string' ? r : r.name) === 'admin');
      if (data.action === 'blocked' && isAdmin) {
        pushNotification({
          type: 'security',
          title: 'Cảnh báo bảo mật',
          message: `Nhân viên ${(data.employee || data.Employee)?.fullName || 'Unknown'} truy cập web cấm.`,
          link: '/security',
        });
      }
    });

    // THÔNG BÁO HỆ THỐNG CHUNG (HỌP, NHẮC GIẢI TRÌNH CRON, BẢNG LƯƠNG, EMAIL...)
    socket.on('new_notification', (data: any) => {
      const meta = data.meta || {};
      const notif = pushNotification(
        {
          type: data.type || 'system',
          title: data.title,
          message: data.message,
          link: data.link || '/',
          actionMeta: meta.actionType
            ? {
                actionType: meta.actionType,
                targetPath: data.link || '/leave?tab=my-explanation',
                date: meta.date,
                explanationType: meta.explanationType,
                recordedTime: formatRecordedTime(meta.checkInTime, 'Đi muộn'),
                employeeName: meta.employeeName,
              }
            : undefined,
        },
        true
      );
      toast.info(notif.title, notif.message);
    });

    // AI PROACTIVE MESSAGES & QUEUE RESPONSES
    socket.on('ai_proactive_message', (data: any) => {
      window.dispatchEvent(new CustomEvent('ai_proactive_message', { detail: data }));
    });

    socket.on('ai_response', (data: any) => {
      window.dispatchEvent(new CustomEvent('ai_response', { detail: data }));
    });

    // CẢNH BÁO CHẤM CÔNG (LATE/ABSENT/MISSING CHECKOUT)
    socket.on('hrms_attendance_warning', (data: any) => {
      toast.error('CẢNH BÁO VI PHẠM', data.message);
      const currentUser = useAuthStore.getState().user;
      const expType = data.suggestedExplanationType || (data.lateCount > 0 ? 'Late' : 'Missing_Punch');
      const statusLabel = expType === 'Late' ? 'Đi muộn' : 'Quên chấm công';
      pushNotification(
        {
          type: 'attendance_warning',
          title: 'Cảnh báo vi phạm chấm công',
          message: data.message,
          link: '/leave?tab=my-explanation',
          actionMeta: {
            actionType: 'prefill_explanation',
            targetPath: '/leave?tab=my-explanation',
            date: data.latestViolationDate || new Date().toLocaleDateString('en-CA'),
            explanationType: expType,
            recordedTime: formatRecordedTime(data.latestCheckInTime, statusLabel),
            proposedCheckIn: '08:00',
            proposedCheckOut: '17:00',
            employeeName: data.employeeName || currentUser?.fullName || currentUser?.name || '',
            department: data.department || (currentUser as any)?.department || '',
          },
        },
        true
      );
    });

    // CẢNH BÁO BẢO MẬT
    socket.on('security_warning', (data: any) => {
      toast.error(data.title, data.message);
      pushNotification({
        type: 'security',
        title: data.title,
        message: data.message,
        link: '/blocked-warning',
      });
    });

    // ADMIN: CÓ GIẢI TRÌNH MỚI NỘP
    socket.on('new_violation_submitted', (data: any) => {
      toast.info('📬 GIẢI TRÌNH MỚI', 
        `${data.employeeName} vừa nộp một giải trình vi phạm cần duyệt!`);
      window.dispatchEvent(new CustomEvent('new_violation_submitted', { detail: data }));
    });

    // KẾT QUẢ DUYỆT GIẢI TRÌNH VI PHẠM BẢO MẬT (MỞ KHÓA REALTIME)
    socket.on('violation_reviewed', (data: any) => {
      window.dispatchEvent(new CustomEvent('violation_reviewed', { detail: data }));
    });

    // ADMIN YÊU CẦU GIẢI TRÌNH VI PHẠM REALTIME (BẬT FORM GIẢI TRÌNH NGAY CHO NHÂN VIÊN)
    socket.on('violation_required', (data: any) => {
      window.dispatchEvent(new CustomEvent('violation_required', { detail: data }));
    });

    // AI PHÁT HIỆN BẤT THƯỜNG ACCESS LOG → cảnh báo Admin
    socket.on('security_anomaly_alert', (data: any) => {
      toast.error('🚨 PHÁT HIỆN BẤT THƯỜNG', 
        `${data.employee?.fullName} đã truy cập ${data.blockedCount} URL bị cấm hôm nay!`);
      pushNotification({
        type: 'security',
        title: '🚨 Bất thường Access Log',
        message: `${data.employee?.fullName}: ${data.blockedCount} URL blocked`,
        link: '/security',
      });
    });

    // AUTO-LOGOUT THÔNG BÁO ADMIN
    socket.on('security_alert_auto_logout', (data: any) => {
      toast.error('🔒 AUTO-LOGOUT BẢO MẬT', 
        `${data.employee?.fullName} đã bị tự động đăng xuất!`);
      pushNotification({
        type: 'security',
        title: '🔒 Auto-Logout',
        message: `${data.employee?.fullName} bị logout do vi phạm`,
        link: '/security',
      });
    });

    // AI PHÂN TÍCH URL (từ Bull Queue, đến sau vài giây)
    socket.on('security_ai_analysis', (data: any) => {
      toast.info('🤖 AI Phân tích bảo mật', 
        `${data.employeeName}: Mức rủi ro ${data.analysis?.riskLevel}`);
      window.dispatchEvent(new CustomEvent('security_ai_analysis', { detail: data }));
    });

    // THÔNG BÁO CHÍNH SÁCH / SỰ KIỆN MỚI
    socket.on('new_policy_announcement', (data: any) => {
      const msg = data.message || `📢 Thông báo chính sách mới: ${data.policy?.title || ''}`;
      toast.info('CHÍNH SÁCH MỚI', msg);
      pushNotification(
        {
          type: 'policy',
          title: 'Thông báo chính sách mới',
          message: msg,
          link: '/policies',
        },
        true
      );
    });

    // ĐĂNG NHẬP TRÙNG TÀI KHOẢN
    socket.on('force_logout', (data: any) => {
      // Bỏ qua nếu sự kiện nhắm tới một tài khoản nhân viên khác
      const currentUserId = useAuthStore.getState().user?.id;
      if (data?.employeeId && currentUserId && String(data.employeeId) !== String(currentUserId)) {
        return;
      }

      // Đọc loginTime từ sessionStorage (riêng biệt theo từng cửa sổ trình duyệt, giữ nguyên khi F5)
      const currentLoginTime = parseInt(sessionStorage.getItem('hrms_session_login_time') || '0', 10);
      const newLoginTime = data?.loginTime || Date.now();

      console.log(`[GlobalSocket] force_logout: sessionLoginTime=${currentLoginTime}, newLoginTime=${newLoginTime}`);

      if (currentLoginTime >= newLoginTime) {
        // Đây là phiên MỚI - bỏ qua hoàn toàn (không bị đá khi F5)
        console.log('[GlobalSocket] Ignoring force_logout - this is the new session.');
        return;
      }

      // Đây là phiên CŨ - hiển thị modal cảnh báo với đếm ngược 5 giây
      showConcurrentLoginModal(
        data.message || 'Tài khoản của bạn vừa đăng nhập ở một nơi khác.',
        () => {
          logout();
          window.location.href = '/login';
        }
      );
    });

    // ADMIN FORCE LOGOUT (giữ lại chức năng admin đá nhân viên)
    socket.on('admin_force_logout', () => {
      toast.error('Đăng xuất', 'Admin đã đăng xuất phiên làm việc của bạn vì lý do bảo mật.');
      setTimeout(() => {
        logout();
        window.location.href = '/login';
      }, 1500);
    });

    return () => {
      socket.disconnect();
    };
  }, [token, logout]);
}


