import { Bell, Search, Sun, Moon, Menu, Mic, Loader2, Download } from 'lucide-react';
// import { LogOut, User } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useState, useRef, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { CommandPalette } from '../shared/CommandPalette';
import { io } from 'socket.io-client';
import { useThemeStore } from '../../stores/useThemeStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { toast } from '../../stores/useToastStore';
// import { Avatar } from '../ui/Avatar/Avatar';
import api from '../../services/api';
import { matchInstantVoiceCommand, stripVoiceCommandPrefixes } from '../../utils/voiceCommandMatcher';

interface TopbarProps {
  onToggleSidebar: () => void;
  sidebarCollapsed?: boolean;
}

export function Topbar({ onToggleSidebar, sidebarCollapsed = false }: TopbarProps) {
  const { theme, setTheme, lang, setLang } = useThemeStore();
  const { user, token } = useAuthStore();
  // const { logout } = useAuthStore();
  const { i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  // const [showDropdown, setShowDropdown] = useState(false);
  const [showNotifDropdown, setShowNotifDropdown] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [voicePaletteQuery, setVoicePaletteQuery] = useState('');
  const [notifications, setNotifications] = useState<any[]>([]);
  const employeesRef = useRef<any[]>([]);
  
  // Voice Smart Forms State
  const [isListening, setIsListening] = useState(false);
  const [isProcessingVoice, setIsProcessingVoice] = useState(false);
  const [cooldownVoice, setCooldownVoice] = useState(0);

  useEffect(() => {
    let timer: any;
    if (cooldownVoice > 0) {
      timer = setInterval(() => setCooldownVoice(prev => prev - 1), 1000);
    }
    return () => clearInterval(timer);
  }, [cooldownVoice]);

  // Page title mapping
  const getPageTitle = () => {
    const path = location.pathname;
    if (path === '/') return 'Tổng quan';
    if (path.startsWith('/employees')) return 'Quản lý Nhân viên';
    if (path.startsWith('/attendance') || path.startsWith('/explanation')) return 'Chấm công';
    if (path.startsWith('/leave')) return 'Nghỉ phép';
    if (path.startsWith('/payroll')) return 'Bảng lương';
    if (path.startsWith('/events')) return 'Lịch & Sự kiện';
    if (path.startsWith('/onboarding')) return 'Onboarding';
    if (path.startsWith('/ai-tools')) return 'Công cụ AI';
    if (path.startsWith('/feed')) return 'Bảng tin nội bộ';
    if (path.startsWith('/security')) return 'Bảo mật & Nhật ký';
    if (path.startsWith('/settings')) return 'Cài đặt';
    if (path.startsWith('/chat')) return 'Mạng nội bộ';
    if (path.startsWith('/documents')) return 'Kho tài liệu';
    if (path.startsWith('/policies')) return 'Chính sách';
    if (path.startsWith('/profile')) return 'Hồ sơ cá nhân';
    return 'Hệ thống Nhân sự';
  };

  // Listen for Cmd+K or Ctrl+K
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
  
  // const dropdownRef = useRef<HTMLDivElement>(null);
  const notifDropdownRef = useRef<HTMLDivElement>(null);
  const backendUrl = import.meta.env.VITE_API_URL ? import.meta.env.VITE_API_URL.replace(/\/api\/?$/, '') : window.location.origin;

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      // if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
      //   setShowDropdown(false);
      // }
      if (notifDropdownRef.current && !notifDropdownRef.current.contains(event.target as Node)) {
        setShowNotifDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    // Lấy danh sách nhân viên 1 lần để map tên
    api.get('/employees').then(res => {
      employeesRef.current = res.data.data || res.data;
    }).catch(console.error);
  }, []);

  useEffect(() => {
    if (!token || !user) return;
    
    const socket = io(backendUrl, {
      auth: { token }
    });

    // 1. Lắng nghe tin nhắn mới
    socket.on('receive_message', (data: any) => {
      if (data.senderId !== user.id?.toString()) {
        const sender = employeesRef.current.find(e => e.id.toString() === data.senderId?.toString());
        const senderName = sender ? sender.fullName : 'Đồng nghiệp';
        
        setNotifications(prev => [{
          id: Date.now() + Math.random(),
          type: 'chat',
          title: `Tin nhắn mới từ ${senderName}`,
          message: data.type === 'image' ? '[Hình ảnh]' : (data.content || '...'),
          link: `/chat?userId=${data.senderId}`,
          read: false,
          time: new Date()
        }, ...prev].slice(0, 10));
      }
    });

    // 2. Lắng nghe cảnh báo bảo mật (Dành cho admin)
    socket.on('new_access_log', (data: any) => {
      const isAdmin = user.role === 'admin' || user.roles?.some((r: any) => (typeof r === 'string' ? r : r.name) === 'admin');
      if (data.action === 'blocked' && isAdmin) {
        setNotifications(prev => [{
          id: Date.now() + Math.random(),
          type: 'security',
          title: 'Cảnh báo bảo mật',
          message: `Nhân viên ${(data.employee || data.Employee)?.fullName || 'Unknown'} truy cập web cấm.`,
          link: '/security',
          read: false,
          time: new Date()
        }, ...prev].slice(0, 10));
      }
    });

    // 3. Lắng nghe thông báo hệ thống chung (Họp, Công việc...)
    socket.on('new_notification', (data: any) => {
      setNotifications(prev => [{
        id: Date.now() + Math.random(),
        type: data.type || 'system',
        title: data.title,
        message: data.message,
        link: data.link || '/',
        read: false,
        time: new Date()
      }, ...prev].slice(0, 10));
      toast.info(data.title, data.message);
    });
    
    return () => {
      socket.disconnect();
    };
  }, [token, user, backendUrl]);

  useEffect(() => {
    const handleAddNotification = (e: any) => {
      const { type, title, message, link } = e.detail;
      setNotifications(prev => [{
        id: Date.now() + Math.random(),
        type: type || 'system',
        title,
        message,
        link: link || '/',
        read: false,
        time: new Date()
      }, ...prev].slice(0, 10));
    };

    window.addEventListener('add_notification', handleAddNotification);
    return () => window.removeEventListener('add_notification', handleAddNotification);
  }, []);

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  const toggleLang = () => {
    const newLang = lang === 'vi' ? 'en' : 'vi';
    setLang(newLang);
    i18n.changeLanguage(newLang);
  };

  // const handleLogout = () => {
  //   logout();
  //   toast.info('Đã đăng xuất');
  //   navigate('/login');
  // };

  const openSearchWithQuery = (queryStr: string) => {
    setVoicePaletteQuery(queryStr);
    setIsCommandPaletteOpen(true);
  };

  const handleVoiceCommand = () => {
    // @ts-ignore
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast.error("Trình duyệt của bạn không hỗ trợ nhận diện giọng nói (Web Speech API). Vui lòng dùng Chrome hoặc Edge.");
      return;
    }

    const normalizedRoles = [
      (user?.role || '').toLowerCase().replace(/\s+/g, '_'),
      ...(user?.roles || []).map((r: any) => (typeof r === 'string' ? r : r.name || '').toLowerCase().replace(/\s+/g, '_'))
    ];
    const isAdminUser = normalizedRoles.includes('admin');
    const canViewEmployees = normalizedRoles.some(r => ['admin', 'hr_manager', 'department_manager', 'team_lead', 'accountant'].includes(r));

    const recognition = new SpeechRecognition();
    recognition.lang = 'vi-VN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setIsListening(true);
      toast.info("Đang nghe... Hãy nói tên chức năng, nhân viên hoặc yêu cầu xin nghỉ/giải trình");
    };

    recognition.onresult = async (event: any) => {
      const text = (event.results[0][0].transcript || '').trim();
      setIsListening(false);
      if (!text) return;

      // Lớp 1: So khớp tức thì (0ms) các lệnh mở trang chức năng, đổi giao diện hoặc tìm người
      const localMatch = matchInstantVoiceCommand(text, { isAdmin: isAdminUser, canViewEmployees });
      if (localMatch.kind === 'navigate') {
        toast.success(`Đã mở: ${localMatch.label}`);
        navigate(localMatch.path);
        return;
      }
      if (localMatch.kind === 'theme') {
        setTheme(localMatch.mode);
        toast.success(`Đã chuyển sang giao diện ${localMatch.mode === 'dark' ? 'Tối' : 'Sáng'}`);
        return;
      }
      if (localMatch.kind === 'search') {
        toast.info(`Tìm kiếm: "${localMatch.query}"`);
        openSearchWithQuery(localMatch.query);
        return;
      }

      // Lớp 2: Gửi AI phân tích câu phức tạp (xin nghỉ phép kèm ngày/lý do, tạo giải trình, hoặc tìm kiếm thông minh)
      setIsProcessingVoice(true);
      toast.info(`Đã nghe: "${text}". Đang phân tích...`);

      try {
        const res = await api.post('/chat/parse-voice', { text });
        const data = res.data;

        if (data.intent === 'navigate' && data.path) {
          toast.success(`Đã mở: ${data.label || data.path}`);
          navigate(data.path);
        } else if (data.intent === 'leave_request') {
          toast.success("Đã điền sẵn Form xin nghỉ phép từ giọng nói!");
          navigate('/leave', { state: { voiceData: data } });
        } else if (data.intent === 'explanation_request') {
          toast.success("Đã điền sẵn Form giải trình chấm công từ giọng nói!");
          navigate('/leave?tab=my-explanation', { state: { voiceData: data } });
        } else {
          // Lớp 3: Luôn mở bảng Tìm kiếm nhanh với từ khóa rút gọn thay vì báo lỗi không hiểu
          const fallbackQuery = data.query || stripVoiceCommandPrefixes(text);
          toast.info(`Kết quả tìm kiếm cho: "${fallbackQuery}"`);
          openSearchWithQuery(fallbackQuery);
        }
      } catch (error: any) {
        console.error("Voice parse error", error);
        // Kể cả khi AI quá tải 429 vẫn mở ngay bảng tìm kiếm chức năng/nhân viên cho người dùng
        const fallbackQuery = stripVoiceCommandPrefixes(text);
        openSearchWithQuery(fallbackQuery);
      } finally {
        setIsProcessingVoice(false);
      }
    };

    recognition.onerror = (event: any) => {
      setIsListening(false);
      if (event.error !== 'no-speech') {
        toast.error(`Lỗi microphone: ${event.error}`);
      }
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    recognition.start();
  };

  return (
    <>
    <header className={`h-16 fixed top-0 right-0 left-0 ${sidebarCollapsed ? 'lg:left-[76px]' : 'lg:left-64'} bg-surface/95 backdrop-blur-xl border-b border-border/80 z-30 flex items-center justify-between gap-4 lg:gap-6 px-4 lg:px-6 transition-all duration-300`}>
      <div className="flex items-center gap-4 lg:gap-5 flex-1 min-w-0">
        <button 
          onClick={onToggleSidebar}
          className="lg:hidden p-2 -ml-2 text-text-sec hover:text-text-primary hover:bg-surface-alt rounded-md shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>
        
        {/* Tiêu đề trang (Dynamic Breadcrumb) */}
        <h1 className="text-lg font-bold hidden sm:block max-w-[180px] lg:max-w-[220px] shrink-0 truncate">
          {getPageTitle()}
        </h1>

        <div className="hidden md:flex items-center gap-2.5 flex-1 min-w-0">
          <div
            className="relative group cursor-pointer flex-1 min-w-0"
            onClick={() => openSearchWithQuery('')}
          >
            <div className="absolute inset-y-0 left-0 flex items-center pl-3.5 pointer-events-none text-text-muted group-hover:text-brand-500 transition-colors">
              <Search className="w-4 h-4" />
            </div>
            <input 
              readOnly
              type="text"
              className="w-full h-10 pl-10 pr-16 text-sm bg-surface-alt border border-border/60 rounded-lg cursor-pointer group-hover:bg-surface group-hover:border-brand-500/40 transition-all focus:outline-none placeholder:text-text-muted"
              placeholder="Tìm kiếm nhanh chức năng, nhân viên, tài liệu..." 
            />
            <div className="absolute inset-y-0 right-0 flex items-center pr-2.5 pointer-events-none">
              <kbd className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-medium text-text-muted bg-surface border border-border rounded-md opacity-80 group-hover:opacity-100 transition-opacity">
                <span className="text-[12px]">⌘</span>K
              </kbd>
            </div>
          </div>
          <button 
            onClick={handleVoiceCommand}
            disabled={isListening || isProcessingVoice || cooldownVoice > 0}
            className={`h-10 w-10 shrink-0 flex items-center justify-center rounded-lg border transition-all ${
              cooldownVoice > 0 ? 'bg-red-50 text-red-500 border-red-200 cursor-not-allowed' :
              isListening ? 'bg-red-50 text-red-500 border-red-200 animate-pulse' : 
              isProcessingVoice ? 'bg-brand-50 text-brand-500 border-brand-200' :
              'bg-surface-alt text-text-sec border-border/60 hover:text-brand-500 hover:bg-surface hover:border-brand-500/40'
            }`}
            title={cooldownVoice > 0 ? `Vui lòng đợi ${cooldownVoice}s` : "Điều khiển bằng giọng nói"}
          >
            {cooldownVoice > 0 ? (
              <span className="text-[10px] font-bold">{cooldownVoice}s</span>
            ) : isProcessingVoice ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Mic className="w-4 h-4" />
            )}
          </button>
          <a 
            href="/hrms-extension.zip" 
            download 
            className="h-10 px-3.5 shrink-0 flex items-center justify-center gap-1.5 rounded-lg bg-brand-500 text-white hover:bg-brand-600 transition-colors shadow-sm whitespace-nowrap"
            title="Tải tiện ích (Extension) bảo mật cho trình duyệt"
          >
            <Download className="w-4 h-4" />
            <span className="text-xs font-semibold hidden xl:block">Tải Extension</span>
          </a>
        </div>
      </div>

      <div className="flex items-center gap-3 lg:gap-5 shrink-0">
        <button 
          onClick={toggleLang}
          className="font-medium text-sm text-text-sec hover:text-brand-500 transition-colors"
        >
          {lang === 'vi' ? 'EN' : 'VI'}
        </button>

        <button 
          onClick={toggleTheme}
          className="p-2 text-text-sec hover:text-brand-500 hover:bg-surface-alt rounded-full transition-colors"
        >
          {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
        </button>

        <div className="relative" ref={notifDropdownRef}>
          <button 
            onClick={() => setShowNotifDropdown(!showNotifDropdown)}
            className="relative p-2 text-text-sec hover:text-brand-500 hover:bg-surface-alt rounded-full transition-colors"
          >
            <Bell className="w-5 h-5" />
            {notifications.filter(n => !n.read).length > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-red-500 rounded-full ring-2 ring-surface animate-pulse"></span>
            )}
          </button>

          {showNotifDropdown && (
            <div className="absolute right-0 mt-2 w-[400px] max-w-[calc(100vw-2rem)] bg-surface border border-border rounded-lg shadow-lg z-50 animate-slide-up flex flex-col overflow-hidden">
              <div className="px-4 py-3 border-b border-border font-bold text-sm flex justify-between items-center bg-surface-alt/50">
                <span>Thông báo mới ({notifications.filter(n => !n.read).length})</span>
                {notifications.length > 0 && (
                  <button 
                    onClick={() => setNotifications(prev => prev.map(n => ({...n, read: true})))}
                    className="text-xs text-brand-500 hover:underline font-normal"
                  >
                    Đánh dấu đã đọc
                  </button>
                )}
              </div>
              <div className="max-h-[360px] overflow-y-auto">
                {notifications.length === 0 ? (
                  <div className="px-4 py-8 text-center text-sm text-text-muted flex flex-col items-center">
                    <Bell className="w-8 h-8 text-border mb-2 opacity-50" />
                    Không có thông báo nào.
                  </div>
                ) : (
                  notifications.map(notif => (
                    <button 
                      key={notif.id}
                      className={`w-full text-left px-4 py-3 border-b border-border hover:bg-surface-alt transition-colors flex items-start gap-3 ${!notif.read ? 'bg-brand-50/50 dark:bg-brand-900/10' : ''}`}
                      onClick={() => {
                        setNotifications(prev => prev.map(n => n.id === notif.id ? { ...n, read: true } : n));
                        setShowNotifDropdown(false);
                        if (notif.link && /^https?:\/\//i.test(notif.link)) {
                          window.open(notif.link, '_blank', 'noopener,noreferrer');
                        } else if (notif.link) {
                          navigate(notif.link);
                        }
                      }}
                    >
                      <div className="flex-1 min-w-0">
                        <p className={`text-sm whitespace-normal ${!notif.read ? 'font-semibold text-text-primary' : 'font-medium text-text-sec'}`}>{notif.title}</p>
                        <p className="text-xs text-text-muted whitespace-normal mt-0.5">{notif.message ? notif.message.replace(/ GMT\+\d{4} \([^)]+\)/g, '') : ''}</p>
                        <p className="text-[10px] text-brand-500 mt-1.5 font-medium">{new Date(notif.time).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</p>
                      </div>
                      {!notif.read && <div className="w-2 h-2 rounded-full bg-brand-500 mt-1.5 shrink-0"></div>}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Tạm ẩn phần tên/profile ở góc trên bên phải vì đã có thẻ hồ sơ ở góc dưới Sidebar
        <div className="h-8 w-px bg-border mx-1"></div>

        <div className="relative" ref={dropdownRef}>
          <button 
            onClick={() => setShowDropdown(!showDropdown)}
            className="flex items-center gap-2 hover:opacity-80 transition-opacity"
          >
            <Avatar size="sm" alt={user?.fullName || user?.name || 'User'} fallback={(user?.fullName || user?.name)?.charAt(0) || 'U'} status="online" />
            <span className="text-sm font-medium hidden md:block">{user?.fullName || user?.name || 'User'}</span>
          </button>

          {showDropdown && (
            <div className="absolute right-0 mt-2 w-48 bg-surface border border-border rounded-lg shadow-lg py-1 z-50 animate-slide-up">
              <div className="px-4 py-2 border-b border-border">
                <p className="text-sm font-medium">{user?.fullName || user?.name}</p>
                <p className="text-xs text-text-sec truncate">{user?.email}</p>
              </div>
              <button 
                className="w-full text-left px-4 py-2 text-sm text-text-primary hover:bg-surface-alt flex items-center gap-2"
                onClick={() => { setShowDropdown(false); navigate('/profile'); }}
              >
                <User className="w-4 h-4" /> Hồ sơ cá nhân
              </button>
              <button 
                className="w-full text-left px-4 py-2 text-sm text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 flex items-center gap-2"
                onClick={handleLogout}
              >
                <LogOut className="w-4 h-4" /> Đăng xuất
              </button>
            </div>
          )}
        </div>
        */}
      </div>
    </header>

    <CommandPalette 
      isOpen={isCommandPaletteOpen} 
      initialQuery={voicePaletteQuery}
      onClose={() => {
        setIsCommandPaletteOpen(false);
        setVoicePaletteQuery('');
      }} 
    />
    </>
  );
}
