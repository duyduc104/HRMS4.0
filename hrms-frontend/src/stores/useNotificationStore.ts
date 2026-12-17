import { create } from 'zustand';

export type NotificationActionType =
  | 'prefill_explanation'
  | 'prefill_leave'
  | 'review_explanation'
  | 'review_leave'
  | 'open_meeting'
  | 'navigate';

export interface NotificationActionMeta {
  actionType: NotificationActionType;
  targetPath: string;
  externalUrl?: string;
  actionLabel?: string;
  date?: string; // YYYY-MM-DD
  recordedTime?: string;
  proposedCheckIn?: string;
  proposedCheckOut?: string;
  explanationType?: 'Late' | 'Missing_Punch' | 'Leave_Early';
  leaveType?: string;
  startDate?: string;
  endDate?: string;
  employeeName?: string;
  department?: string;
  itemId?: number | string;
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  link: string;
  read: boolean;
  time: string;
  actionMeta: NotificationActionMeta;
}

function extractDateFromText(text: string): string | undefined {
  if (!text) return undefined;
  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];

  const vnMatch = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (vnMatch) {
    const day = vnMatch[1].padStart(2, '0');
    const month = vnMatch[2].padStart(2, '0');
    const year = vnMatch[3];
    return `${year}-${month}-${day}`;
  }
  return undefined;
}

function detectExplanationType(text: string, fallback?: string): 'Late' | 'Missing_Punch' | 'Leave_Early' {
  if (fallback === 'Late' || fallback === 'Missing_Punch' || fallback === 'Leave_Early') {
    return fallback;
  }
  const lower = (text || '').toLowerCase();
  if (lower.includes('về sớm')) return 'Leave_Early';
  if (
    lower.includes('quên chấm công') ||
    lower.includes('check-out') ||
    lower.includes('checkout') ||
    lower.includes('vắng mặt')
  ) {
    return 'Missing_Punch';
  }
  return 'Late';
}

export function inferNotificationActionMeta(input: {
  type?: string;
  title?: string;
  message?: string;
  link?: string;
  actionMeta?: Partial<NotificationActionMeta>;
}): NotificationActionMeta {
  const combined = `${input.title || ''} ${input.message || ''}`;
  const lower = combined.toLowerCase();
  const rawLink = input.link || '/';
  const isExternalLink = /^https?:\/\//i.test(rawLink);
  const existing = input.actionMeta || {};

  if (existing.actionType && existing.targetPath) {
    return {
      ...existing,
      actionType: existing.actionType,
      targetPath: existing.targetPath,
    };
  }

  // 1. Thông báo yêu cầu / nhắc nhở / từ chối giải trình chấm công của nhân viên
  const isEmployeeExplanationNeeded =
    existing.actionType === 'prefill_explanation' ||
    input.type === 'attendance_warning' ||
    (lower.includes('giải trình') &&
      (lower.includes('nhắc') ||
        lower.includes('chưa giải trình') ||
        lower.includes('bị từ chối') ||
        lower.includes('cần giải trình'))) ||
    lower.includes('cảnh báo vi phạm chấm công') ||
    (input.type === 'attendance' && (lower.includes('đi trễ') || lower.includes('đi muộn') || lower.includes('quên chấm công')));

  if (isEmployeeExplanationNeeded && !rawLink.includes('explanation-approval')) {
    const parsedDate = existing.date || extractDateFromText(combined) || new Date().toLocaleDateString('en-CA');
    const expType = detectExplanationType(combined, existing.explanationType);
    return {
      ...existing,
      actionType: 'prefill_explanation',
      targetPath: '/leave?tab=my-explanation',
      actionLabel: 'Mở biểu mẫu Giải trình & điền sẵn thông tin',
      date: parsedDate,
      proposedCheckIn: existing.proposedCheckIn || '08:00',
      proposedCheckOut: existing.proposedCheckOut || '17:00',
      explanationType: expType,
    };
  }

  // 2. Đơn xin nghỉ phép bị từ chối -> hỗ trợ mở lại form xin nghỉ (để trống lý do mới)
  if (
    existing.actionType === 'prefill_leave' ||
    (lower.includes('đơn xin nghỉ') && lower.includes('bị từ chối'))
  ) {
    return {
      ...existing,
      actionType: 'prefill_leave',
      targetPath: '/leave?tab=my-leave',
      actionLabel: 'Mở biểu mẫu Tạo lại đơn nghỉ phép',
      leaveType: existing.leaveType || 'Annual',
    };
  }

  // 3. Quản lý duyệt giải trình
  if (rawLink.includes('explanation-approval')) {
    return {
      ...existing,
      actionType: 'review_explanation',
      targetPath: '/leave?tab=explanation-approval',
      actionLabel: 'Mở danh sách Duyệt giải trình',
    };
  }

  // 4. Quản lý duyệt nghỉ phép
  if (rawLink.includes('tab=approval')) {
    return {
      ...existing,
      actionType: 'review_leave',
      targetPath: '/leave?tab=approval',
      actionLabel: 'Mở danh sách Duyệt nghỉ phép',
    };
  }

  // 5. Lịch họp / Google Meet
  if ((input.type || '').toUpperCase() === 'MEETING' || isExternalLink) {
    return {
      ...existing,
      actionType: 'open_meeting',
      targetPath: '/events',
      externalUrl: isExternalLink ? rawLink : existing.externalUrl,
      actionLabel: isExternalLink ? 'Mở Lịch sự kiện & Phòng họp' : 'Xem Lịch họp',
    };
  }

  return {
    ...existing,
    actionType: 'navigate',
    targetPath: rawLink || '/',
    actionLabel: 'Mở chức năng liên quan',
  };
}

const MAX_NOTIFICATIONS = 20;

const getStorageKey = (userId?: string | number | null) =>
  userId ? `hrms_realtime_notifications_${userId}` : '';

function loadFromStorage(userId?: string | number | null): AppNotification[] {
  const key = getStorageKey(userId);
  if (!key) return [];
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveToStorage(userId: string | number | null | undefined, list: AppNotification[]) {
  const key = getStorageKey(userId);
  if (!key) return;
  try {
    sessionStorage.setItem(key, JSON.stringify(list.slice(0, MAX_NOTIFICATIONS)));
  } catch {
    // ignore storage quota errors
  }
}

interface NotificationStoreState {
  currentUserId: string | null;
  notifications: AppNotification[];
  syncUser: (userId?: string | number | null) => void;
  addNotification: (payload: {
    id?: string;
    type?: string;
    title: string;
    message: string;
    link?: string;
    time?: string | Date;
    actionMeta?: Partial<NotificationActionMeta>;
  }) => AppNotification;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  clearNotifications: () => void;
}

export const useNotificationStore = create<NotificationStoreState>((set, get) => ({
  currentUserId: null,
  notifications: [],

  syncUser: (userId) => {
    const normalized = userId ? String(userId) : null;
    if (get().currentUserId === normalized) return;
    const loaded = loadFromStorage(normalized);
    set({ currentUserId: normalized, notifications: loaded });
  },

  addNotification: (payload) => {
    const id = payload.id || `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const timeIso =
      payload.time instanceof Date
        ? payload.time.toISOString()
        : typeof payload.time === 'string' && payload.time
          ? payload.time
          : new Date().toISOString();

    const actionMeta = inferNotificationActionMeta({
      type: payload.type,
      title: payload.title,
      message: payload.message,
      link: payload.link,
      actionMeta: payload.actionMeta,
    });

    const newItem: AppNotification = {
      id,
      type: payload.type || 'system',
      title: payload.title || 'Thông báo hệ thống',
      message: payload.message || '',
      link: payload.link || actionMeta.targetPath || '/',
      read: false,
      time: timeIso,
      actionMeta,
    };

    set((state) => {
      const next = [newItem, ...state.notifications].slice(0, MAX_NOTIFICATIONS);
      saveToStorage(state.currentUserId, next);
      return { notifications: next };
    });

    return newItem;
  },

  markAsRead: (id) => {
    set((state) => {
      const next = state.notifications.map((n) => (n.id === id ? { ...n, read: true } : n));
      saveToStorage(state.currentUserId, next);
      return { notifications: next };
    });
  },

  markAllAsRead: () => {
    set((state) => {
      const next = state.notifications.map((n) => ({ ...n, read: true }));
      saveToStorage(state.currentUserId, next);
      return { notifications: next };
    });
  },

  clearNotifications: () => {
    set((state) => {
      saveToStorage(state.currentUserId, []);
      return { notifications: [] };
    });
  },
}));
