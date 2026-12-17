import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  MessageCircle,
  X,
  Send,
  Bot,
  Mic,
  Loader2,
  Maximize2,
  Minimize2,
  Trash2,
  Bell,
  ArrowRight,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import api from '../../services/api';
import { useAuthStore } from '../../stores/useAuthStore';
import { useNotificationStore, type AppNotification } from '../../stores/useNotificationStore';
import { toast } from '../../stores/useToastStore';
import { MiniLeaveForm } from './components/MiniLeaveForm';
import { ChatChart } from './components/ChatChart';
import {
  NotificationActionCard,
  type ExecuteNotificationPayload,
} from './components/NotificationActionCard';

interface Message {
  senderId: string;
  content: string;
}

const WELCOME_MESSAGE: Message = {
  senderId: 'ai-bot',
  content:
    'Chào bạn, tôi là trợ lý ảo HR. Tôi có thể đọc thông báo realtime và mở sẵn chức năng (như điền trước thông tin Giải trình) giúp bạn!',
};

function extractChatOpsBlocks(markdown: string): any[] {
  const blocks: any[] = [];
  const regex = /```chatops\s*([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    try {
      blocks.push(JSON.parse(match[1].trim()));
    } catch {
      // ignore malformed json
    }
  }
  return blocks;
}

export function ChatbotWidget() {
  const { isAuthenticated, user, token } = useAuthStore();
  const { notifications, markAsRead, markAllAsRead } = useNotificationStore();
  const location = useLocation();
  const navigate = useNavigate();

  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [showNotifPanel, setShowNotifPanel] = useState(false);

  const unreadNotifications = useMemo(
    () => notifications.filter((n) => !n.read),
    [notifications]
  );

  // Khóa lưu lịch sử theo đúng user + phiên đăng nhập (tránh lộ lịch sử khi đổi tài khoản trên cùng trình duyệt)
  const storageKey = useMemo(() => {
    if (!user?.id || !token) return '';
    try {
      const payload = JSON.parse(atob(token.split('.')[1]));
      return `hrms_chat_history_${user.id}_${payload.loginTime || payload.iat || 'default'}`;
    } catch {
      return `hrms_chat_history_${user.id}`;
    }
  }, [user?.id, token]);

  const [messages, setMessages] = useState<Message[]>([WELCOME_MESSAGE]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const loadingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const buildPayloadFromNotification = useCallback(
    (notif: AppNotification, executed = false): ExecuteNotificationPayload => {
      const meta = notif.actionMeta;
      const empName = meta.employeeName || user?.fullName || user?.name || '';
      const empDept = meta.department || (user as any)?.department || 'Chưa phân phòng';

      const titleMap: Record<string, string> = {
        prefill_explanation: 'Mở biểu mẫu Giải trình chấm công',
        prefill_leave: 'Mở biểu mẫu Xin nghỉ phép',
        review_explanation: 'Mở danh sách Duyệt giải trình',
        review_leave: 'Mở danh sách Duyệt đơn nghỉ',
        open_meeting: 'Mở Lịch sự kiện & Cuộc họp',
        navigate: `Mở chức năng: ${notif.title}`,
      };

      return {
        type: 'execute_notification',
        autoNavigate: false,
        executed,
        notificationId: notif.id,
        actionType: meta.actionType,
        targetPath: meta.targetPath || notif.link || '/',
        externalUrl: meta.externalUrl,
        title: titleMap[meta.actionType] || notif.title,
        prefill: {
          employeeName: empName,
          department: empDept,
          date: meta.date || new Date().toLocaleDateString('en-CA'),
          recordedTime: meta.recordedTime,
          proposedCheckIn: meta.proposedCheckIn || '08:00',
          proposedCheckOut: meta.proposedCheckOut || '17:00',
          explanationType: meta.explanationType || 'Late',
          leaveType: meta.leaveType || 'Annual',
          startDate: meta.startDate,
          endDate: meta.endDate,
          // Bắt buộc để trống lý do cho nhân viên tự điền
          reason: '',
          notificationTitle: notif.title,
        },
      };
    },
    [user]
  );

  const executeNotificationPayload = useCallback(
    (rawPayload: ExecuteNotificationPayload) => {
      if (!rawPayload) return;

      if (rawPayload.notificationId) {
        markAsRead(rawPayload.notificationId);
      }

      const safePayload: ExecuteNotificationPayload = {
        ...rawPayload,
        executed: true,
        prefill: {
          employeeName: rawPayload.prefill?.employeeName || user?.fullName || user?.name || '',
          department:
            rawPayload.prefill?.department || (user as any)?.department || 'Chưa phân phòng',
          date: rawPayload.prefill?.date || new Date().toLocaleDateString('en-CA'),
          recordedTime: rawPayload.prefill?.recordedTime,
          proposedCheckIn: rawPayload.prefill?.proposedCheckIn || '08:00',
          proposedCheckOut: rawPayload.prefill?.proposedCheckOut || '17:00',
          explanationType: rawPayload.prefill?.explanationType || 'Late',
          leaveType: rawPayload.prefill?.leaveType || 'Annual',
          startDate: rawPayload.prefill?.startDate,
          endDate: rawPayload.prefill?.endDate,
          notificationTitle: rawPayload.prefill?.notificationTitle || rawPayload.title,
          // TUYỆT ĐỐI để trống lý do khi mở form từ thông báo để nhân viên tự nhập
          reason: '',
        },
      };

      const target = safePayload.targetPath || '/';
      setShowNotifPanel(false);

      if (/^https?:\/\//i.test(target)) {
        window.open(target, '_blank', 'noopener,noreferrer');
        return;
      }

      navigate(target, { state: { chatbotPrefill: safePayload } });
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('hrms_chatbot_prefill', { detail: safePayload }));
      }, 80);

      if (safePayload.actionType === 'prefill_explanation') {
        toast.success(
          'Đã mở Giải trình & điền sẵn thông tin',
          'Họ tên, thời gian và loại vi phạm đã được điền trước. Vui lòng tự nhập Lý do!'
        );
      } else if (safePayload.actionType === 'prefill_leave') {
        toast.success(
          'Đã mở Đơn nghỉ phép & điền sẵn thông tin',
          'Vui lòng tự nhập Lý do xin nghỉ của bạn!'
        );
      }
    },
    [markAsRead, navigate, user]
  );

  // Khôi phục lịch sử khi đổi phiên đăng nhập
  useEffect(() => {
    if (!storageKey) {
      setMessages([WELCOME_MESSAGE]);
      return;
    }
    const saved = sessionStorage.getItem(storageKey);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setMessages(parsed);
          return;
        }
      } catch (e) {
        console.error('Failed to parse chat history', e);
      }
    }
    setMessages([WELCOME_MESSAGE]);
  }, [storageKey]);

  // Lưu lịch sử vào sessionStorage theo phiên hiện tại
  useEffect(() => {
    if (!storageKey) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(messages));
    } catch {}
  }, [messages, storageKey]);

  const isManagerOrAdmin = useMemo(() => {
    const r = (user?.role || '').toLowerCase();
    const rs = (user?.roles || []).map((x: any) =>
      (typeof x === 'string' ? x : x.name || '').toLowerCase()
    );
    return [r, ...rs].some((role) =>
      ['admin', 'hr_manager', 'department_manager', 'team_lead', 'accountant'].includes(role)
    );
  }, [user]);

  const getSuggestions = (pathname: string) => {
    const notifSuggestions: string[] = [];
    if (unreadNotifications.length > 0) {
      notifSuggestions.push(`Đọc ${unreadNotifications.length} thông báo mới của tôi`);
      const hasExplanationNotif = unreadNotifications.some(
        (n) => n.actionMeta?.actionType === 'prefill_explanation'
      );
      if (hasExplanationNotif) {
        notifSuggestions.push('Thực hiện giải trình theo thông báo mới nhất');
      } else {
        notifSuggestions.push('Thực hiện thông báo mới nhất');
      }
    }

    let base: string[];
    if (pathname === '/' || pathname.includes('/dashboard')) {
      base = isManagerOrAdmin
        ? [
            'Vẽ biểu đồ đi muộn 6 tháng gần nhất',
            'Vẽ biểu đồ quỹ lương các tháng trước',
            'Hôm nay có ai nghỉ phép không?',
          ]
        : [
            'Vẽ biểu đồ chuyên cần 6 tháng gần đây của tôi',
            'Tôi còn bao nhiêu ngày phép?',
            'Thời tiết hôm nay thế nào?',
          ];
    } else if (pathname.includes('/attendance')) {
      base = isManagerOrAdmin
        ? [
            'Vẽ sơ đồ đi muộn các tháng trước',
            'Tuần này những ai đi muộn?',
            'Tháng này tôi đi muộn mấy lần?',
          ]
        : [
            'Vẽ sơ đồ đi muộn 6 tháng gần đây của tôi',
            'Tháng này tôi đi muộn mấy lần?',
            'Mở biểu mẫu giải trình chấm công',
          ];
    } else if (pathname.includes('/leave')) {
      base = isManagerOrAdmin
        ? [
            'Vẽ biểu đồ nghỉ phép 6 tháng gần nhất',
            'Tôi còn bao nhiêu ngày phép?',
            'Xin nghỉ phép ngày mai',
          ]
        : ['Tôi còn bao nhiêu ngày phép?', 'Xin nghỉ phép ngày mai', 'Lịch sử nghỉ phép của tôi'];
    } else if (pathname.includes('/payroll')) {
      base = isManagerOrAdmin
        ? ['Vẽ sơ đồ quỹ lương 6 tháng gần nhất', 'Lương tháng này của tôi']
        : ['Vẽ biểu đồ lương 6 tháng gần đây của tôi', 'Lương tháng này của tôi'];
    } else if (pathname.includes('/events')) {
      base = ['Tôi có cuộc họp nào sắp tới không?', 'Lên lịch họp vào 15:00 ngày mai'];
    } else if (pathname.includes('/policies') || pathname.includes('/documents')) {
      base = ['Tìm tài liệu quy định công ty', 'Chính sách nghỉ phép'];
    } else {
      base = ['Thời tiết hôm nay thế nào?', 'Đọc tin tức mới nhất', 'Tôi còn bao nhiêu ngày phép?'];
    }

    return [...notifSuggestions, ...base].slice(0, 4);
  };

  const suggestions = getSuggestions(location.pathname);

  useEffect(() => {
    let timer: any;
    if (cooldown > 0) {
      timer = setInterval(() => setCooldown((prev) => prev - 1), 1000);
    }
    return () => clearInterval(timer);
  }, [cooldown]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen, isExpanded]);

  useEffect(() => {
    const clearPendingTimeout = () => {
      if (loadingTimeoutRef.current) {
        clearTimeout(loadingTimeoutRef.current);
        loadingTimeoutRef.current = null;
      }
    };

    const handleProactive = (e: any) => {
      setMessages((prev) => [...prev, { senderId: 'ai-bot', content: e.detail.content }]);
      setIsOpen(true);
    };

    // Khi có thông báo realtime mới từ Socket -> Chatbot tự đọc và tạo sẵn thẻ hành động trong khung chat
    const handleRealtimeNotification = (e: any) => {
      const notif = e.detail as AppNotification | undefined;
      if (!notif) return;

      const actionPayload = buildPayloadFromNotification(notif, false);
      const isExplanation = actionPayload.actionType === 'prefill_explanation';
      const introText = isExplanation
        ? `🔔 **Thông báo mới:** *${notif.title}*\n\n> ${notif.message}\n\nTôi có thể chuyển bạn thẳng vào **Giải trình chấm công** và điền sẵn họ tên, phòng ban, ngày/giờ vi phạm (để trống phần lý do cho bạn tự điền):`
        : `🔔 **Thông báo mới:** *${notif.title}*\n\n> ${notif.message}\n\nBạn có thể bấm nút bên dưới hoặc nhắn *"Thực hiện thông báo mới nhất"* để tôi mở chức năng tương ứng:`;

      const block = `${introText}\n\`\`\`chatops\n${JSON.stringify(actionPayload, null, 2)}\n\`\`\``;
      setMessages((prev) => [...prev, { senderId: 'ai-bot', content: block }]);
    };

    // Khi người dùng bấm nút "AI xử lý" trực tiếp trên chuông thông báo Topbar
    const handleExecuteFromTopbar = (e: any) => {
      const notif = e.detail as AppNotification | undefined;
      if (!notif) return;

      const actionPayload = buildPayloadFromNotification(notif, true);
      const confirmText =
        actionPayload.actionType === 'prefill_explanation'
          ? `✅ Tôi đã đọc thông báo **"${notif.title}"**, mở chức năng **Giải trình chấm công** và điền sẵn thông tin cá nhân & thời gian cho bạn. Vui lòng tự nhập **Lý do giải trình** trên màn hình!`
          : `✅ Tôi đã đọc thông báo **"${notif.title}"** và chuyển bạn tới chức năng tương ứng.`;

      const block = `${confirmText}\n\`\`\`chatops\n${JSON.stringify(actionPayload, null, 2)}\n\`\`\``;
      setMessages((prev) => [...prev, { senderId: 'ai-bot', content: block }]);
      setIsOpen(true);
      executeNotificationPayload(actionPayload);
    };

    const handleAIResponse = (e: any) => {
      clearPendingTimeout();
      let content = e.detail?.content || '';

      // Tự động mở rộng khung chat khi phản hồi có chứa biểu đồ để nhìn rõ ngay
      if (content.includes('"type": "chart"') || content.includes('"type":"chart"')) {
        setIsExpanded(true);
      }

      // Kiểm tra nếu AI trả về lệnh thực hiện thông báo / điều hướng điền sẵn biểu mẫu
      const opsBlocks = extractChatOpsBlocks(content);
      for (const op of opsBlocks) {
        if (op?.type === 'execute_notification' && op.autoNavigate !== false) {
          executeNotificationPayload(op as ExecuteNotificationPayload);
          // Đánh dấu executed=true trong khối chatops hiển thị để UI hiện trạng thái "Đã mở"
          const updatedOp: ExecuteNotificationPayload = {
            ...op,
            executed: true,
            prefill: { ...(op.prefill || {}), reason: '' },
          };
          content = content.replace(
            /```chatops\s*[\s\S]*?```/,
            `\`\`\`chatops\n${JSON.stringify(updatedOp, null, 2)}\n\`\`\``
          );
          break;
        }
      }

      setMessages((prev) => [...prev, { senderId: 'ai-bot', content }]);
      setIsLoading(false);
    };

    window.addEventListener('ai_proactive_message', handleProactive);
    window.addEventListener('ai_response', handleAIResponse);
    window.addEventListener('chatbot_realtime_notification', handleRealtimeNotification);
    window.addEventListener('chatbot_execute_notification', handleExecuteFromTopbar);
    return () => {
      clearPendingTimeout();
      window.removeEventListener('ai_proactive_message', handleProactive);
      window.removeEventListener('ai_response', handleAIResponse);
      window.removeEventListener('chatbot_realtime_notification', handleRealtimeNotification);
      window.removeEventListener('chatbot_execute_notification', handleExecuteFromTopbar);
    };
  }, [buildPayloadFromNotification, executeNotificationPayload]);

  if (!isAuthenticated) return null;

  const handleClearChat = () => {
    setMessages([WELCOME_MESSAGE]);
    if (storageKey) {
      sessionStorage.removeItem(storageKey);
    }
  };

  // Dự phòng thông minh tại Client nếu AI bị quá tải 429 khi người dùng hỏi đọc/thực hiện thông báo
  const tryLocalNotificationFallback = (queryText: string): boolean => {
    const lower = queryText.toLowerCase();
    const mentionsNotifOrExplain =
      lower.includes('thông báo') || lower.includes('giải trình');
    if (!mentionsNotifOrExplain) return false;

    const currentList = useNotificationStore.getState().notifications;
    const wantsExecute =
      lower.includes('thực hiện') ||
      lower.includes('xử lý') ||
      lower.includes('làm theo') ||
      lower.includes('mở') ||
      lower.includes('vào giải trình');

    if (wantsExecute) {
      const targetNotif =
        currentList.find(
          (n) => !n.read && (lower.includes('giải trình') ? n.actionMeta.actionType === 'prefill_explanation' : true)
        ) ||
        currentList.find((n) =>
          lower.includes('giải trình') ? n.actionMeta.actionType === 'prefill_explanation' : true
        );

      if (targetNotif) {
        const payload = buildPayloadFromNotification(targetNotif, true);
        executeNotificationPayload(payload);
        setMessages((prev) => [
          ...prev,
          {
            senderId: 'ai-bot',
            content: `✅ Đã thực hiện thông báo **"${targetNotif.title}"** và điền sẵn thông tin cho bạn (phần lý do để trống để bạn tự nhập):\n\`\`\`chatops\n${JSON.stringify(payload, null, 2)}\n\`\`\``,
          },
        ]);
        return true;
      }

      if (lower.includes('giải trình')) {
        const manualPayload: ExecuteNotificationPayload = {
          type: 'execute_notification',
          executed: true,
          actionType: 'prefill_explanation',
          targetPath: '/leave?tab=my-explanation',
          title: 'Mở biểu mẫu Giải trình chấm công',
          prefill: {
            employeeName: user?.fullName || user?.name || '',
            department: (user as any)?.department || 'Chưa phân phòng',
            date: new Date().toLocaleDateString('en-CA'),
            proposedCheckIn: '08:00',
            proposedCheckOut: '17:00',
            explanationType: 'Late',
            reason: '',
            notificationTitle: 'Yêu cầu từ Trợ lý AI',
          },
        };
        executeNotificationPayload(manualPayload);
        setMessages((prev) => [
          ...prev,
          {
            senderId: 'ai-bot',
            content: `✅ Tôi đã mở biểu mẫu **Giải trình chấm công** và điền sẵn thông tin nhân viên, ngày & thời gian cho bạn (phần lý do để trống):\n\`\`\`chatops\n${JSON.stringify(manualPayload, null, 2)}\n\`\`\``,
          },
        ]);
        return true;
      }
    }

    if (lower.includes('thông báo')) {
      if (currentList.length === 0) {
        setMessages((prev) => [
          ...prev,
          { senderId: 'ai-bot', content: 'Hiện tại bạn chưa có thông báo realtime mới nào.' },
        ]);
      } else {
        const summary = currentList
          .slice(0, 5)
          .map(
            (n, i) =>
              `${i + 1}. **${n.title}** ${n.read ? '*(Đã đọc)*' : '🔴 *(Mới)*'} — ${n.message}`
          )
          .join('\n');
        const topAction = buildPayloadFromNotification(currentList[0], false);
        setMessages((prev) => [
          ...prev,
          {
            senderId: 'ai-bot',
            content: `📬 **Các thông báo gần nhất của bạn:**\n\n${summary}\n\nBạn có thể bấm thực hiện ngay thông báo mới nhất bên dưới:\n\`\`\`chatops\n${JSON.stringify(topAction, null, 2)}\n\`\`\``,
          },
        ]);
      }
      return true;
    }

    return false;
  };

  const sendMessage = async (overrideText?: string) => {
    const textToSend = (overrideText ?? input).trim();
    if (!textToSend || isLoading) return;

    const historySnapshot = messages;
    const notificationsSnapshot = useNotificationStore.getState().notifications;

    setMessages((prev) => [...prev, { senderId: 'me', content: textToSend }]);
    if (overrideText === undefined) {
      setInput('');
    }
    setIsLoading(true);

    // Timeout an toàn 45 giây phòng trường hợp mất gói tin Socket
    if (loadingTimeoutRef.current) clearTimeout(loadingTimeoutRef.current);
    loadingTimeoutRef.current = setTimeout(() => {
      setIsLoading(false);
      if (!tryLocalNotificationFallback(textToSend)) {
        setMessages((prev) => [
          ...prev,
          {
            senderId: 'ai-bot',
            content: '⏱️ Phản hồi mất nhiều thời gian hơn dự kiến. Vui lòng thử gửi lại yêu cầu.',
          },
        ]);
      }
    }, 45000);

    try {
      await api.post('/chat/send', {
        receiverId: 'ai-bot',
        content: textToSend,
        history: historySnapshot,
        currentPath: location.pathname,
        notifications: notificationsSnapshot,
      });
    } catch (error: any) {
      if (loadingTimeoutRef.current) {
        clearTimeout(loadingTimeoutRef.current);
        loadingTimeoutRef.current = null;
      }
      setIsLoading(false);

      // Nếu người dùng hỏi đọc / thực hiện thông báo, vẫn xử lý mượt ngay tại Client kể cả khi AI bị Rate Limit 429
      if (tryLocalNotificationFallback(textToSend)) {
        return;
      }

      if (error.response?.status === 429) {
        const retryTime = error.response.data?.retryAfter || 36;
        setCooldown(retryTime);
        setMessages((prev) => [
          ...prev,
          {
            senderId: 'ai-bot',
            content: `Hệ thống AI đang quá tải (giới hạn miễn phí). Vui lòng đợi ${retryTime} giây trước khi gửi tiếp.`,
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          { senderId: 'ai-bot', content: 'Xin lỗi, hệ thống AI hiện không khả dụng.' },
        ]);
      }
    }
  };

  const startListening = () => {
    // @ts-ignore
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    const recognition = new SpeechRecognition();
    recognition.lang = 'vi-VN';
    recognition.interimResults = false;

    recognition.onstart = () => setIsListening(true);

    recognition.onresult = (event: any) => {
      const text = event.results[0][0].transcript;
      setIsListening(false);
      sendMessage(text);
    };

    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);

    recognition.start();
  };

  return (
    <div className="fixed bottom-6 right-6 z-50">
      {isOpen ? (
        <div
          className={`${
            isExpanded
              ? 'w-[92vw] sm:w-[520px] h-[620px] max-h-[85vh]'
              : 'w-80 sm:w-96 h-[500px] max-h-[82vh]'
          } bg-surface rounded-2xl shadow-2xl flex flex-col border border-border overflow-hidden animate-fade-in origin-bottom-right transition-all duration-200`}
        >
          {/* Header */}
          <div className="px-4 py-3.5 bg-brand-600 text-white flex justify-between items-center shadow-md z-10 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 bg-white/20 rounded-full flex items-center justify-center shrink-0">
                <Bot className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-sm leading-tight truncate">Trợ lý AI HRMS</h3>
                <p className="text-[10px] text-brand-100 truncate">
                  Đọc thông báo realtime & điền sẵn biểu mẫu
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setShowNotifPanel((v) => !v)}
                className={`relative px-2 py-1.5 rounded-lg transition-colors flex items-center gap-1 text-xs font-semibold ${
                  showNotifPanel ? 'bg-white text-brand-700' : 'hover:bg-white/20 text-white'
                }`}
                title="Xem & thực hiện thông báo realtime trong Chatbot"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifications.length > 0 && (
                  <span className="px-1.5 py-0.2 bg-red-500 text-white rounded-full text-[10px] leading-tight">
                    {unreadNotifications.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={handleClearChat}
                className="p-1.5 hover:bg-white/20 rounded-lg transition-colors"
                title="Làm mới đoạn chat"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsExpanded((v) => !v)}
                className="p-1.5 hover:bg-white/20 rounded-lg transition-colors"
                title={isExpanded ? 'Thu nhỏ khung chat' : 'Phóng to khung chat'}
              >
                {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 hover:bg-white/20 rounded-lg transition-colors"
                title="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Ngăn Thông báo Realtime tích hợp trực tiếp trong Chatbot */}
          {showNotifPanel && (
            <div className="bg-surface border-b border-border max-h-56 overflow-y-auto shrink-0 shadow-inner">
              <div className="px-3.5 py-2 bg-surface-alt/80 border-b border-border flex items-center justify-between text-xs">
                <span className="font-semibold text-text-primary">
                  🔔 Thông báo realtime ({unreadNotifications.length} chưa đọc)
                </span>
                {unreadNotifications.length > 0 && (
                  <button
                    type="button"
                    onClick={() => markAllAsRead()}
                    className="text-brand-600 hover:underline font-medium"
                  >
                    Đánh dấu đã đọc
                  </button>
                )}
              </div>
              {notifications.length === 0 ? (
                <div className="p-4 text-center text-xs text-text-muted">
                  Chưa có thông báo realtime nào trong phiên làm việc này.
                </div>
              ) : (
                notifications.slice(0, 8).map((notif) => (
                  <div
                    key={notif.id}
                    className={`px-3.5 py-2.5 border-b border-border/60 flex items-start justify-between gap-2.5 text-xs ${
                      !notif.read ? 'bg-brand-50/50 dark:bg-brand-950/20' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-text-primary truncate">{notif.title}</p>
                      <p className="text-text-muted line-clamp-2 mt-0.5">{notif.message}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const actionPayload = buildPayloadFromNotification(notif, true);
                        setMessages((prev) => [
                          ...prev,
                          {
                            senderId: 'ai-bot',
                            content: `✅ Đang thực hiện thông báo **"${notif.title}"** — thông tin nhân viên & thời gian đã được điền sẵn, phần **Lý do** để trống để bạn tự điền:\n\`\`\`chatops\n${JSON.stringify(actionPayload, null, 2)}\n\`\`\``,
                          },
                        ]);
                        executeNotificationPayload(actionPayload);
                      }}
                      className="shrink-0 px-2.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold inline-flex items-center gap-1 transition-colors"
                    >
                      <span>Thực hiện</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Body */}
          <div className="flex-1 p-4 overflow-y-auto bg-surface-alt/30 flex flex-col gap-3">
            {messages.map((m, i) => {
              const isMe = m.senderId === 'me';
              const hasRichBlock =
                !isMe &&
                (m.content.includes('"type": "chart"') ||
                  m.content.includes('"type":"chart"') ||
                  m.content.includes('"type": "execute_notification"') ||
                  m.content.includes('"type":"execute_notification"'));
              return (
                <div
                  key={i}
                  className={`flex flex-col ${
                    hasRichBlock ? 'w-[95%]' : 'max-w-[88%]'
                  } ${isMe ? 'self-end' : 'self-start'}`}
                >
                  <div
                    className={`px-4 py-2.5 rounded-2xl text-sm shadow-sm prose prose-sm dark:prose-invert max-w-none min-w-0 break-words overflow-x-auto ${
                      isMe
                        ? 'bg-brand-500 text-white rounded-tr-sm'
                        : 'bg-surface border border-border text-text-primary rounded-tl-sm'
                    }`}
                  >
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        a({ href, children, ...props }) {
                          if (href && href.startsWith('/')) {
                            return (
                              <Link to={href} {...props} className="text-brand-600 hover:underline">
                                {children}
                              </Link>
                            );
                          }
                          return (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-brand-600 hover:underline"
                              {...props}
                            >
                              {children}
                            </a>
                          );
                        },
                        p({ children }) {
                          return <p className="m-0 leading-relaxed">{children}</p>;
                        },
                        pre({ node, children, ...props }: any) {
                          const codeNode = node?.children?.[0];
                          const className = codeNode?.properties?.className;
                          const isChatops = Array.isArray(className)
                            ? className.includes('language-chatops')
                            : className === 'language-chatops';

                          if (isChatops) {
                            return <div className="not-prose w-full">{children}</div>;
                          }
                          return <pre {...props}>{children}</pre>;
                        },
                        code({ className, children, ...props }: any) {
                          const match = /language-(\w+)/.exec(className || '');
                          if (match && match[1] === 'chatops') {
                            try {
                              const data = JSON.parse(String(children));
                              if (data.type === 'leave_request') return <MiniLeaveForm data={data} />;
                              if (data.type === 'chart') return <ChatChart chartData={data.chartData} />;
                              if (data.type === 'execute_notification') {
                                return (
                                  <NotificationActionCard
                                    data={data as ExecuteNotificationPayload}
                                    onExecute={executeNotificationPayload}
                                  />
                                );
                              }
                            } catch (e) {
                              console.error('Lỗi parse ChatOps:', e);
                            }
                          }
                          return (
                            <code className={className} {...props}>
                              {children}
                            </code>
                          );
                        },
                      }}
                    >
                      {m.content}
                    </ReactMarkdown>
                  </div>
                </div>
              );
            })}

            {isLoading && (
              <div className="self-start px-4 py-2.5 rounded-2xl bg-surface border border-border text-text-muted text-sm flex items-center gap-2 rounded-tl-sm shadow-sm">
                <span className="w-2 h-2 bg-brand-500 rounded-full animate-bounce" />
                <span className="w-2 h-2 bg-brand-500 rounded-full animate-bounce delay-100" />
                <span className="w-2 h-2 bg-brand-500 rounded-full animate-bounce delay-200" />
              </div>
            )}

            {/* Contextual Suggestions */}
            {!isLoading && messages.length > 0 && messages[messages.length - 1].senderId === 'ai-bot' && (
              <div className="flex flex-wrap gap-2 mt-2 self-start animate-fade-in max-w-[95%]">
                <div className="w-full text-xs text-text-muted mb-0.5 ml-1 flex items-center gap-1">
                  ✨ Gợi ý nhanh:
                </div>
                {suggestions.map((sug, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => sendMessage(sug)}
                    className="text-xs bg-brand-50 hover:bg-brand-100 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 dark:hover:bg-brand-900/60 border border-brand-200 dark:border-brand-800 px-3 py-1.5 rounded-full transition-colors text-left"
                  >
                    {sug}
                  </button>
                ))}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Input */}
          <div className="p-3 bg-surface border-t border-border flex gap-2 shrink-0">
            {cooldown > 0 ? (
              <div className="flex-1 bg-red-50 text-red-500 border border-red-200 rounded-full px-4 py-2 text-sm flex items-center justify-center font-medium">
                Vui lòng đợi {cooldown}s để gửi tiếp...
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={startListening}
                  disabled={isLoading || isListening}
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                    isListening
                      ? 'bg-red-50 text-red-500 animate-pulse'
                      : 'bg-surface-alt text-text-muted hover:text-brand-500'
                  }`}
                  title="Nhập bằng giọng nói"
                >
                  {isListening ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
                </button>
                <input
                  className="flex-1 bg-surface-alt border border-border rounded-full px-4 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-brand-500 transition-shadow"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
                  placeholder="Đọc thông báo, mở giải trình hoặc hỏi dữ liệu..."
                  disabled={isLoading || isListening}
                />
                <button
                  id="chat-send-btn"
                  type="button"
                  onClick={() => sendMessage()}
                  disabled={!input.trim() || isLoading}
                  className="w-10 h-10 bg-brand-600 hover:bg-brand-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-white rounded-full flex items-center justify-center shrink-0 transition-colors shadow-sm"
                  title="Gửi"
                >
                  <Send className="w-4 h-4 ml-0.5" />
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="w-14 h-14 bg-brand-600 hover:bg-brand-700 text-white rounded-full shadow-lg flex items-center justify-center transition-transform hover:scale-110 active:scale-95 group relative"
          title="Mở Trợ lý AI"
        >
          <Bot className="w-7 h-7 group-hover:hidden" />
          <MessageCircle className="w-7 h-7 hidden group-hover:block" />
          {unreadNotifications.length > 0 ? (
            <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 bg-red-500 text-white text-[11px] font-bold border-2 border-white rounded-full flex items-center justify-center animate-bounce">
              {unreadNotifications.length}
            </span>
          ) : (
            <span className="absolute top-0 right-0 w-3.5 h-3.5 bg-green-500 border-2 border-white rounded-full" />
          )}
        </button>
      )}
    </div>
  );
}
