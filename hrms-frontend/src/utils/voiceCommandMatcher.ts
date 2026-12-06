export function removeVietnameseTones(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export type LocalVoiceMatch =
  | { kind: 'navigate'; path: string; label: string }
  | { kind: 'search'; query: string }
  | { kind: 'theme'; mode: 'light' | 'dark' }
  | { kind: 'defer_to_ai' };

interface MatchContext {
  isAdmin?: boolean;
  canViewEmployees?: boolean;
}

const ACTION_PREFIX_REGEX =
  /^(hay|vui long|cho toi|giup toi|toi muon|mo|di toi|di den|vao|chuyen sang|chuyen toi|xem|tim kiem|tim|tra cuu|kiem tra|bat)\s+/i;

const TARGET_NOUN_PREFIX_REGEX =
  /^(trang|muc|phan|chuc nang|phan he|tab|man hinh|bang)\s+/i;

export function stripVoiceCommandPrefixes(raw: string): string {
  let cleaned = raw.trim();
  // Strip Vietnamese accented prefixes cleanly while preserving original accents of target keyword
  const accentedPrefix =
    /^(hãy|vui lòng|cho tôi|giúp tôi|tôi muốn|mở|đi tới|đi đến|vào|chuyển sang|chuyển tới|xem|tìm kiếm|tìm|tra cứu)\s+/i;
  const accentedNoun = /^(trang|mục|phần|chức năng|phân hệ|màn hình)\s+/i;
  for (let i = 0; i < 2; i++) {
    cleaned = cleaned.replace(accentedPrefix, '').trim();
    cleaned = cleaned.replace(accentedNoun, '').trim();
  }
  return cleaned || raw.trim();
}

export function matchInstantVoiceCommand(rawText: string, ctx: MatchContext = {}): LocalVoiceMatch {
  const norm = removeVietnameseTones(rawText);
  if (!norm) return { kind: 'search', query: '' };

  // 1. Nếu là câu tạo đơn xin nghỉ phép hoặc tạo giải trình có ngữ cảnh ngày/lý do -> chuyển cho AI bóc tách form
  const isLeaveFormSentence =
    (norm.includes('xin nghi') || norm.includes('tao don nghi') || norm.includes('nghi phep')) &&
    /(ngay|mai|hom|sang|chieu|tuan|thang|vi|do|ly do|om|benh|iec rieng|ban)/.test(norm);
  if (isLeaveFormSentence) {
    return { kind: 'defer_to_ai' };
  }

  const isExplanationFormSentence =
    (norm.includes('giai trinh') || norm.includes('tao giai trinh')) &&
    /(di muon|di tre|quen cham cong|quen check|ve som|hom nay|hom qua|ngay|vi|do|ket xe|mua)/.test(norm);
  if (isExplanationFormSentence) {
    return { kind: 'defer_to_ai' };
  }

  // 2. Đổi giao diện Sáng / Tối
  if (/(giao dien toi|che do toi|dark mode|nen toi)/.test(norm)) {
    return { kind: 'theme', mode: 'dark' };
  }
  if (/(giao dien sang|che do sang|light mode|nen sang)/.test(norm)) {
    return { kind: 'theme', mode: 'light' };
  }

  // 3. Tìm kiếm cụ thể đồng nghiệp / nhắn tin cho tên người
  const chatPersonMatch = rawText.match(/(?:nhắn tin cho|nhắn cho|chat với|trò chuyện với|tìm nhân viên|hồ sơ của)\s+(.+)/i);
  if (chatPersonMatch && chatPersonMatch[1]) {
    return { kind: 'search', query: chatPersonMatch[1].trim() };
  }

  // Làm sạch tiền tố điều hướng ("mở trang...", "vào mục...", "tìm chức năng...")
  let core = norm;
  for (let i = 0; i < 2; i++) {
    core = core.replace(ACTION_PREFIX_REGEX, '').trim();
    core = core.replace(TARGET_NOUN_PREFIX_REGEX, '').trim();
  }

  // 4. Bảng ánh xạ điều hướng nhanh 0ms tới toàn bộ chức năng trong hệ thống
  const routes: Array<{ keywords: string[]; path: string; label: string; adminOnly?: boolean; empViewOnly?: boolean }> = [
    { keywords: ['duyet don nghi', 'duyet nghi phep', 'theo doi don nghi'], path: '/leave?tab=approval', label: 'Duyệt / Theo dõi Đơn nghỉ' },
    { keywords: ['duyet giai trinh', 'theo doi giai trinh'], path: '/leave?tab=explanation-approval', label: 'Duyệt / Theo dõi Giải trình' },
    { keywords: ['giai trinh cua toi', 'lich su giai trinh', 'giai trinh cham cong', 'giai trinh'], path: '/leave?tab=my-explanation', label: 'Giải trình chấm công' },
    { keywords: ['nghi phep', 'don nghi', 'xin nghi'], path: '/leave', label: 'Nghỉ phép' },
    { keywords: ['ung luong', 'tam ung', 'xin ung luong'], path: '/payroll?tab=advance', label: 'Tạm ứng lương' },
    { keywords: ['bang luong', 'phieu luong', 'tien luong', 'luong', 'payroll', 'sepay'], path: '/payroll', label: 'Bảng lương' },
    { keywords: ['cham cong', 'diem danh', 'check in', 'check out', 'checkin', 'checkout'], path: '/attendance', label: 'Chấm công' },
    { keywords: ['quan ly nhan vien', 'danh sach nhan vien', 'nhan vien', 'nhan su'], path: '/employees', label: 'Quản lý nhân viên', empViewOnly: true },
    { keywords: ['kho tai lieu', 'tai lieu', 'van ban'], path: '/documents', label: 'Kho tài liệu' },
    { keywords: ['chinh sach', 'noi quy', 'quy dinh cong ty'], path: '/policies', label: 'Chính sách & Nội quy' },
    { keywords: ['mang noi bo', 'tro chuyen', 'tin nhan', 'chat noi bo', 'chat'], path: '/chat', label: 'Mạng nội bộ (Chat)' },
    { keywords: ['lich va su kien', 'lich hop', 'su kien', 'lich'], path: '/events', label: 'Lịch & Sự kiện' },
    { keywords: ['cong cu ai', 'ai tools', 'kiem tra lua dao', 'xac thuc tai lieu'], path: '/ai-tools', label: 'Công cụ AI' },
    { keywords: ['onboarding', 'hoi nhap'], path: '/onboarding', label: 'Onboarding' },
    { keywords: ['ho so ca nhan', 'thong tin ca nhan', 'tai khoan cua toi', 'ho so', 'profile'], path: '/profile', label: 'Hồ sơ cá nhân' },
    { keywords: ['bao mat', 'nhat ky truy cap', 'phan quyen', 'rbac', 'web filter'], path: '/security', label: 'Bảo mật & Phân quyền', adminOnly: true },
    { keywords: ['cai dat he thong', 'cai dat', 'cau hinh', 'quan ly menu', 'phong ban', 'quy dinh cham cong'], path: '/settings', label: 'Cài đặt hệ thống', adminOnly: true },
    { keywords: ['tong quan', 'dashboard', 'trang chu', 'man hinh chinh'], path: '/', label: 'Tổng quan (Dashboard)' }
  ];

  for (const r of routes) {
    if (r.adminOnly && !ctx.isAdmin) continue;
    if (r.empViewOnly && ctx.canViewEmployees === false) continue;
    if (r.keywords.some((kw) => core === kw || core.startsWith(kw + ' ') || core.endsWith(' ' + kw))) {
      return { kind: 'navigate', path: r.path, label: r.label };
    }
  }

  // Nếu câu ngắn tìm kiếm (VD: "tìm Đức", "tài liệu hợp đồng") -> thử gọi AI hoặc mở tìm kiếm
  return { kind: 'defer_to_ai' };
}
