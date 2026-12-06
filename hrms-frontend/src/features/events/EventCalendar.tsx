import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/daygrid';
import timeGridPlugin from '@fullcalendar/timegrid';
import interactionPlugin from '@fullcalendar/interaction';
import {
  Mail,
  Clock,
  Type,
  AlignLeft,
  Send,
  X,
  CalendarDays,
  Users,
  Building,
  User,
  Paperclip,
  CheckCircle2,
  Copy,
  ExternalLink,
  Edit,
  Trash2,
  Plus,
  Video,
  RefreshCw,
  Sparkles,
  Wallet,
  FileText,
  CalendarClock,
  ChevronRight,
} from 'lucide-react';
import api from '../../services/api';
import { toast } from '../../stores/useToastStore';
import { useAuthStore } from '../../stores/useAuthStore';

type EventCategory = 'ALL' | 'MEETING' | 'EMAIL' | 'ADVANCE_SALARY' | 'POLICY_DOCUMENT';

const CATEGORY_META: Record<
  Exclude<EventCategory, 'ALL'>,
  {
    label: string;
    shortLabel: string;
    color: string;
    dotClass: string;
    badgeClass: string;
    bannerClass: string;
    accentBarClass: string;
  }
> = {
  MEETING: {
    label: 'Lịch họp',
    shortLabel: 'Cuộc họp',
    color: '#f97316',
    dotClass: 'bg-orange-500',
    badgeClass: 'bg-orange-500/12 text-orange-600 dark:text-orange-400 ring-1 ring-orange-500/20',
    bannerClass: 'from-orange-500 to-amber-600',
    accentBarClass: 'bg-orange-500',
  },
  EMAIL: {
    label: 'Email tác vụ',
    shortLabel: 'Email',
    color: '#3b82f6',
    dotClass: 'bg-blue-500',
    badgeClass: 'bg-blue-500/12 text-blue-600 dark:text-blue-400 ring-1 ring-blue-500/20',
    bannerClass: 'from-brand-600 to-blue-600',
    accentBarClass: 'bg-blue-500',
  },
  ADVANCE_SALARY: {
    label: 'Ứng lương',
    shortLabel: 'Ứng lương',
    color: '#10b981',
    dotClass: 'bg-emerald-500',
    badgeClass: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/20',
    bannerClass: 'from-emerald-500 to-teal-600',
    accentBarClass: 'bg-emerald-500',
  },
  POLICY_DOCUMENT: {
    label: 'Chính sách & Thông báo',
    shortLabel: 'Chính sách',
    color: '#8b5cf6',
    dotClass: 'bg-violet-500',
    badgeClass: 'bg-violet-500/12 text-violet-600 dark:text-violet-400 ring-1 ring-violet-500/20',
    bannerClass: 'from-violet-600 to-purple-600',
    accentBarClass: 'bg-violet-500',
  },
};

function getStatusBadge(status?: string) {
  const s = (status || '').toUpperCase();
  if (s === 'PENDING' || s === 'SCHEDULED') {
    return {
      label: 'Đang chờ',
      cls: 'bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-1 ring-amber-500/20',
    };
  }
  if (s === 'SENT' || s === 'COMPLETED' || s === 'APPROVED' || s === 'PUBLISHED') {
    return {
      label: s === 'SENT' ? 'Đã gửi' : s === 'PUBLISHED' ? 'Đã công bố' : s === 'APPROVED' ? 'Đã duyệt' : 'Hoàn thành',
      cls: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/20',
    };
  }
  if (s === 'REJECTED' || s === 'FAILED' || s === 'CANCELLED') {
    return {
      label: s === 'REJECTED' ? 'Từ chối' : s === 'CANCELLED' ? 'Đã hủy' : 'Thất bại',
      cls: 'bg-red-500/12 text-red-600 dark:text-red-400 ring-1 ring-red-500/20',
    };
  }
  return {
    label: status || 'Hoạt động',
    cls: 'bg-surface-alt text-text-sec ring-1 ring-border',
  };
}

function getCategoryIcon(type?: string) {
  if (type === 'MEETING') return <Video className="w-4 h-4" />;
  if (type === 'ADVANCE_SALARY') return <Wallet className="w-4 h-4" />;
  if (type === 'POLICY_DOCUMENT') return <FileText className="w-4 h-4" />;
  return <Mail className="w-4 h-4" />;
}

export default function EventCalendar() {
  const { user } = useAuthStore();
  const [events, setEvents] = useState<any[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [activeFilter, setActiveFilter] = useState<EventCategory>('ALL');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<any>(null);
  const [editEventId, setEditEventId] = useState<string | null>(null);
  const [eventType, setEventType] = useState<'EMAIL' | 'MEETING'>('EMAIL');
  const [submitting, setSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    title: '',
    scheduledAt: '',
    to: [] as string[],
    subject: '',
    body: '',
    meetLink: '',
  });
  const [departments, setDepartments] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [searchTo, setSearchTo] = useState('');
  const [showToDropdown, setShowToDropdown] = useState(false);
  const toDropdownRef = useRef<HTMLDivElement>(null);

  // Upload States
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [attachments, setAttachments] = useState<any[]>([]);

  // Click outside to close recipient dropdown
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (toDropdownRef.current && !toDropdownRef.current.contains(e.target as Node)) {
        setShowToDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Lọc options dựa vào searchTo
  const filteredDepts = useMemo(
    () =>
      departments.filter((d) =>
        (d.name || '').toLowerCase().includes(searchTo.toLowerCase())
      ),
    [departments, searchTo]
  );

  const filteredEmps = useMemo(
    () =>
      employees.filter(
        (e) =>
          (e.fullName || '').toLowerCase().includes(searchTo.toLowerCase()) ||
          (e.email || '').toLowerCase().includes(searchTo.toLowerCase()) ||
          (e.username || '').toLowerCase().includes(searchTo.toLowerCase())
      ),
    [employees, searchTo]
  );

  const fetchEvents = async () => {
    try {
      setLoadingEvents(true);
      const allEventRoles = [
        (user?.role || '').toLowerCase().replace(/\s+/g, '_'),
        ...(user?.roles || []).map((r: any) =>
          (typeof r === 'string' ? r : r.name || '').toLowerCase().replace(/\s+/g, '_')
        ),
      ];
      const canViewAllAdvances = allEventRoles.some((r) =>
        ['admin', 'accountant'].includes(r)
      );

      const [eventsRes, advanceRes, policyRes] = await Promise.all([
        api.get('/events'),
        api
          .get(canViewAllAdvances ? '/advance-requests' : '/advance-requests/me')
          .catch(() => ({ data: [] })),
        api.get('/policies').catch(() => ({ data: [] })),
      ]);

      const calendarEvents = (eventsRes.data || []).map((e: any) => ({
        id: e.id,
        title: e.title,
        start: e.scheduledAt,
        end: e.endAt || e.scheduledAt,
        backgroundColor: e.type === 'EMAIL' ? '#3b82f6' : '#f97316',
        borderColor: 'transparent',
        display: 'block',
        extendedProps: {
          status: e.status,
          type: e.type,
          meetLink: e.meetLink,
          payload: e.payload,
          creator: e.creator,
        },
      }));

      const advanceEvents = (advanceRes.data || []).map((a: any) => ({
        id: `adv-${a.id}`,
        title: `Ứng lương: ${a.employee?.fullName || 'Nhân viên'}`,
        start: a.createdAt,
        end: a.createdAt,
        backgroundColor: '#10b981',
        borderColor: 'transparent',
        display: 'block',
        extendedProps: {
          status: a.status,
          type: 'ADVANCE_SALARY',
          payload: { reason: a.reason, amount: a.amount },
          creator: a.employee,
        },
      }));

      const policyEvents = (policyRes.data || []).map((p: any) => ({
        id: `pol-${p.id}`,
        title: p.title,
        start: p.scheduledPublishAt || p.createdAt,
        end: p.scheduledPublishAt || p.createdAt,
        backgroundColor: '#8b5cf6',
        borderColor: 'transparent',
        display: 'block',
        extendedProps: {
          status: p.status,
          type: 'POLICY_DOCUMENT',
          payload: { body: p.description, category: p.category },
          creator: p.createdBy,
        },
      }));

      setEvents([...calendarEvents, ...advanceEvents, ...policyEvents]);
    } catch (error: any) {
      toast.error('Lỗi khi tải lịch', error.response?.data?.message);
    } finally {
      setLoadingEvents(false);
    }
  };

  useEffect(() => {
    fetchEvents();
    api
      .get('/departments')
      .then((res) => setDepartments(Array.isArray(res.data) ? res.data : res.data?.data || []))
      .catch(console.error);
    api
      .get('/employees')
      .then((res) => setEmployees(Array.isArray(res.data) ? res.data : res.data?.data || []))
      .catch(console.error);
  }, []);

  const categoryCounts = useMemo(() => {
    const counts: Record<EventCategory, number> = {
      ALL: events.length,
      MEETING: 0,
      EMAIL: 0,
      ADVANCE_SALARY: 0,
      POLICY_DOCUMENT: 0,
    };
    for (const ev of events) {
      const t = ev.extendedProps?.type as Exclude<EventCategory, 'ALL'>;
      if (t && counts[t] !== undefined) counts[t] += 1;
    }
    return counts;
  }, [events]);

  const filteredEvents = useMemo(() => {
    if (activeFilter === 'ALL') return events;
    return events.filter((ev) => ev.extendedProps?.type === activeFilter);
  }, [events, activeFilter]);

  const upcomingEvents = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    return filteredEvents
      .filter((ev) => ev.start && new Date(ev.start).getTime() >= startOfToday.getTime())
      .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())
      .slice(0, 8);
  }, [filteredEvents]);

  const openCreateModal = (presetIso?: string) => {
    setEditEventId(null);
    setEventType('EMAIL');
    setAttachments([]);
    setSearchTo('');
    setFormData({
      title: '',
      scheduledAt: presetIso || '',
      to: [],
      subject: '',
      body: '',
      meetLink: '',
    });
    setIsModalOpen(true);
  };

  const handleDateClick = (arg: any) => {
    const clickedDate = arg.date;
    const isoString = new Date(
      clickedDate.getTime() - clickedDate.getTimezoneOffset() * 60000
    )
      .toISOString()
      .slice(0, 16);
    openCreateModal(isoString);
  };

  const handleEventClick = (arg: any) => {
    setSelectedEvent({
      id: arg.event.id,
      title: arg.event.title,
      start: arg.event.start,
      end: arg.event.end,
      ...arg.event.extendedProps,
    });
  };

  const handleDeleteEvent = async (id: string) => {
    if (window.confirm('Bạn có chắc chắn muốn huỷ lịch này không?')) {
      try {
        await api.delete(`/events/${id}`);
        toast.success('Thành công', 'Đã huỷ lịch');
        setSelectedEvent(null);
        fetchEvents();
      } catch (error: any) {
        toast.error('Lỗi', error.response?.data?.message || 'Không thể huỷ lịch');
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsUploading(true);
      setUploadProgress(0);

      const chunkSize = 2 * 1024 * 1024;
      const totalChunks = Math.ceil(file.size / chunkSize);
      const fileId = crypto.randomUUID();

      for (let i = 0; i < totalChunks; i++) {
        const start = i * chunkSize;
        const end = Math.min(start + chunkSize, file.size);
        const chunk = file.slice(start, end);

        const formDataChunk = new FormData();
        formDataChunk.append('fileId', fileId);
        formDataChunk.append('chunkIndex', i.toString());
        formDataChunk.append('chunk', chunk);

        await api.post('/upload/chunk', formDataChunk, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });

        setUploadProgress(Math.round(((i + 1) / totalChunks) * 100));
      }

      const mergeRes = await api.post('/upload/merge', {
        fileId,
        fileName: file.name,
        totalChunks,
      });

      setAttachments((prev) => [...prev, mergeRes.data.file]);
      toast.success('Đã tải lên đính kèm', file.name);
    } catch (error: any) {
      toast.error('Lỗi tải file', error.response?.data?.message || 'Không thể upload file');
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
      e.target.value = '';
    }
  };

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formData.to.length === 0) {
      return toast.error('Lỗi', 'Vui lòng chọn ít nhất một người nhận');
    }
    const apiPayload = { ...formData, to: formData.to.join(', ') };

    try {
      setSubmitting(true);
      if (editEventId) {
        await api.put(`/events/${editEventId}`, apiPayload);
        toast.success('Thành công', 'Đã cập nhật sự kiện');
      } else {
        if (eventType === 'EMAIL') {
          await api.post('/events/email', { ...apiPayload, attachments });
          toast.success('Thành công', 'Đã hẹn giờ gửi email thành công');
        } else {
          await api.post('/events/meeting', apiPayload);
          toast.success('Thành công', 'Đã tạo lịch họp và mời tham gia');
        }
      }
      setIsModalOpen(false);
      setEditEventId(null);
      setFormData({ title: '', scheduledAt: '', to: [], subject: '', body: '', meetLink: '' });
      setAttachments([]);
      setEventType('EMAIL');
      fetchEvents();
    } catch (error: any) {
      if (error.response?.data?.message === 'GOOGLE_AUTH_REQUIRED') {
        toast.error(
          'Cần cấp quyền',
          error.response.data.error || 'Vui lòng liên kết tài khoản Google Calendar'
        );
        try {
          const res = await api.get('/events/google/auth-url');
          if (res.data.url) {
            window.open(res.data.url, '_blank', 'width=600,height=700');
          }
        } catch {
          toast.error('Lỗi', 'Không thể lấy đường dẫn xác thực Google');
        }
      } else {
        toast.error('Thất bại', error.response?.data?.message || 'Có lỗi xảy ra');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const canManageSelectedEvent =
    selectedEvent &&
    selectedEvent.status === 'PENDING' &&
    selectedEvent.type !== 'ADVANCE_SALARY' &&
    selectedEvent.type !== 'POLICY_DOCUMENT' &&
    (selectedEvent.creator?.id === user?.id ||
      user?.role === 'admin' ||
      user?.role === 'hr_manager' ||
      (user?.roles || []).some((r: any) =>
        ['admin', 'hr_manager'].includes(typeof r === 'string' ? r : r.name)
      ));

  const selectedMeta =
    selectedEvent &&
    CATEGORY_META[selectedEvent.type as Exclude<EventCategory, 'ALL'>]
      ? CATEGORY_META[selectedEvent.type as Exclude<EventCategory, 'ALL'>]
      : CATEGORY_META.EMAIL;

  return (
    <div className="space-y-5">
      {/* Scoped FullCalendar theme synced with HRMS Light/Dark CSS variables */}
      <style>{`
        .hrms-calendar .fc {
          --fc-border-color: var(--border);
          --fc-page-bg-color: transparent;
          --fc-neutral-bg-color: var(--surface-alt);
          --fc-list-event-hover-bg-color: var(--surface-alt);
          --fc-today-bg-color: rgba(99, 102, 241, 0.08);
          color: var(--text-primary);
          font-family: inherit;
        }
        html.dark .hrms-calendar .fc {
          --fc-today-bg-color: rgba(129, 140, 248, 0.12);
        }
        .hrms-calendar .fc .fc-toolbar {
          flex-wrap: wrap;
          gap: 0.75rem;
          margin-bottom: 1.25rem !important;
        }
        .hrms-calendar .fc .fc-toolbar-title {
          font-size: 1.05rem;
          font-weight: 700;
          text-transform: capitalize;
          color: var(--text-primary);
          letter-spacing: -0.01em;
        }
        .hrms-calendar .fc .fc-button {
          background-color: var(--surface-alt);
          border: 1px solid var(--border);
          color: var(--text-sec);
          font-size: 0.8rem;
          font-weight: 600;
          padding: 0.42rem 0.85rem;
          border-radius: 0.65rem;
          box-shadow: none !important;
          transition: all 0.15s ease;
          text-transform: capitalize;
        }
        .hrms-calendar .fc .fc-button:hover {
          background-color: var(--surface);
          color: var(--text-primary);
          border-color: var(--brand);
        }
        .hrms-calendar .fc .fc-button-primary:not(:disabled).fc-button-active,
        .hrms-calendar .fc .fc-button-primary:not(:disabled):active {
          background-color: var(--brand);
          border-color: var(--brand);
          color: #ffffff;
        }
        .hrms-calendar .fc .fc-button-group {
          gap: 0.25rem;
        }
        .hrms-calendar .fc .fc-button-group > .fc-button {
          border-radius: 0.65rem !important;
        }
        .hrms-calendar .fc .fc-scrollgrid {
          border-radius: 0.9rem;
          overflow: hidden;
          border: 1px solid var(--border);
        }
        .hrms-calendar .fc th.fc-col-header-cell {
          background-color: var(--surface-alt);
          padding: 0.55rem 0;
          font-size: 0.72rem;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: var(--text-muted);
        }
        .hrms-calendar .fc .fc-daygrid-day-number {
          font-size: 0.78rem;
          font-weight: 600;
          color: var(--text-sec);
          padding: 0.4rem 0.55rem;
        }
        .hrms-calendar .fc .fc-day-today .fc-daygrid-day-number {
          background-color: var(--brand);
          color: #ffffff;
          border-radius: 9999px;
          width: 1.65rem;
          height: 1.65rem;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          margin: 0.25rem;
          padding: 0;
        }
        .hrms-calendar .fc .fc-daygrid-event {
          border-radius: 0.5rem;
          border: none;
          margin: 2px 4px;
          cursor: pointer;
          transition: transform 0.12s ease, opacity 0.12s ease;
        }
        .hrms-calendar .fc .fc-daygrid-event:hover {
          transform: translateY(-1px);
          opacity: 0.94;
        }
        .hrms-calendar .fc .fc-daygrid-day:hover {
          background-color: rgba(99, 102, 241, 0.035);
          cursor: pointer;
        }
        .hrms-calendar .fc .fc-timegrid-slot-label-cushion {
          font-size: 0.72rem;
          color: var(--text-muted);
        }
      `}</style>

      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-md shadow-brand-500/20 shrink-0">
            <CalendarDays className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-text-primary tracking-tight">
              Lịch Sự kiện & Tác vụ
            </h1>
            <p className="text-xs text-text-muted mt-0.5">
              Quản lý lịch họp, hẹn giờ gửi email, thông báo chính sách và yêu cầu ứng lương
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={fetchEvents}
            disabled={loadingEvents}
            className="h-10 px-3.5 rounded-xl bg-surface border border-border text-text-sec hover:text-text-primary hover:bg-surface-alt transition-all flex items-center gap-2 text-xs font-semibold shadow-xs"
            title="Tải lại lịch"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingEvents ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Làm mới</span>
          </button>

          <button
            type="button"
            onClick={() => openCreateModal()}
            className="h-10 px-4 rounded-xl bg-gradient-to-r from-brand-600 to-brand-500 hover:from-brand-700 hover:to-brand-600 text-white text-xs font-semibold shadow-md shadow-brand-500/25 transition-all flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Tạo sự kiện
          </button>
        </div>
      </div>

      {/* Interactive Category Filter Chips */}
      <div className="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => setActiveFilter('ALL')}
          className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all border ${
            activeFilter === 'ALL'
              ? 'bg-brand-600 text-white border-brand-600 shadow-sm shadow-brand-500/20'
              : 'bg-surface border-border text-text-sec hover:text-text-primary hover:bg-surface-alt'
          }`}
        >
          <span>Tất cả</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] leading-none ${
              activeFilter === 'ALL'
                ? 'bg-white/20 text-white'
                : 'bg-surface-alt text-text-muted'
            }`}
          >
            {categoryCounts.ALL}
          </span>
        </button>

        {(Object.keys(CATEGORY_META) as Exclude<EventCategory, 'ALL'>[]).map((key) => {
          const meta = CATEGORY_META[key];
          const isSelected = activeFilter === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setActiveFilter(isSelected ? 'ALL' : key)}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all border ${
                isSelected
                  ? 'bg-surface border-brand-500/50 text-text-primary ring-2 ring-brand-500/15 shadow-xs'
                  : 'bg-surface border-border text-text-sec hover:text-text-primary hover:bg-surface-alt'
              }`}
            >
              <span className={`w-2.5 h-2.5 rounded-full ${meta.dotClass}`} />
              <span>{meta.label}</span>
              <span className="px-1.5 py-0.5 rounded-full text-[10px] leading-none bg-surface-alt text-text-muted">
                {categoryCounts[key]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-5 items-start">
        {/* Calendar Card */}
        <div className="hrms-calendar bg-surface rounded-2xl border border-border shadow-sm p-4 lg:p-5">
          <FullCalendar
            plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
            initialView="dayGridMonth"
            headerToolbar={{
              left: 'prev,next today',
              center: 'title',
              right: 'dayGridMonth,timeGridWeek,timeGridDay',
            }}
            events={filteredEvents}
            dateClick={handleDateClick}
            eventClick={handleEventClick}
            height="72vh"
            buttonText={{
              today: 'Hôm nay',
              month: 'Tháng',
              week: 'Tuần',
              day: 'Ngày',
            }}
            locale="vi"
            eventContent={(eventInfo) => (
              <div
                title={eventInfo.event.title}
                className="px-2 py-1 whitespace-normal break-words text-[11px] leading-snug text-white overflow-hidden"
              >
                {eventInfo.timeText && (
                  <div className="font-bold opacity-90 text-[10px] mb-0.5">
                    {eventInfo.timeText}
                  </div>
                )}
                <div className="font-medium line-clamp-2">{eventInfo.event.title}</div>
              </div>
            )}
          />
        </div>

        {/* Right Side Panel: Upcoming Events */}
        <aside className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden flex flex-col">
          <div className="px-4 py-3.5 border-b border-border/80 flex items-center justify-between bg-surface-alt/40">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-brand-500" />
              <h2 className="text-sm font-bold text-text-primary">Sắp diễn ra</h2>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-brand-50 dark:bg-brand-500/15 text-brand-600 dark:text-brand-400">
              {upcomingEvents.length}
            </span>
          </div>

          <div className="p-3 space-y-2 max-h-[66vh] overflow-y-auto">
            {upcomingEvents.length === 0 ? (
              <div className="py-10 px-4 text-center">
                <div className="w-11 h-11 rounded-2xl bg-surface-alt border border-border/70 flex items-center justify-center mx-auto mb-3 text-text-muted">
                  <Sparkles className="w-5 h-5" />
                </div>
                <p className="text-xs font-semibold text-text-primary">
                  Chưa có sự kiện sắp tới
                </p>
                <p className="text-[11px] text-text-muted mt-1 leading-relaxed">
                  Bấm vào bất kỳ ngày nào trên lịch hoặc nút &ldquo;Tạo sự kiện&rdquo; để lên lịch mới.
                </p>
              </div>
            ) : (
              upcomingEvents.map((ev) => {
                const typeKey = (ev.extendedProps?.type || 'EMAIL') as Exclude<
                  EventCategory,
                  'ALL'
                >;
                const meta = CATEGORY_META[typeKey] || CATEGORY_META.EMAIL;
                const d = new Date(ev.start);
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() =>
                      setSelectedEvent({
                        id: ev.id,
                        title: ev.title,
                        start: ev.start,
                        end: ev.end,
                        ...ev.extendedProps,
                      })
                    }
                    className="w-full text-left p-3 rounded-xl bg-surface-alt/50 hover:bg-surface-alt border border-border/60 hover:border-brand-500/30 transition-all group flex items-start gap-3"
                  >
                    <div
                      className={`w-1 self-stretch rounded-full shrink-0 ${meta.accentBarClass}`}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${meta.badgeClass}`}
                        >
                          {meta.shortLabel}
                        </span>
                        <span className="text-[10.5px] font-medium text-text-muted shrink-0">
                          {d.toLocaleDateString('vi-VN', {
                            day: '2-digit',
                            month: '2-digit',
                          })}{' '}
                          ·{' '}
                          {d.toLocaleTimeString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-text-primary truncate group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors">
                        {ev.title}
                      </p>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-text-muted/60 mt-1 shrink-0 group-hover:translate-x-0.5 transition-transform" />
                  </button>
                );
              })
            )}
          </div>
        </aside>
      </div>

      {/* Modal Tạo / Chỉnh sửa Sự kiện (Portal) */}
      {isModalOpen &&
        createPortal(
          <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-[100] p-4">
            <div className="bg-surface border border-border rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden animate-slide-up">
              {/* Dynamic Modal Header */}
              <div
                className={`bg-gradient-to-r ${
                  eventType === 'MEETING'
                    ? 'from-orange-500 to-amber-600'
                    : 'from-brand-600 to-indigo-600'
                } px-6 py-4 flex justify-between items-center shrink-0`}
              >
                <div className="flex items-center gap-3 text-white">
                  <div className="p-2.5 bg-white/15 rounded-xl backdrop-blur-md">
                    {eventType === 'MEETING' ? (
                      <Video className="w-5 h-5 text-white" />
                    ) : (
                      <Mail className="w-5 h-5 text-white" />
                    )}
                  </div>
                  <div>
                    <h3 className="text-base font-bold tracking-tight">
                      {editEventId
                        ? 'Chỉnh sửa Sự kiện'
                        : eventType === 'MEETING'
                        ? 'Tạo Lịch Họp Mới'
                        : 'Lên lịch gửi Email'}
                    </h3>
                    <p className="text-white/80 text-xs mt-0.5">
                      {eventType === 'MEETING'
                        ? 'Tạo lịch họp trực tuyến và gửi lời mời tự động đến thành viên'
                        : 'Hệ thống sẽ tự động gửi email đúng thời gian đã hẹn'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="text-white/75 hover:text-white hover:bg-white/15 p-2 rounded-xl transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Scrollable Form Body */}
              <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
                {/* Event Type Segmented Toggle */}
                {!editEventId && (
                  <div className="inline-flex p-1 bg-surface-alt border border-border/70 rounded-xl gap-1">
                    <button
                      type="button"
                      className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 ${
                        eventType === 'EMAIL'
                          ? 'bg-surface shadow-xs text-brand-600 dark:text-brand-400 ring-1 ring-border'
                          : 'text-text-sec hover:text-text-primary'
                      }`}
                      onClick={() => setEventType('EMAIL')}
                    >
                      <Mail className="w-3.5 h-3.5" />
                      Gửi Email
                    </button>
                    <button
                      type="button"
                      className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 ${
                        eventType === 'MEETING'
                          ? 'bg-surface shadow-xs text-orange-600 dark:text-orange-400 ring-1 ring-border'
                          : 'text-text-sec hover:text-text-primary'
                      }`}
                      onClick={() => setEventType('MEETING')}
                    >
                      <Video className="w-3.5 h-3.5" />
                      Lịch Họp (Zoom/Meet)
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Tên sự kiện */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-text-sec flex items-center gap-1.5">
                      <Type className="w-3.5 h-3.5 text-brand-500" /> Tên sự kiện / Ghi chú
                    </label>
                    <input
                      type="text"
                      required
                      value={formData.title}
                      onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                      className="w-full px-3.5 py-2.5 text-sm bg-surface-alt/70 border border-border rounded-xl text-text-primary placeholder:text-text-muted focus:bg-surface focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 outline-none transition-all"
                      placeholder="VD: Nhắc nhở họp team..."
                    />
                  </div>

                  {/* Thời gian */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-text-sec flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-brand-500" /> Thời gian thực hiện
                    </label>
                    <input
                      type="datetime-local"
                      required
                      value={formData.scheduledAt}
                      onChange={(e) =>
                        setFormData({ ...formData, scheduledAt: e.target.value })
                      }
                      className="w-full px-3.5 py-2.5 text-sm bg-surface-alt/70 border border-border rounded-xl text-text-primary focus:bg-surface focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 outline-none transition-all"
                    />
                  </div>
                </div>

                {/* Người nhận */}
                <div className="relative space-y-1.5 z-20" ref={toDropdownRef}>
                  <label className="text-xs font-semibold text-text-sec flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-brand-500" /> Người nhận (To)
                  </label>
                  <div
                    className="w-full px-3.5 py-2 bg-surface-alt/70 border border-border rounded-xl focus-within:bg-surface focus-within:ring-2 focus-within:ring-brand-500/20 focus-within:border-brand-500 cursor-text flex items-center flex-wrap gap-1.5 transition-all"
                    onClick={() => setShowToDropdown(true)}
                  >
                    {formData.to.map((item, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-brand-500/12 text-brand-600 dark:text-brand-400 text-xs font-semibold rounded-full ring-1 ring-brand-500/20"
                      >
                        {item.startsWith('DEPT:')
                          ? `Phòng: ${item.substring(5)}`
                          : item === 'ALL'
                          ? 'Tất cả nhân viên'
                          : item}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setFormData({
                              ...formData,
                              to: formData.to.filter((i) => i !== item),
                            });
                          }}
                          className="hover:text-red-500 rounded-full transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    <input
                      type="text"
                      required={formData.to.length === 0}
                      value={searchTo}
                      onChange={(e) => {
                        setSearchTo(e.target.value);
                        setShowToDropdown(true);
                      }}
                      onFocus={() => setShowToDropdown(true)}
                      className="flex-1 min-w-[140px] outline-none bg-transparent border-0 focus:ring-0 p-1 text-sm text-text-primary placeholder:text-text-muted"
                      placeholder={
                        formData.to.length > 0
                          ? 'Thêm người nhận...'
                          : 'Nhập tên phòng ban, username hoặc email...'
                      }
                    />
                  </div>

                  {showToDropdown && (
                    <div className="absolute z-30 w-full mt-1.5 bg-surface border border-border rounded-xl shadow-xl max-h-64 overflow-y-auto">
                      <ul className="py-1.5 text-sm">
                        <li
                          className="px-4 py-2.5 hover:bg-brand-50/70 dark:hover:bg-brand-500/10 cursor-pointer font-semibold text-brand-600 dark:text-brand-400 border-b border-border/70 flex items-center gap-2.5 transition-colors"
                          onClick={() => {
                            if (!formData.to.includes('ALL'))
                              setFormData({ ...formData, to: [...formData.to, 'ALL'] });
                            setSearchTo('');
                            setShowToDropdown(false);
                          }}
                        >
                          <div className="p-1.5 bg-brand-500/12 rounded-lg">
                            <Users className="w-3.5 h-3.5" />
                          </div>
                          Gửi tất cả nhân viên (Send to All)
                        </li>

                        {filteredDepts.length > 0 && (
                          <>
                            <li className="px-4 py-1.5 mt-1 bg-surface-alt/70 font-bold text-[10.5px] text-text-muted uppercase tracking-wider flex items-center gap-1.5">
                              <Building className="w-3 h-3" /> Phòng ban
                            </li>
                            {filteredDepts.map((d) => (
                              <li
                                key={`dept-${d.id}`}
                                className="px-4 py-2 hover:bg-surface-alt cursor-pointer text-text-primary text-xs font-medium transition-colors"
                                onClick={() => {
                                  const val = `DEPT:${d.name}`;
                                  if (!formData.to.includes(val))
                                    setFormData({ ...formData, to: [...formData.to, val] });
                                  setSearchTo('');
                                  setShowToDropdown(false);
                                }}
                              >
                                Gửi phòng {d.name}
                              </li>
                            ))}
                          </>
                        )}

                        {filteredEmps.length > 0 && (
                          <>
                            <li className="px-4 py-1.5 mt-1 bg-surface-alt/70 font-bold text-[10.5px] text-text-muted uppercase tracking-wider flex items-center gap-1.5">
                              <User className="w-3 h-3" /> Cá nhân (Email)
                            </li>
                            {filteredEmps.map((emp) => (
                              <li
                                key={`emp-${emp.id}`}
                                className="px-4 py-2 hover:bg-surface-alt cursor-pointer flex flex-col transition-colors border-b border-border/40 last:border-0"
                                onClick={() => {
                                  if (!emp.email) {
                                    toast.error('Lỗi', 'Nhân viên này chưa có email');
                                    return;
                                  }
                                  if (!formData.to.includes(emp.email))
                                    setFormData({
                                      ...formData,
                                      to: [...formData.to, emp.email],
                                    });
                                  setSearchTo('');
                                  setShowToDropdown(false);
                                }}
                              >
                                <span className="font-semibold text-xs text-text-primary">
                                  {emp.fullName}
                                </span>
                                <span className="text-[11px] text-text-muted mt-0.5 flex items-center gap-1">
                                  <Mail className="w-3 h-3" /> {emp.email || 'Chưa có email'} · @
                                  {emp.username}
                                </span>
                              </li>
                            ))}
                          </>
                        )}

                        {filteredDepts.length === 0 && filteredEmps.length === 0 && (
                          <li className="px-4 py-6 text-text-muted text-center text-xs">
                            Không tìm thấy kết quả nào
                          </li>
                        )}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Chủ đề */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-sec flex items-center gap-1.5">
                    <Type className="w-3.5 h-3.5 text-brand-500" /> Chủ đề (Subject)
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.subject}
                    onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm bg-surface-alt/70 border border-border rounded-xl text-text-primary placeholder:text-text-muted focus:bg-surface focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 outline-none transition-all"
                    placeholder="Tiêu đề email hoặc thông báo họp..."
                  />
                </div>

                {/* Nội dung */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text-sec flex items-center gap-1.5">
                    <AlignLeft className="w-3.5 h-3.5 text-brand-500" /> Nội dung (Hỗ trợ HTML)
                  </label>
                  <textarea
                    required
                    rows={4}
                    value={formData.body}
                    onChange={(e) => setFormData({ ...formData, body: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm bg-surface-alt/70 border border-border rounded-xl text-text-primary placeholder:text-text-muted focus:bg-surface focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 outline-none transition-all resize-y"
                    placeholder="Nhập nội dung chi tiết. Có thể dùng thẻ <b>, <br>, <i>..."
                  />
                </div>

                {/* Meeting Link */}
                {eventType === 'MEETING' && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between items-center gap-2">
                      <label className="text-xs font-semibold text-text-sec flex items-center gap-1.5">
                        <Video className="w-3.5 h-3.5 text-orange-500" /> Link họp (Zoom / Google Meet)
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setFormData({ ...formData, meetLink: '' });
                          toast.success(
                            'Đã chọn',
                            'Hệ thống sẽ dùng tài khoản Google của bạn để tạo tự động khi Lưu!'
                          );
                        }}
                        className="text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline transition-colors"
                      >
                        Tạo tự động bằng Google Meet
                      </button>
                    </div>
                    <input
                      type="url"
                      value={formData.meetLink}
                      onChange={(e) =>
                        setFormData({ ...formData, meetLink: e.target.value })
                      }
                      className="w-full px-3.5 py-2.5 text-sm bg-surface-alt/70 border border-border rounded-xl text-text-primary placeholder:text-text-muted focus:bg-surface focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 outline-none transition-all"
                      placeholder="Dán link họp vào đây (hoặc để trống để tạo tự động)"
                    />
                  </div>
                )}

                {/* Đính kèm File */}
                {eventType === 'EMAIL' && !editEventId && (
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-text-sec flex items-center gap-1.5">
                      <Paperclip className="w-3.5 h-3.5 text-brand-500" /> Tệp đính kèm
                    </label>

                    <div className="flex items-center gap-3">
                      <label className="cursor-pointer px-3.5 py-2 bg-surface-alt hover:bg-surface border border-border text-text-primary rounded-xl flex items-center gap-2 transition-colors text-xs font-semibold">
                        <Paperclip className="w-3.5 h-3.5 text-brand-500" /> Chọn tệp
                        <input
                          type="file"
                          className="hidden"
                          onChange={handleFileChange}
                          disabled={isUploading}
                        />
                      </label>

                      {isUploading && (
                        <div className="flex-1 flex items-center gap-2.5">
                          <div className="w-full bg-surface-alt rounded-full h-2 overflow-hidden">
                            <div
                              className="bg-brand-600 h-2 rounded-full transition-all duration-300"
                              style={{ width: `${uploadProgress}%` }}
                            />
                          </div>
                          <span className="text-xs font-semibold text-brand-600 dark:text-brand-400 min-w-[36px]">
                            {uploadProgress}%
                          </span>
                        </div>
                      )}
                    </div>

                    {attachments.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        {attachments.map((file, idx) => (
                          <div
                            key={idx}
                            className="flex items-center justify-between px-3 py-2 bg-brand-50/70 dark:bg-brand-500/10 border border-brand-500/20 rounded-xl"
                          >
                            <div className="flex items-center gap-2 text-xs text-text-primary font-medium overflow-hidden">
                              <CheckCircle2 className="w-4 h-4 text-brand-500 shrink-0" />
                              <span className="truncate">{file.filename}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeAttachment(idx)}
                              className="text-text-muted hover:text-red-500 p-1 rounded-lg transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Footer Buttons */}
                <div className="flex justify-end gap-2.5 pt-4 border-t border-border">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-4 py-2.5 text-xs font-semibold text-text-sec bg-surface-alt hover:bg-border/60 rounded-xl transition-colors"
                  >
                    Hủy bỏ
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || isUploading}
                    className="px-5 py-2.5 text-xs font-semibold text-white bg-gradient-to-r from-brand-600 to-brand-500 hover:from-brand-700 hover:to-brand-600 disabled:opacity-60 rounded-xl shadow-md shadow-brand-500/25 transition-all flex items-center gap-2"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {submitting ? 'Đang lưu...' : editEventId ? 'Cập nhật' : 'Lưu & Hẹn giờ'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Drawer Chi tiết Sự kiện (Portal) */}
      {selectedEvent &&
        createPortal(
          <div className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[100] flex justify-end">
            <div
              className="flex-1"
              onClick={() => setSelectedEvent(null)}
            />
            <div className="bg-surface border-l border-border w-full max-w-md h-full shadow-2xl flex flex-col animate-slide-left">
              {/* Colored Top Banner */}
              <div
                className={`bg-gradient-to-r ${selectedMeta.bannerClass} px-5 py-4 text-white flex items-center justify-between shrink-0`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-white/15 backdrop-blur-md">
                    {getCategoryIcon(selectedEvent.type)}
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-white/80">
                      Chi tiết sự kiện
                    </p>
                    <p className="text-sm font-bold leading-tight">{selectedMeta.label}</p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {canManageSelectedEvent && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditEventId(selectedEvent.id);
                          setEventType(selectedEvent.type);
                          setFormData({
                            title: selectedEvent.title,
                            scheduledAt: selectedEvent.start
                              ? new Date(
                                  new Date(selectedEvent.start).getTime() -
                                    new Date().getTimezoneOffset() * 60000
                                )
                                  .toISOString()
                                  .slice(0, 16)
                              : '',
                            to: selectedEvent.payload?.to
                              ? selectedEvent.payload.to
                                  .split(',')
                                  .map((s: string) => s.trim())
                              : [],
                            subject: selectedEvent.payload?.subject || '',
                            body: selectedEvent.payload?.body || '',
                            meetLink: selectedEvent.meetLink || '',
                          });
                          setSelectedEvent(null);
                          setIsModalOpen(true);
                        }}
                        className="p-2 bg-white/15 hover:bg-white/25 text-white rounded-xl transition-colors"
                        title="Chỉnh sửa"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteEvent(selectedEvent.id)}
                        className="p-2 bg-white/15 hover:bg-red-500/80 text-white rounded-xl transition-colors"
                        title="Huỷ lịch"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedEvent(null)}
                    className="p-2 bg-white/15 hover:bg-white/25 text-white rounded-xl transition-colors"
                    aria-label="Đóng"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Drawer Content */}
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                <div>
                  <h3 className="text-lg font-bold text-text-primary leading-snug mb-2.5">
                    {selectedEvent.title}
                  </h3>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${selectedMeta.badgeClass}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${selectedMeta.dotClass}`} />
                      {selectedMeta.shortLabel}
                    </span>
                    {(() => {
                      const st = getStatusBadge(selectedEvent.status);
                      return (
                        <span
                          className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${st.cls}`}
                        >
                          {st.label}
                        </span>
                      );
                    })()}
                  </div>
                </div>

                {/* Metadata Card */}
                <div className="bg-surface-alt/60 border border-border/70 rounded-2xl p-4 space-y-3.5">
                  <div className="flex items-start gap-3">
                    <Clock className="w-4 h-4 text-brand-500 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                        Thời gian
                      </p>
                      <p className="text-sm font-medium text-text-primary mt-0.5">
                        {new Date(selectedEvent.start).toLocaleString('vi-VN', {
                          weekday: 'long',
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    </div>
                  </div>

                  {selectedEvent.creator && (
                    <div className="flex items-start gap-3 pt-3 border-t border-border/60">
                      <User className="w-4 h-4 text-brand-500 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                          Người tạo
                        </p>
                        <p className="text-sm font-medium text-text-primary mt-0.5">
                          {selectedEvent.creator.fullName}
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Meeting Link Card */}
                {selectedEvent.type === 'MEETING' && selectedEvent.meetLink && (
                  <div className="bg-orange-500/10 border border-orange-500/20 p-4 rounded-2xl space-y-3">
                    <div className="flex items-center gap-2 text-orange-600 dark:text-orange-400">
                      <ExternalLink className="w-4 h-4 shrink-0" />
                      <p className="text-xs font-bold uppercase tracking-wider">
                        Link Tham Gia Họp
                      </p>
                    </div>
                    <a
                      href={selectedEvent.meetLink}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-orange-600 dark:text-orange-400 hover:underline break-all block"
                    >
                      {selectedEvent.meetLink}
                    </a>
                    <div className="flex items-center gap-2">
                      <a
                        href={selectedEvent.meetLink}
                        target="_blank"
                        rel="noreferrer"
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-orange-500 hover:bg-orange-600 text-white text-xs font-semibold rounded-xl transition-colors"
                      >
                        <Video className="w-3.5 h-3.5" /> Tham gia ngay
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(selectedEvent.meetLink);
                          toast.success('Đã sao chép link cuộc họp!');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-surface border border-border text-text-primary text-xs font-semibold rounded-xl hover:bg-surface-alt transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" /> Sao chép
                      </button>
                    </div>
                  </div>
                )}

                {/* Body Content */}
                {selectedEvent.payload && selectedEvent.payload.body && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-text-sec flex items-center gap-1.5">
                      <AlignLeft className="w-3.5 h-3.5 text-brand-500" /> Nội dung chi tiết
                    </p>
                    <div
                      className="text-sm text-text-primary bg-surface-alt/60 p-4 rounded-2xl whitespace-pre-wrap border border-border/70 prose dark:prose-invert max-w-none"
                      dangerouslySetInnerHTML={{ __html: selectedEvent.payload.body }}
                    />
                  </div>
                )}

                {/* Advance Salary Details */}
                {selectedEvent.type === 'ADVANCE_SALARY' && selectedEvent.payload && (
                  <div className="bg-emerald-500/10 border border-emerald-500/20 p-4 rounded-2xl space-y-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                      <Wallet className="w-3.5 h-3.5" /> Chi tiết tạm ứng
                    </p>
                    <p className="text-base font-bold text-text-primary font-mono">
                      {new Intl.NumberFormat('vi-VN', {
                        style: 'currency',
                        currency: 'VND',
                      }).format(selectedEvent.payload.amount || 0)}
                    </p>
                    {selectedEvent.payload.reason && (
                      <p className="text-xs text-text-sec leading-relaxed">
                        Lý do: {selectedEvent.payload.reason}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
