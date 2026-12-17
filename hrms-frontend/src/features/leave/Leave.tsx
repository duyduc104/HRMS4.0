import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams, useLocation } from 'react-router-dom';
import { Calendar as CalendarIcon, FileText, Check, X, Clock, ArrowLeft, Trash2, Lock, Eye, Bot } from 'lucide-react';
import { Card, CardBody, CardHeader, CardTitle, CardFooter } from '../../components/ui/Card/Card';
import { Button } from '../../components/ui/Button/Button';
import { Badge } from '../../components/ui/Badge/Badge';
import { Tabs } from '../../components/ui/Tabs/Tabs';
import { Table, type ColumnDef } from '../../components/ui/Table/Table';
import { Input } from '../../components/ui/Input/Input';
import { toast } from '../../stores/useToastStore';
import { leaveServices } from '../../services/leave';
import { attendanceServices } from '../../services/attendance';
import { useAuthStore } from '../../stores/useAuthStore';

export function Leave() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const activeTabFromUrl = searchParams.get('tab');

  const [isRequestingLeave, setIsRequestingLeave] = useState(false);
  const [isRequestingExplanation, setIsRequestingExplanation] = useState(false);

  const { user } = useAuthStore();
  const userRole = (user?.role || '').toLowerCase();
  const userRoles = (user?.roles || []).map((r: any) => (typeof r === 'string' ? r : r.name || '').toLowerCase());
  const allUserRoles = [...new Set([userRole, ...userRoles])];
  const isAdmin = allUserRoles.includes('admin');
  const isHR = allUserRoles.includes('hr_manager');
  const isDeptManager = allUserRoles.includes('department_manager');
  const isTeamLead = allUserRoles.includes('team_lead');
  const isAdminOrHR = isAdmin || isHR || isDeptManager || isTeamLead;

  // API states
  const [myLeaves, setMyLeaves] = useState<any[]>([]);
  const [pendingLeaves, setPendingLeaves] = useState<any[]>([]);
  const [myExplanations, setMyExplanations] = useState<any[]>([]);
  const [pendingExplanations, setPendingExplanations] = useState<any[]>([]);
  const [approvalFilter, setApprovalFilter] = useState<'all' | 'actionable'>('all');
  const [explanationApproveModal, setExplanationApproveModal] = useState<any>(null);
  const [checkInTime, setCheckInTime] = useState('');
  const [checkOutTime, setCheckOutTime] = useState('');

  const [isLoading, setIsLoading] = useState(false);

  // Forms
  const [leaveForm, setLeaveForm] = useState({ leaveType: 'Annual', startDate: '', endDate: '', reason: '' });
  const [explanationForm, setExplanationForm] = useState({
    date: new Date().toLocaleDateString('en-CA'),
    type: 'Late',
    proposedCheckIn: '08:00',
    proposedCheckOut: '17:00',
    reason: '',
  });
  const [prefillBanner, setPrefillBanner] = useState<{
    notificationTitle?: string;
    employeeName?: string;
    department?: string;
    recordedTime?: string;
  } | null>(null);
  const [recordedAttendanceInfo, setRecordedAttendanceInfo] = useState<string>('');
  const explanationReasonRef = useRef<HTMLTextAreaElement | null>(null);
  const leaveReasonRef = useRef<HTMLTextAreaElement | null>(null);

  // Dynamic balance calculation based on myLeaves (exclude weekends for Annual leave)
  const getUsedDays = (type: string) => {
    const currentYear = new Date().getFullYear();
    return myLeaves
      .filter((l: any) => l.leaveType === type && ['Approved', 'Pending', 'Pending_Manager', 'Pending_HR', 'Pending_Admin'].includes(l.status))
      .reduce((total, l) => {
        const start = new Date(l.startDate);
        const end = new Date(l.endDate);
        const yearStart = new Date(currentYear, 0, 1);
        const yearEnd = new Date(currentYear, 11, 31, 23, 59, 59);
        const clippedStart = new Date(Math.max(start.getTime(), yearStart.getTime()));
        const clippedEnd = new Date(Math.min(end.getTime(), yearEnd.getTime()));
        const startDay = new Date(clippedStart.getFullYear(), clippedStart.getMonth(), clippedStart.getDate());
        const endDay = new Date(clippedEnd.getFullYear(), clippedEnd.getMonth(), clippedEnd.getDate());
        if (endDay < startDay) return total;

        if (startDay.getTime() === endDay.getTime()) {
          if (startDay.getDay() === 0 || startDay.getDay() === 6) return total;
          const hours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
          return total + (hours <= 4.5 ? 0.5 : 1);
        }

        let workDays = 0;
        for (let d = new Date(startDay); d <= endDay; d.setDate(d.getDate() + 1)) {
          if (d.getDay() !== 0 && d.getDay() !== 6) workDays++;
        }
        return total + workDays;
      }, 0);
  };

  const totalUsed = getUsedDays('Annual');

  const leaveBalances = [
    { type: 'Quỹ phép năm hưởng lương (12 ngày/năm)', total: 12, used: totalUsed, left: Math.max(0, 12 - totalUsed), color: 'bg-brand-50 text-brand-600' }
  ];

  const fetchMyData = useCallback(async () => {
    try {
      const [leaves, explanations] = await Promise.all([
        leaveServices.getMyLeaves(),
        leaveServices.getMyExplanations()
      ]);
      setMyLeaves(leaves || []);
      setMyExplanations(explanations || []);
    } catch (err) {
      console.error('Error fetching personal leave data:', err);
    }
  }, []);

  const fetchPendingData = useCallback(async () => {
    if (!isAdminOrHR) return;
    try {
      const [pLeaves, pExplanations] = await Promise.all([
        leaveServices.getPendingLeaves(),
        leaveServices.getPendingExplanations()
      ]);
      setPendingLeaves(pLeaves || []);
      setPendingExplanations(pExplanations || []);
    } catch (err) {
      console.error('Error fetching pending approval data:', err);
    }
  }, [isAdminOrHR]);

  useEffect(() => {
    fetchMyData();
    if (isAdminOrHR) fetchPendingData();

    const handleUpdate = () => {
      fetchMyData();
      if (isAdminOrHR) fetchPendingData();
    };

    window.addEventListener('hrms_leave_updated', handleUpdate);
    window.addEventListener('hrms_explanation_updated', handleUpdate);
    return () => {
      window.removeEventListener('hrms_leave_updated', handleUpdate);
      window.removeEventListener('hrms_explanation_updated', handleUpdate);
    };
  }, [isAdminOrHR, fetchMyData, fetchPendingData]);

  // Tự động tra cứu giờ chấm công thực tế của ngày cần giải trình để hiển thị sẵn cho nhân viên đối chiếu
  useEffect(() => {
    if (!isRequestingExplanation || !explanationForm.date) return;
    let cancelled = false;
    const [yStr, mStr] = explanationForm.date.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    if (!y || !m) return;

    attendanceServices
      .getEmployeeHistory(undefined, y, m)
      .then((res) => {
        if (cancelled) return;
        const records = res?.records || [];
        const matched = records.find((r: any) => String(r.date).slice(0, 10) === explanationForm.date);
        if (matched) {
          const inStr = matched.checkInTime
            ? new Date(matched.checkInTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
            : 'Chưa quẹt vào';
          const outStr = matched.checkOutTime
            ? new Date(matched.checkOutTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
            : 'Chưa quẹt ra';
          const statusLabel =
            matched.status === 'Late'
              ? 'Đi muộn'
              : matched.status === 'Absent'
                ? 'Vắng mặt'
                : matched.status === 'Present'
                  ? 'Đúng giờ'
                  : matched.status;
          setRecordedAttendanceInfo(`Vào: ${inStr} • Ra: ${outStr} (${statusLabel})`);
        } else {
          setRecordedAttendanceInfo(prefillBanner?.recordedTime || 'Chưa có bản ghi quẹt thẻ trong ngày này');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRecordedAttendanceInfo(prefillBanner?.recordedTime || '');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isRequestingExplanation, explanationForm.date, prefillBanner?.recordedTime]);

  const applyChatbotPrefill = useCallback(
    (payload: any) => {
      if (!payload) return;
      const formatForInput = (isoString?: string) => {
        if (!isoString) return '';
        const d = new Date(isoString);
        if (!Number.isNaN(d.getTime())) {
          const pad = (n: number) => String(n).padStart(2, '0');
          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
        }
        return String(isoString).slice(0, 16);
      };

      const actionType = payload.actionType || payload.intent;
      const prefill = payload.prefill || payload;

      if (actionType === 'prefill_explanation' || actionType === 'explanation_request') {
        setIsRequestingExplanation(true);
        setPrefillBanner({
          notificationTitle: prefill.notificationTitle || 'Thông báo từ Trợ lý AI',
          employeeName: prefill.employeeName || user?.fullName || user?.name || '',
          department: prefill.department || (user as any)?.department || '',
          recordedTime: prefill.recordedTime || '',
        });
        setExplanationForm({
          date: prefill.date || new Date().toLocaleDateString('en-CA'),
          type: prefill.explanationType || prefill.type || 'Late',
          proposedCheckIn: prefill.proposedCheckIn || '08:00',
          proposedCheckOut: prefill.proposedCheckOut || '17:00',
          // Luôn để trống lý do khi điền từ thông báo chatbot (chỉ giữ reason nếu từ voiceData có sẵn và không phải từ thông báo)
          reason: payload.fromNotification ? '' : prefill.reason || '',
        });
        setTimeout(() => {
          explanationReasonRef.current?.focus();
        }, 120);
      } else if (actionType === 'prefill_leave' || actionType === 'leave_request') {
        const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString('en-CA');
        setIsRequestingLeave(true);
        setPrefillBanner({
          notificationTitle: prefill.notificationTitle || 'Thông báo từ Trợ lý AI',
          employeeName: prefill.employeeName || user?.fullName || user?.name || '',
          department: prefill.department || (user as any)?.department || '',
        });
        setLeaveForm({
          leaveType: prefill.leaveType || 'Annual',
          startDate: formatForInput(prefill.startDate) || `${tomorrow}T08:00`,
          endDate: formatForInput(prefill.endDate) || `${tomorrow}T17:00`,
          reason: payload.fromNotification ? '' : prefill.reason || '',
        });
        setTimeout(() => {
          leaveReasonRef.current?.focus();
        }, 120);
      } else if (actionType === 'review_explanation' || actionType === 'review_leave') {
        setApprovalFilter('actionable');
      }
    },
    [user]
  );

  useEffect(() => {
    if (location.state?.chatbotPrefill) {
      applyChatbotPrefill({ ...location.state.chatbotPrefill, fromNotification: true });
      window.history.replaceState({}, document.title);
    } else if (location.state?.voiceData) {
      applyChatbotPrefill(location.state.voiceData);
      window.history.replaceState({}, document.title);
    }
  }, [location.state, applyChatbotPrefill]);

  useEffect(() => {
    const handleLivePrefill = (e: any) => {
      if (e.detail) {
        applyChatbotPrefill({ ...e.detail, fromNotification: true });
      }
    };
    window.addEventListener('hrms_chatbot_prefill', handleLivePrefill);
    return () => window.removeEventListener('hrms_chatbot_prefill', handleLivePrefill);
  }, [applyChatbotPrefill]);

  const handleCreateLeave = async () => {
    if (!leaveForm.startDate || !leaveForm.endDate || !leaveForm.reason) {
      return toast.error('Vui lòng điền đầy đủ thông tin');
    }
    setIsLoading(true);
    try {
      await leaveServices.createLeave(leaveForm);
      toast.success('Gửi đơn xin nghỉ thành công, đang chờ các cấp duyệt');
      setIsRequestingLeave(false);
      setLeaveForm({ leaveType: 'Annual', startDate: '', endDate: '', reason: '' });
      fetchMyData();
      if (isAdminOrHR) fetchPendingData();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Gửi đơn thất bại');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateExplanation = async () => {
    if (!explanationForm.date || !explanationForm.reason.trim()) {
      explanationReasonRef.current?.focus();
      return toast.error('Vui lòng tự nhập lý do giải trình chi tiết trước khi gửi');
    }
    setIsLoading(true);
    try {
      await leaveServices.createExplanation(explanationForm);
      toast.success('Gửi giải trình thành công, đang chờ các cấp duyệt');
      setIsRequestingExplanation(false);
      setPrefillBanner(null);
      setExplanationForm({
        date: new Date().toLocaleDateString('en-CA'),
        type: 'Late',
        proposedCheckIn: '08:00',
        proposedCheckOut: '17:00',
        reason: '',
      });
      fetchMyData();
      if (isAdminOrHR) fetchPendingData();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Gửi giải trình thất bại');
    } finally {
      setIsLoading(false);
    }
  };

  const handleApproveLeave = async (id: number) => {
    try {
      const res = await leaveServices.approveLeave(id);
      toast.success(res?.message || 'Đã duyệt đơn nghỉ phép');
      fetchPendingData();
      fetchMyData();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi duyệt đơn');
    }
  };

  const handleRejectLeave = async (id: number) => {
    const reason = window.prompt('Nhập lý do từ chối đơn nghỉ phép (tùy chọn):');
    if (reason === null) return;
    try {
      await leaveServices.rejectLeave(id, reason);
      toast.error('Đã từ chối đơn nghỉ phép');
      fetchPendingData();
      fetchMyData();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi từ chối đơn');
    }
  };

  const toLocalDateTimeInput = (val?: string | null) => {
    if (!val) return '';
    const d = new Date(val);
    if (isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const openApproveExplanationModal = (item: any) => {
    setExplanationApproveModal(item);
    setCheckInTime(toLocalDateTimeInput(item.proposedCheckIn));
    setCheckOutTime(toLocalDateTimeInput(item.proposedCheckOut));
  };

  const handleConfirmApproveExplanation = async () => {
    if (!explanationApproveModal) return;
    try {
      const res = await leaveServices.approveExplanation(explanationApproveModal.id, {
        checkInTime: checkInTime || undefined,
        checkOutTime: checkOutTime || undefined
      });
      toast.success(res?.message || 'Đã duyệt giải trình chấm công');
      setExplanationApproveModal(null);
      fetchPendingData();
      fetchMyData();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi duyệt giải trình');
    }
  };

  const handleRejectExplanation = async (id: number) => {
    const reason = window.prompt('Nhập lý do từ chối giải trình (tùy chọn):');
    if (reason === null) return;
    try {
      await leaveServices.rejectExplanation(id, reason);
      toast.error('Đã từ chối giải trình');
      fetchPendingData();
      fetchMyData();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi từ chối giải trình');
    }
  };

  // Kiểm tra người dùng hiện tại có đúng cấp duyệt hiện tại của đơn hay không
  const canActOnItem = useCallback((item: any) => {
    if (typeof item?.canCurrentUserAct === 'boolean') {
      return item.canCurrentUserAct;
    }
    if (!user || String(item?.employeeId) === String(user.id)) return false;
    const empDept = (item?.employee?.department || '').trim();
    const myDept = (user?.department || '').trim();
    if (item?.status === 'Pending') {
      return isTeamLead && Boolean(myDept) && empDept === myDept;
    }
    if (item?.status === 'Pending_Manager' || item?.status === 'Pending_HR') {
      return isDeptManager && Boolean(myDept) && empDept === myDept;
    }
    if (item?.status === 'Pending_Admin') {
      return isAdmin;
    }
    return false;
  }, [user, isTeamLead, isDeptManager, isAdmin]);

  const getWaitingLabel = (item: any) => {
    if (item?.waitingForLabel) return item.waitingForLabel;
    if (item?.status === 'Approved') return 'Đã duyệt hoàn tất';
    if (item?.status === 'Rejected') return 'Đã từ chối';
    if (String(item?.employeeId) === String(user?.id)) return 'Đơn của bạn (Chờ cấp trên duyệt)';
    if (item?.status === 'Pending') return `Chờ Trưởng nhóm ${item?.employee?.department ? `(${item.employee.department}) ` : ''}duyệt (Cấp 1)`;
    if (item?.status === 'Pending_Manager' || item?.status === 'Pending_HR') return `Chờ Trưởng phòng ${item?.employee?.department ? `(${item.employee.department}) ` : ''}duyệt (Cấp 2)`;
    if (item?.status === 'Pending_Admin') return 'Chờ Ban Giám Đốc duyệt';
    return 'Chỉ xem theo dõi';
  };

  const handleCancelLeave = async (id: number) => {
    if (!window.confirm('Bạn có chắc chắn muốn hủy đơn xin nghỉ phép này?')) return;
    try {
      await leaveServices.cancelLeave(id);
      toast.success('Thành công', 'Đã hủy đơn xin nghỉ phép');
      fetchMyData();
    } catch (err: any) {
      toast.error('Lỗi', err.response?.data?.message || 'Không thể hủy đơn nghỉ phép');
    }
  };

  // Badge trạng thái theo quy trình: Trưởng nhóm (Cấp 1) -> Trưởng phòng (Cấp 2 - Hoàn tất) | BGĐ chỉ xem
  const statusBadge = (status: string) => {
    switch (status) {
      case 'Pending':
        return <Badge variant="warning">Chờ Trưởng nhóm (Cấp 1)</Badge>;
      case 'Pending_Manager':
      case 'Pending_HR':
        return <Badge variant="info">Chờ Trưởng phòng (Cấp 2)</Badge>;
      case 'Pending_Admin':
        return <Badge variant="pending">Chờ BGĐ duyệt</Badge>;
      case 'Approved':
        return <Badge variant="active">Đã duyệt hoàn tất</Badge>;
      case 'Rejected':
        return <Badge variant="danger">Bị từ chối</Badge>;
      default:
        return <Badge variant="default">{status}</Badge>;
    }
  };

  const renderApprovalProgress = (item: any) => {
    const inProgress = ['Pending', 'Pending_Manager', 'Pending_HR', 'Pending_Admin'].includes(item.status);
    return (
      <div className="text-xs space-y-0.5">
        <div className="flex items-center gap-1">
          <span className="text-text-muted">Cấp 1 (Trưởng nhóm):</span>
          {item.teamLeadApprover ? (
            <span className="text-green-600 dark:text-green-400 font-medium">✓ {item.teamLeadApprover.fullName}</span>
          ) : item.status === 'Pending' ? (
            <span className="text-amber-500 font-medium">⏳ Đang chờ</span>
          ) : (
            <span className="text-text-muted">Miễn / Chuyển thẳng</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <span className="text-text-muted">Cấp 2 (Trưởng phòng):</span>
          {item.managerApprover ? (
            <span className="text-green-600 dark:text-green-400 font-medium">✓ {item.managerApprover.fullName}</span>
          ) : (item.status === 'Pending_Manager' || item.status === 'Pending_HR') ? (
            <span className="text-blue-500 font-medium">⏳ Đang chờ chốt</span>
          ) : item.status === 'Pending' ? (
            <span className="text-text-muted">Chờ Cấp 1</span>
          ) : item.status === 'Approved' && item.approver ? (
            <span className="text-green-600 dark:text-green-400 font-medium">✓ BGĐ duyệt thay ({item.approver.fullName})</span>
          ) : (
            <span className="text-text-muted">Chờ BGĐ</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <span className="text-text-muted">BGĐ:</span>
          {item.status === 'Pending_Admin' ? (
            <span className="text-purple-500 font-medium">⏳ Đang chờ BGĐ duyệt</span>
          ) : (
            <span className="text-text-muted">👁️ Xem theo dõi</span>
          )}
        </div>
        {inProgress && item.nextApproverNames && (
          <div className="pt-1 mt-1 border-t border-border/60 text-[11px] text-brand-600 dark:text-brand-400 font-medium">
            👉 Người duyệt tiếp: {item.nextApproverNames}
          </div>
        )}
        {inProgress && item.missingApproverWarning && (
          <div className="pt-1 mt-1 border-t border-border/60 text-[11px] text-amber-600 dark:text-amber-400 font-medium">
            ⚠️ {item.missingApproverWarning}
          </div>
        )}
      </div>
    );
  };

  const getApprovalButtonText = (item: any) => {
    const status = typeof item === 'string' ? item : item?.status;
    if (typeof item === 'object' && item?.isFallbackAction && isAdmin) {
      return 'BGĐ duyệt thay (Khuyết TP)';
    }
    if (status === 'Pending') {
      return isDeptManager && !isTeamLead ? 'Duyệt hoàn tất (TP)' : 'Duyệt Cấp 1 (Trưởng nhóm)';
    }
    if (status === 'Pending_Manager' || status === 'Pending_HR') {
      return 'Phê duyệt hoàn tất (Trưởng phòng)';
    }
    if (status === 'Pending_Admin') {
      return 'Phê duyệt (BGĐ)';
    }
    return 'Duyệt';
  };

  const typeLabel = (type: string) => {
    const dict: Record<string, string> = {
      Annual: 'Nghỉ phép năm', Sick: 'Nghỉ ốm', Personal: 'Việc riêng', Unpaid: 'Nghỉ không lương',
      Late: 'Đi muộn', Missing_Punch: 'Quên chấm công', Leave_Early: 'Về sớm'
    };
    return dict[type] || type;
  };

  const formatDateTime = (dateString: string) => {
    if (!dateString) return '--';
    const d = new Date(dateString);
    return d.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  const myLeaveColumns: ColumnDef<any>[] = [
    { accessor: 'leaveType', label: 'Loại nghỉ', render: (item) => <span className="font-medium">{typeLabel(item.leaveType)}</span> },
    { accessor: 'dates', label: 'Thời gian', render: (item) => <span className="text-[13px]">{formatDateTime(item.startDate)}<br/>đến {formatDateTime(item.endDate)}</span> },
    { accessor: 'reason', label: 'Lý do', render: (item) => (
      <div>
        <span>{item.reason}</span>
        {item.status === 'Rejected' && item.rejectionReason && (
          <p className="text-xs text-red-500 mt-1">Lý do từ chối: {item.rejectionReason}</p>
        )}
      </div>
    )},
    { accessor: 'progress', label: 'Tiến trình duyệt', render: (item) => renderApprovalProgress(item) },
    { accessor: 'status', label: 'Trạng thái', render: (item) => statusBadge(item.status) },
    {
      accessor: 'action',
      label: 'Thao tác',
      render: (item) => (
        ['Pending', 'Pending_Manager', 'Pending_HR', 'Pending_Admin'].includes(item.status) ? (
          <Button 
            size="xs" 
            variant="ghost" 
            className="text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/30"
            onClick={() => handleCancelLeave(item.id)}
          >
            <Trash2 className="w-3.5 h-3.5 mr-1" /> Hủy
          </Button>
        ) : null
      )
    }
  ];

  const pendingLeaveColumns: ColumnDef<any>[] = [
    { 
      accessor: 'employee', 
      label: 'Nhân viên', 
      render: (item) => (
        <div>
          <span className="font-semibold block">{item.employee?.fullName}</span>
          <span className="text-xs text-text-muted">{item.employee?.department || 'Chưa phân phòng'} ({item.employee?.code})</span>
        </div>
      )
    },
    { accessor: 'leaveType', label: 'Loại nghỉ', render: (item) => <span className="font-medium">{typeLabel(item.leaveType)}</span> },
    { accessor: 'dates', label: 'Thời gian', render: (item) => <span className="text-[13px]">{formatDateTime(item.startDate)}<br/>đến {formatDateTime(item.endDate)}</span> },
    { accessor: 'reason', label: 'Lý do' },
    { accessor: 'progress', label: 'Tiến trình duyệt', render: (item) => renderApprovalProgress(item) },
    { accessor: 'status', label: 'Cấp hiện tại', render: (item) => statusBadge(item.status) },
    {
      accessor: 'actions', 
      label: 'Thao tác / Theo dõi',
      render: (item) => canActOnItem(item) ? (
        <div className="flex gap-2">
          <Button 
            variant="outline" 
            size="sm" 
            className="text-green-600 border-green-300 hover:bg-green-50 dark:hover:bg-green-950/30" 
            onClick={() => handleApproveLeave(item.id)}
          >
            <Check className="w-4 h-4 mr-1" /> {getApprovalButtonText(item)}
          </Button>
          <Button 
            variant="outline" 
            size="sm" 
            className="text-red-600 border-red-300 hover:bg-red-50 dark:hover:bg-red-950/30" 
            onClick={() => handleRejectLeave(item.id)}
          >
            <X className="w-4 h-4 mr-1" /> Từ chối
          </Button>
        </div>
      ) : (
        <span
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface-alt text-text-sec border border-border"
          title="Quy trình bắt buộc: Trưởng nhóm duyệt Cấp 1 -> Trưởng phòng duyệt Cấp 2 (BGĐ chỉ xem theo dõi, chỉ duyệt thay khi khuyết Trưởng phòng)."
        >
          {item.isViewOnlyForBGD || isAdmin || isHR ? (
            <Eye className="w-3.5 h-3.5 text-brand-500 flex-shrink-0" />
          ) : (
            <Lock className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
          )}
          {getWaitingLabel(item)}
        </span>
      )
    }
  ];

  const myExplanationColumns: ColumnDef<any>[] = [
    { accessor: 'date', label: 'Ngày vi phạm', render: (item) => <span className="font-medium">{new Date(item.date).toLocaleDateString('vi-VN')}</span> },
    { accessor: 'type', label: 'Loại vi phạm', render: (item) => <span className="font-medium">{typeLabel(item.type)}</span> },
    { accessor: 'reason', label: 'Lý do giải trình', render: (item) => (
      <div>
        <span>{item.reason}</span>
        {item.status === 'Rejected' && item.rejectionReason && (
          <p className="text-xs text-red-500 mt-1">Lý do từ chối: {item.rejectionReason}</p>
        )}
      </div>
    )},
    { accessor: 'progress', label: 'Tiến trình duyệt', render: (item) => renderApprovalProgress(item) },
    { accessor: 'status', label: 'Trạng thái', render: (item) => statusBadge(item.status) }
  ];

  const pendingExplanationColumns: ColumnDef<any>[] = [
    { 
      accessor: 'employee', 
      label: 'Nhân viên', 
      render: (item) => (
        <div>
          <span className="font-semibold block">{item.employee?.fullName}</span>
          <span className="text-xs text-text-muted">{item.employee?.department || 'Chưa phân phòng'} ({item.employee?.code})</span>
        </div>
      )
    },
    { accessor: 'date', label: 'Ngày vi phạm', render: (item) => <span className="font-medium">{new Date(item.date).toLocaleDateString('vi-VN')}</span> },
    { accessor: 'type', label: 'Loại vi phạm', render: (item) => <span className="font-medium">{typeLabel(item.type)}</span> },
    { accessor: 'reason', label: 'Lý do giải trình', render: (item) => (
      <div>
        <span>{item.reason}</span>
        {(item.proposedCheckIn || item.proposedCheckOut) && (
          <p className="text-xs text-brand-600 dark:text-brand-400 mt-1 font-mono">
            Giờ đề xuất: {item.proposedCheckIn ? new Date(item.proposedCheckIn).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '--:--'} - {item.proposedCheckOut ? new Date(item.proposedCheckOut).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '--:--'}
          </p>
        )}
      </div>
    )},
    { accessor: 'progress', label: 'Tiến trình duyệt', render: (item) => renderApprovalProgress(item) },
    { accessor: 'status', label: 'Cấp hiện tại', render: (item) => statusBadge(item.status) },
    {
      accessor: 'actions', 
      label: 'Thao tác / Theo dõi',
      render: (item) => canActOnItem(item) ? (
        <div className="flex gap-2">
          <Button 
            variant="outline" 
            size="sm" 
            className="text-green-600 border-green-300 hover:bg-green-50 dark:hover:bg-green-950/30" 
            onClick={() => openApproveExplanationModal(item)}
          >
            <Check className="w-4 h-4 mr-1" /> {getApprovalButtonText(item)}
          </Button>
          <Button 
            variant="outline" 
            size="sm" 
            className="text-red-600 border-red-300 hover:bg-red-50 dark:hover:bg-red-950/30" 
            onClick={() => handleRejectExplanation(item.id)}
          >
            <X className="w-4 h-4 mr-1" /> Từ chối
          </Button>
        </div>
      ) : (
        <span
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface-alt text-text-sec border border-border"
          title="Quy trình bắt buộc: Trưởng nhóm duyệt Cấp 1 -> Trưởng phòng duyệt Cấp 2 (BGĐ chỉ xem theo dõi, chỉ duyệt thay khi khuyết Trưởng phòng)."
        >
          {item.isViewOnlyForBGD || isAdmin || isHR ? (
            <Eye className="w-3.5 h-3.5 text-brand-500 flex-shrink-0" />
          ) : (
            <Lock className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
          )}
          {getWaitingLabel(item)}
        </span>
      )
    }
  ];

  const requestLeaveForm = (
    <Card className="max-w-2xl animate-slide-up">
      <CardHeader>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setIsRequestingLeave(false)}>
            <ArrowLeft className="w-4 h-4" />
          </Button>
          <CardTitle>Tạo đơn xin nghỉ</CardTitle>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        {prefillBanner && (
          <div className="p-3 rounded-lg bg-brand-50/80 dark:bg-brand-950/40 border border-brand-200 dark:border-brand-800 flex items-start gap-2.5 text-xs">
            <Bot className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
            <div className="text-text-primary leading-relaxed">
              <span className="font-semibold text-brand-700 dark:text-brand-300">
                Đã điền sẵn từ thông báo ({prefillBanner.notificationTitle}):
              </span>{' '}
              Thông tin nhân viên và thời gian đã được ghi trước. Phần <strong>Lý do nghỉ</strong> được để trống để bạn tự điền.
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Họ và tên nhân viên</label>
            <Input
              type="text"
              readOnly
              className="bg-surface-alt text-text-sec cursor-not-allowed"
              value={prefillBanner?.employeeName || user?.fullName || user?.name || ''}
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Phòng ban</label>
            <Input
              type="text"
              readOnly
              className="bg-surface-alt text-text-sec cursor-not-allowed"
              value={prefillBanner?.department || (user as any)?.department || 'Chưa phân phòng'}
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Loại nghỉ</label>
            <select 
              className="w-full rounded-md border border-border bg-surface text-sm p-2 focus:ring-2 focus:ring-brand-500/30"
              value={leaveForm.leaveType}
              onChange={(e) => setLeaveForm({...leaveForm, leaveType: e.target.value})}
            >
              <option value="Annual">Nghỉ phép năm</option>
              <option value="Sick">Nghỉ ốm</option>
              <option value="Personal">Việc riêng</option>
              <option value="Unpaid">Nghỉ không lương</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Từ lúc</label>
            <Input type="datetime-local" value={leaveForm.startDate} onChange={(e) => setLeaveForm({...leaveForm, startDate: e.target.value})} />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Đến lúc</label>
            <Input type="datetime-local" value={leaveForm.endDate} onChange={(e) => setLeaveForm({...leaveForm, endDate: e.target.value})} />
          </div>
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">
            Lý do nghỉ <span className="text-danger">*</span>{' '}
            <span className="text-xs font-normal text-text-muted">(Nhân viên tự điền)</span>
          </label>
          <textarea 
            ref={leaveReasonRef}
            className="w-full rounded-md border border-border bg-surface text-sm p-3 min-h-[100px] focus:ring-2 focus:ring-brand-500/30"
            value={leaveForm.reason}
            onChange={(e) => setLeaveForm({...leaveForm, reason: e.target.value})}
            placeholder="Ghi rõ lý do xin nghỉ của bạn..."
          ></textarea>
        </div>
      </CardBody>
      <CardFooter>
        <Button variant="ghost" onClick={() => { setIsRequestingLeave(false); setPrefillBanner(null); }}>Hủy</Button>
        <Button variant="primary" onClick={handleCreateLeave} isLoading={isLoading}>Gửi đơn (Qua các cấp duyệt)</Button>
      </CardFooter>
    </Card>
  );

  const requestExplanationForm = (
    <Card className="max-w-2xl animate-slide-up">
      <CardHeader>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => { setIsRequestingExplanation(false); setPrefillBanner(null); }}>
            <ArrowLeft className="w-4 h-4" />
          </Button>
          <CardTitle>Gửi giải trình chấm công mới</CardTitle>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        {prefillBanner && (
          <div className="p-3 rounded-lg bg-brand-50/80 dark:bg-brand-950/40 border border-brand-200 dark:border-brand-800 flex items-start gap-2.5 text-xs">
            <Bot className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
            <div className="text-text-primary leading-relaxed">
              <span className="font-semibold text-brand-700 dark:text-brand-300">
                Trợ lý AI đã điền sẵn từ thông báo "{prefillBanner.notificationTitle}":
              </span>{' '}
              Họ tên, phòng ban, ngày/giờ chấm công và loại vi phạm đã được ghi trước. Phần{' '}
              <strong>Lý do giải trình</strong> được để trống để bạn tự điền.
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Họ và tên nhân viên</label>
            <Input
              type="text"
              readOnly
              className="bg-surface-alt text-text-sec cursor-not-allowed"
              value={prefillBanner?.employeeName || user?.fullName || user?.name || ''}
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Phòng ban</label>
            <Input
              type="text"
              readOnly
              className="bg-surface-alt text-text-sec cursor-not-allowed"
              value={prefillBanner?.department || (user as any)?.department || 'Chưa phân phòng'}
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Ngày chấm công cần giải trình</label>
            <Input 
              type="date" 
              value={explanationForm.date} 
              onChange={(e) => setExplanationForm({...explanationForm, date: e.target.value})} 
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Loại vi phạm</label>
            <select 
              className="w-full rounded-md border border-border bg-surface text-sm p-2 focus:ring-2 focus:ring-brand-500/30 h-10"
              value={explanationForm.type}
              onChange={(e) => setExplanationForm({...explanationForm, type: e.target.value})}
            >
              <option value="Late">Đi muộn</option>
              <option value="Missing_Punch">Quên chấm công (Check-in/Check-out)</option>
              <option value="Leave_Early">Về sớm</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Giờ vào đề xuất cập nhật</label>
            <Input
              type="time"
              value={explanationForm.proposedCheckIn}
              onChange={(e) => setExplanationForm({ ...explanationForm, proposedCheckIn: e.target.value })}
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Giờ ra đề xuất cập nhật</label>
            <Input
              type="time"
              value={explanationForm.proposedCheckOut}
              onChange={(e) => setExplanationForm({ ...explanationForm, proposedCheckOut: e.target.value })}
            />
          </div>
        </div>
        {recordedAttendanceInfo && (
          <div className="px-3 py-2 rounded-md bg-surface-alt border border-border text-xs text-text-sec flex items-center justify-between gap-2">
            <span>⏱️ Dữ liệu chấm công ghi nhận ngày {explanationForm.date}:</span>
            <span className="font-semibold text-text-primary">{recordedAttendanceInfo}</span>
          </div>
        )}
        <div>
          <label className="block text-sm font-medium mb-1">
            Lý do giải trình chi tiết <span className="text-danger">*</span>{' '}
            <span className="text-xs font-normal text-text-muted">(Bắt buộc nhân viên tự điền)</span>
          </label>
          <textarea 
            ref={explanationReasonRef}
            className="w-full rounded-md border border-brand-400/70 bg-surface text-sm p-3 min-h-[110px] focus:ring-2 focus:ring-brand-500/40 focus:outline-none"
            value={explanationForm.reason}
            onChange={(e) => setExplanationForm({...explanationForm, reason: e.target.value})}
            placeholder="Vui lòng tự nhập lý do thực tế (đi muộn, quên quẹt thẻ hoặc về sớm)..."
          ></textarea>
        </div>
      </CardBody>
      <CardFooter>
        <Button variant="ghost" onClick={() => { setIsRequestingExplanation(false); setPrefillBanner(null); }}>Hủy</Button>
        <Button variant="primary" onClick={handleCreateExplanation} isLoading={isLoading}>Gửi giải trình</Button>
      </CardFooter>
    </Card>
  );

  const tabs: any[] = [
    {
      id: 'my-leave',
      label: 'Đơn nghỉ của tôi',
      content: (
        <div className="space-y-6 animate-fade-in">
          {isRequestingLeave ? requestLeaveForm : (
            <>
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-semibold">Quỹ ngày nghỉ (Năm {new Date().getFullYear()})</h3>
                <Button variant="primary" onClick={() => setIsRequestingLeave(true)}>
                  <FileText className="w-4 h-4 mr-2" /> Tạo đơn nghỉ
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-4">
                {leaveBalances.map((b, i) => (
                  <Card key={i} className="p-4 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-full flex items-center justify-center ${b.color}`}>
                        <CalendarIcon className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="font-medium text-sm">{b.type}</p>
                        <p className="text-xs text-text-muted">Tổng: {b.total} ngày</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-2xl font-bold text-brand-600">{b.left}</p>
                      <p className="text-xs text-text-muted">còn lại</p>
                    </div>
                  </Card>
                ))}
              </div>
              
              <h3 className="font-semibold mt-8 mb-4">Lịch sử xin nghỉ (Trưởng nhóm duyệt → Trưởng phòng duyệt)</h3>
              <Card>
                <div className="p-0">
                  <Table columns={myLeaveColumns} data={myLeaves} emptyState="Bạn chưa có đơn xin nghỉ nào." pagination pageSize={5} />
                </div>
              </Card>
            </>
          )}
        </div>
      )
    },
    {
      id: 'my-explanation',
      label: 'Giải trình của tôi',
      content: (
        <div className="space-y-6 animate-fade-in">
          {isRequestingExplanation ? requestExplanationForm : (
            <>
              <div className="flex justify-between items-center mb-4">
                <div>
                  <h3 className="font-semibold text-base">Lịch sử giải trình vi phạm chấm công</h3>
                  <p className="text-xs text-text-muted">Quy trình bắt buộc: Trưởng nhóm (Cấp 1) → Trưởng phòng (Cấp 2 - Chốt) • Ban Giám Đốc xem theo dõi</p>
                </div>
                <Button variant="primary" onClick={() => setIsRequestingExplanation(true)}>
                  <Clock className="w-4 h-4 mr-2" /> Tạo giải trình mới
                </Button>
              </div>
              <Card>
                <div className="p-0">
                  <Table 
                    columns={myExplanationColumns} 
                    data={myExplanations} 
                    emptyState="Bạn chưa có đơn giải trình nào." 
                    pagination 
                    pageSize={5} 
                  />
                </div>
              </Card>
            </>
          )}
        </div>
      )
    }
  ];

  if (isAdminOrHR) {
    const actionableLeaves = pendingLeaves.filter(canActOnItem);
    const actionableExplanations = pendingExplanations.filter(canActOnItem);
    const displayedLeaves = approvalFilter === 'actionable' ? actionableLeaves : pendingLeaves;
    const displayedExplanations = approvalFilter === 'actionable' ? actionableExplanations : pendingExplanations;

    const renderFilterToggle = (actionableCount: number, totalCount: number) => (
      <div className="flex items-center gap-1 bg-surface-alt p-1 rounded-lg border border-border text-xs">
        <button
          type="button"
          onClick={() => setApprovalFilter('all')}
          className={`px-2.5 py-1 rounded-md font-medium transition-colors ${approvalFilter === 'all' ? 'bg-surface shadow text-brand-600' : 'text-text-muted hover:text-text-primary'}`}
        >
          Tất cả tiến trình ({totalCount})
        </button>
        <button
          type="button"
          onClick={() => setApprovalFilter('actionable')}
          className={`px-2.5 py-1 rounded-md font-medium transition-colors ${approvalFilter === 'actionable' ? 'bg-surface shadow text-brand-600' : 'text-text-muted hover:text-text-primary'}`}
        >
          Đến lượt tôi duyệt ({actionableCount})
        </button>
      </div>
    );

    tabs.push({
      id: 'approval',
      label: isAdmin && !isDeptManager && !isTeamLead
        ? `Theo dõi Đơn Nghỉ (${actionableLeaves.length > 0 ? `${actionableLeaves.length} cần xử lý` : pendingLeaves.length})`
        : `Duyệt Đơn Nghỉ (${actionableLeaves.length})`,
      content: (
        <div className="space-y-6 animate-fade-in">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
              <div>
                <CardTitle>
                  {isAdmin && !isDeptManager && !isTeamLead ? 'Theo dõi đơn nghỉ toàn công ty (Chế độ BGĐ)' : 'Danh sách đơn nghỉ chờ duyệt'}
                </CardTitle>
                <p className="text-xs text-text-muted mt-1">
                  {isAdmin && '👁️ Bạn là Ban Giám Đốc (Admin): mặc định chỉ xem theo dõi tiến trình. Hệ thống chỉ mở nút duyệt cho BGĐ khi phòng ban khuyết Trưởng phòng hoặc đơn của cấp Quản lý.'}
                  {isHR && !isAdmin && '📋 Bạn là HR Manager: theo dõi tiến trình nghỉ phép toàn công ty.'}
                  {isDeptManager && !isAdmin && '🏢 Bạn là Trưởng phòng (Cấp 2): phê duyệt hoàn tất các đơn đã qua Trưởng nhóm (Cấp 1).'}
                  {isTeamLead && !isDeptManager && !isAdmin && '👥 Bạn là Trưởng nhóm (Cấp 1): xét duyệt bước đầu các đơn của thành viên cùng phòng ban.'}
                </p>
              </div>
              {renderFilterToggle(actionableLeaves.length, pendingLeaves.length)}
            </CardHeader>
            <div className="p-0">
              <Table 
                columns={pendingLeaveColumns} 
                data={displayedLeaves} 
                emptyState={approvalFilter === 'actionable' ? 'Hiện không có đơn xin nghỉ nào cần bạn duyệt.' : 'Không có đơn xin nghỉ nào.'} 
                pagination 
                pageSize={10} 
              />
            </div>
          </Card>
        </div>
      )
    });

    tabs.push({
      id: 'explanation-approval',
      label: isAdmin && !isDeptManager && !isTeamLead
        ? `Theo dõi Giải Trình (${actionableExplanations.length > 0 ? `${actionableExplanations.length} cần xử lý` : pendingExplanations.length})`
        : `Duyệt Giải Trình (${actionableExplanations.length})`,
      content: (
        <div className="space-y-6 animate-fade-in">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
              <div>
                <CardTitle>
                  {isAdmin && !isDeptManager && !isTeamLead ? 'Theo dõi giải trình & điều chỉnh chấm công (Chế độ BGĐ)' : 'Danh sách giải trình & điều chỉnh chấm công'}
                </CardTitle>
                <p className="text-xs text-text-muted mt-1">
                  Thứ tự bắt buộc: Trưởng nhóm duyệt (Cấp 1) → Trưởng phòng duyệt hoàn tất (Cấp 2). Ban Giám Đốc chỉ xem theo dõi (chỉ duyệt thay khi phòng ban khuyết Trưởng phòng).
                </p>
              </div>
              {renderFilterToggle(actionableExplanations.length, pendingExplanations.length)}
            </CardHeader>
            <div className="p-0">
              <Table 
                columns={pendingExplanationColumns} 
                data={displayedExplanations} 
                emptyState={approvalFilter === 'actionable' ? 'Hiện không có đơn giải trình nào cần bạn duyệt.' : 'Không có đơn giải trình nào.'} 
                pagination 
                pageSize={10} 
              />
            </div>
          </Card>
        </div>
      )
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-h2 font-bold mb-1">Nghỉ phép & Giải trình chấm công</h1>
        <p className="text-text-sec">Quy trình duyệt bắt buộc: Trưởng nhóm (Cấp 1) → Trưởng phòng (Cấp 2 - Hoàn tất) • Ban Giám Đốc xem theo dõi (duyệt dự phòng khi khuyết Trưởng phòng).</p>
      </div>
      <Tabs key={activeTabFromUrl || 'my-leave'} tabs={tabs} defaultTab={activeTabFromUrl || 'my-leave'} />

      {explanationApproveModal && createPortal(
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[9999] p-4 animate-fade-in">
          <div className="bg-surface rounded-xl w-full max-w-md shadow-2xl border border-border overflow-hidden">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between">
              <h2 className="text-lg font-bold text-text-primary">
                {getApprovalButtonText(explanationApproveModal)} — Giải trình chấm công
              </h2>
              <button
                type="button"
                onClick={() => setExplanationApproveModal(null)}
                className="w-8 h-8 flex items-center justify-center rounded-lg text-text-muted hover:text-text-primary hover:bg-surface-alt transition-colors"
                title="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-text-sec mb-0.5">Nhân viên</p>
                  <p className="font-semibold text-text-primary">{explanationApproveModal.employee?.fullName}</p>
                </div>
                <div>
                  <p className="text-text-sec mb-0.5">Ngày & Loại</p>
                  <p className="font-semibold text-text-primary">
                    {new Date(explanationApproveModal.date).toLocaleDateString('vi-VN')} ({typeLabel(explanationApproveModal.type)})
                  </p>
                </div>
              </div>
              <div>
                <p className="text-sm font-medium text-text-sec mb-1">Lý do giải trình</p>
                <p className="text-sm p-3 bg-surface-alt rounded-lg border border-border text-text-primary">{explanationApproveModal.reason}</p>
              </div>
              <div className="border-t border-border pt-4">
                <p className="text-sm font-medium text-text-primary mb-1">
                  {explanationApproveModal.status === 'Pending' && isTeamLead
                    ? 'Đề xuất giờ check-in / check-out lên Trưởng phòng (Tuỳ chọn)'
                    : 'Xác nhận giờ chấm công cập nhật (Tuỳ chọn)'}
                </p>
                <p className="text-xs text-text-muted mb-3">
                  Nếu để trống, hệ thống sẽ áp dụng giờ ca hành chính tiêu chuẩn (08:00 - 17:00) khi Trưởng phòng duyệt hoàn tất Cấp 2.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-text-sec mb-1">Giờ vào</label>
                    <input
                      type="datetime-local"
                      className="w-full p-2 bg-surface text-text-primary border border-border rounded-lg text-xs focus:ring-2 focus:ring-brand-500/30"
                      value={checkInTime}
                      onChange={(e) => setCheckInTime(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-text-sec mb-1">Giờ ra</label>
                    <input
                      type="datetime-local"
                      className="w-full p-2 bg-surface text-text-primary border border-border rounded-lg text-xs focus:ring-2 focus:ring-brand-500/30"
                      value={checkOutTime}
                      onChange={(e) => setCheckOutTime(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            </div>
            <div className="px-5 py-4 border-t border-border bg-surface-alt flex justify-end gap-2">
              <Button variant="outline" onClick={() => setExplanationApproveModal(null)}>Hủy</Button>
              <Button variant="primary" onClick={handleConfirmApproveExplanation}>
                <Check className="w-4 h-4 mr-1.5" /> {getApprovalButtonText(explanationApproveModal)}
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
