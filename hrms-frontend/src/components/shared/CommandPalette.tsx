import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Search, User, LayoutDashboard, Settings, ShieldAlert, FileText, MessageCircle, Moon, Sun, LogOut, BookOpen, Bot, Share2, Calendar, Mic, Wallet, Clock } from 'lucide-react';
import api from '../../services/api';
import { useThemeStore } from '../../stores/useThemeStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { toast } from '../../stores/useToastStore';
import { removeVietnameseTones, stripVoiceCommandPrefixes } from '../../utils/voiceCommandMatcher';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  initialQuery?: string;
}

export function CommandPalette({ isOpen, onClose, initialQuery = '' }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [employees, setEmployees] = useState<any[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isVoiceListening, setIsVoiceListening] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  
  const navigate = useNavigate();
  const { theme, setTheme } = useThemeStore();
  const { logout, user } = useAuthStore();
  const { settings } = useSettingsStore();

  const normalizedRoles = [
    (user?.role || '').toLowerCase().replace(/\s+/g, '_'),
    ...(user?.roles || []).map((r: any) => (typeof r === 'string' ? r : r.name || '').toLowerCase().replace(/\s+/g, '_'))
  ];
  const canViewEmployees = normalizedRoles.some(r => ['admin', 'hr_manager', 'department_manager', 'team_lead', 'accountant'].includes(r));
  const isAdminUser = normalizedRoles.includes('admin');
  const isFeatureOn = (key: string) => settings[key] !== 'false';

  useEffect(() => {
    if (isOpen) {
      setQuery(initialQuery || '');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 100);
      
      // Fetch employees if not fetched yet
      if (employees.length === 0) {
        api.get('/employees').then(res => setEmployees(res.data.data || res.data)).catch(console.error);
      }
    }
  }, [isOpen, initialQuery]);

  const handlePaletteVoiceSearch = () => {
    // @ts-ignore
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast.error('Trình duyệt không hỗ trợ nhận diện giọng nói. Vui lòng dùng Chrome hoặc Edge.');
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = 'vi-VN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => setIsVoiceListening(true);
    recognition.onresult = (e: any) => {
      const spoken = e.results?.[0]?.[0]?.transcript || '';
      const cleaned = stripVoiceCommandPrefixes(spoken);
      setQuery(cleaned);
      setSelectedIndex(0);
      setIsVoiceListening(false);
    };
    recognition.onerror = () => setIsVoiceListening(false);
    recognition.onend = () => setIsVoiceListening(false);
    recognition.start();
  };

  const canApproveItems = normalizedRoles.some(r => ['admin', 'hr_manager', 'department_manager', 'team_lead'].includes(r));

  // Define static actions and pages (kèm từ khóa đồng nghĩa để tìm bằng giọng nói có dấu / không dấu)
  const staticItems = [
    { id: 'p1', type: 'page', title: 'Tổng quan (Dashboard)', keywords: 'trang chủ màn hình chính thống kê', icon: <LayoutDashboard className="w-4 h-4" />, action: () => navigate('/') },
    ...(isFeatureOn('ENABLE_POLICIES') ? [{ id: 'p2', type: 'page', title: 'Chính sách & Quy định', keywords: 'nội quy văn bản quy chế công ty', icon: <BookOpen className="w-4 h-4" />, action: () => navigate('/policies') }] : []),
    { id: 'p3', type: 'page', title: 'Kho tài liệu công ty', keywords: 'văn bản hợp đồng biểu mẫu hỏi đáp ai tài liệu', icon: <FileText className="w-4 h-4" />, action: () => navigate('/documents') },
    ...(isFeatureOn('ENABLE_CHAT') ? [{ id: 'p4', type: 'page', title: 'Mạng nội bộ (Chat)', keywords: 'tin nhắn trò chuyện nhắn tin đồng nghiệp', icon: <MessageCircle className="w-4 h-4" />, action: () => navigate('/chat') }] : []),
    { id: 'p5', type: 'page', title: 'Bảng tin nội bộ (Feed)', keywords: 'bài viết thông báo truyền thông', icon: <Share2 className="w-4 h-4" />, action: () => navigate('/feed') },
    { id: 'p6', type: 'page', title: 'Công cụ AI', keywords: 'kiểm tra lừa đảo scam xác thực tài liệu trợ lý ai', icon: <Bot className="w-4 h-4" />, action: () => navigate('/ai-tools') },
    ...(isFeatureOn('ENABLE_ONBOARDING') ? [{ id: 'p7', type: 'page', title: 'Onboarding', keywords: 'nhân viên mới hội nhập cccd ngân hàng', icon: <FileText className="w-4 h-4" />, action: () => navigate('/onboarding') }] : []),
    ...(isFeatureOn('ENABLE_EVENTS') ? [{ id: 'p8', type: 'page', title: 'Lịch & Sự kiện', keywords: 'lịch họp google meet hẹn giờ email', icon: <Calendar className="w-4 h-4" />, action: () => navigate('/events') }] : []),
    ...(canViewEmployees && isFeatureOn('ENABLE_EMPLOYEES') ? [
      { id: 'p9', type: 'page', title: 'Quản lý nhân viên', keywords: 'danh sách nhân sự phòng ban thêm nhân viên', icon: <User className="w-4 h-4" />, action: () => navigate('/employees') },
    ] : []),
    ...(isFeatureOn('ENABLE_ATTENDANCE') ? [{ id: 'p10', type: 'page', title: 'Chấm công', keywords: 'điểm danh check in check out khuôn mặt face id gps remote lịch sử chấm công', icon: <Clock className="w-4 h-4" />, action: () => navigate('/attendance') }] : []),
    ...(isFeatureOn('ENABLE_LEAVE') ? [
      { id: 'p11', type: 'page', title: 'Nghỉ phép & Đơn từ', keywords: 'xin nghỉ phép năm nghỉ ốm việc riêng', icon: <FileText className="w-4 h-4" />, action: () => navigate('/leave') },
      { id: 'p11_exp', type: 'page', title: 'Giải trình chấm công của tôi', keywords: 'đi muộn đi trễ quên chấm công về sớm giải trình', icon: <Clock className="w-4 h-4" />, action: () => navigate('/leave?tab=my-explanation') },
      ...(canApproveItems ? [
        { id: 'p11_app', type: 'page', title: 'Duyệt / Theo dõi Đơn nghỉ phép', keywords: 'phê duyệt nghỉ phép trưởng nhóm trưởng phòng', icon: <FileText className="w-4 h-4" />, action: () => navigate('/leave?tab=approval') },
        { id: 'p11_exp_app', type: 'page', title: 'Duyệt / Theo dõi Giải trình chấm công', keywords: 'phê duyệt giải trình điều chỉnh giờ công', icon: <Clock className="w-4 h-4" />, action: () => navigate('/leave?tab=explanation-approval') },
      ] : [])
    ] : []),
    ...(isFeatureOn('ENABLE_PAYROLL') ? [
      { id: 'p12', type: 'page', title: 'Bảng lương (Payroll)', keywords: 'phiếu lương tiền lương tính lương giải ngân sepay', icon: <Wallet className="w-4 h-4" />, action: () => navigate('/payroll') },
      { id: 'p12_adv', type: 'page', title: 'Ứng lương / Tạm ứng lương', keywords: 'xin ứng lương tạm ứng tiền lương', icon: <Wallet className="w-4 h-4" />, action: () => navigate('/payroll?tab=advance') },
    ] : []),
    { id: 'p13', type: 'page', title: 'Hồ sơ cá nhân', keywords: 'thông tin cá nhân tài khoản mật khẩu face id', icon: <User className="w-4 h-4" />, action: () => navigate('/profile') },
    ...(isAdminUser ? [
      { id: 'p14', type: 'page', title: 'Bảo mật & Phân quyền (RBAC / Web Filter)', keywords: 'nhật ký truy cập phân quyền vai trò vi phạm mở khóa', icon: <ShieldAlert className="w-4 h-4" />, action: () => navigate('/security') },
      { id: 'p15', type: 'page', title: 'Cài đặt hệ thống & Menu Sidebar', keywords: 'cấu hình công ty gps remote phòng ban quản lý menu sidebar', icon: <Settings className="w-4 h-4" />, action: () => navigate('/settings') }
    ] : []),
    { id: 'a1', type: 'action', title: `Đổi giao diện sang ${theme === 'dark' ? 'Sáng' : 'Tối'}`, keywords: 'dark mode light mode chế độ tối chế độ sáng màn hình', icon: theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />, action: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
    { id: 'a2', type: 'action', title: 'Đăng xuất', keywords: 'thoát tài khoản logout', icon: <LogOut className="w-4 h-4" />, action: () => { logout(); navigate('/login'); } }
  ];

  // Filter items based on accent-insensitive query
  const normQuery = removeVietnameseTones(query);

  const filteredStatic = staticItems.filter(item => {
    if (!normQuery) return true;
    const haystack = removeVietnameseTones(`${item.title} ${(item as any).keywords || ''}`);
    return haystack.includes(normQuery) || normQuery.split(' ').every(tok => haystack.includes(tok));
  });

  const matchedEmps = employees
    .filter(emp => {
      if (!normQuery) return false;
      const empHaystack = removeVietnameseTones(`${emp.fullName || ''} ${emp.username || ''} ${emp.code || ''} ${emp.department || ''}`);
      return empHaystack.includes(normQuery);
    })
    .slice(0, 5);

  const filteredEmployees = matchedEmps.flatMap(emp => [
    ...(canViewEmployees ? [{
      id: `profile_${emp.id}`,
      type: 'employee',
      title: `Hồ sơ nhân viên: ${emp.fullName} (${emp.department || 'Chưa phân phòng'})`,
      icon: <User className="w-4 h-4" />,
      action: () => navigate(`/employees/${emp.id}`)
    }] : []),
    {
      id: `chat_${emp.id}`,
      type: 'employee',
      title: `Nhắn tin cho ${emp.fullName}`,
      icon: <MessageCircle className="w-4 h-4" />,
      action: () => navigate(`/chat?userId=${emp.id}`)
    }
  ]);

  const results = [...filteredStatic, ...filteredEmployees];

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => (prev < results.length - 1 ? prev + 1 : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev => (prev > 0 ? prev - 1 : results.length - 1));
      } else if (e.key === 'Enter' && results.length > 0) {
        e.preventDefault();
        results[selectedIndex]?.action();
        onClose();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, results, selectedIndex, onClose]);

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-start justify-center pt-[15vh] px-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/45 backdrop-blur-xs" onClick={onClose}></div>
      
      {/* Modal */}
      <div className="relative w-full max-w-2xl bg-surface border border-border rounded-2xl shadow-2xl overflow-hidden animate-slide-up">
        {/* Search Input */}
        <div className="flex items-center px-4 py-3 border-b border-border bg-surface-alt">
          <Search className="w-5 h-5 text-text-muted mr-3 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            className="flex-1 bg-transparent border-0 text-lg outline-none focus:outline-none focus:ring-0 text-text-primary placeholder:text-text-muted"
            placeholder="Tìm kiếm ứng dụng, chức năng hoặc đồng nghiệp..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0); // Reset index on search
            }}
          />
          <button
            type="button"
            onClick={handlePaletteVoiceSearch}
            className={`mr-2 p-1.5 rounded-lg border transition-colors ${
              isVoiceListening
                ? 'bg-red-50 text-red-500 border-red-300 animate-pulse'
                : 'bg-surface text-text-sec border-border hover:text-brand-500 hover:border-brand-400'
            }`}
            title="Nói từ khóa tìm kiếm"
          >
            <Mic className="w-4 h-4" />
          </button>
          <kbd className="hidden sm:inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono text-text-muted bg-surface border border-border rounded">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div className="max-h-[400px] overflow-y-auto py-2">
          {results.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-text-muted">
              Không tìm thấy kết quả nào cho "{query}"
            </div>
          ) : (
            results.map((item, index) => {
              const isSelected = index === selectedIndex;
              return (
                <button
                  key={item.id}
                  className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-colors ${
                    isSelected ? 'bg-brand-50 dark:bg-brand-500/10 text-brand-600 dark:text-brand-400' : 'text-text-primary hover:bg-surface-alt'
                  }`}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={() => {
                    item.action();
                    onClose();
                  }}
                >
                  <div className={`p-1.5 rounded-md ${isSelected ? 'bg-brand-100 dark:bg-brand-500/20' : 'bg-surface-alt text-text-sec'}`}>
                    {item.icon}
                  </div>
                  <div className="flex-1">
                    <span className="font-medium text-sm">{item.title}</span>
                  </div>
                  {item.type === 'employee' && (
                    <span className="text-[10px] uppercase font-bold text-text-muted">Nhân viên</span>
                  )}
                  {item.type === 'action' && (
                    <span className="text-[10px] uppercase font-bold text-text-muted">Hành động</span>
                  )}
                </button>
              );
            })
          )}
        </div>
        
        {/* Footer */}
        <div className="px-4 py-2 border-t border-border bg-surface-alt flex items-center justify-between text-[11px] text-text-muted">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded border border-border bg-surface font-mono">↑</kbd>
              <kbd className="px-1.5 py-0.5 rounded border border-border bg-surface font-mono">↓</kbd>
              Điều hướng
            </span>
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 rounded border border-border bg-surface font-mono">↵</kbd>
              Chọn
            </span>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
