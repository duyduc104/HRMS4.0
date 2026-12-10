import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { DollarSign, ArrowUpRight, ArrowDownRight, Printer, FileCheck, Download, Check, X, Landmark, RotateCcw, Lock, Eye, Wallet, Search, Calculator, Users, CheckCircle2, ClipboardCheck } from 'lucide-react';
import { io } from 'socket.io-client';
import { Card, CardHeader, CardTitle, CardFooter } from '../../components/ui/Card/Card';
import { Button } from '../../components/ui/Button/Button';
import { Badge } from '../../components/ui/Badge/Badge';
import { Table, type ColumnDef } from '../../components/ui/Table/Table';
import { toast } from '../../stores/useToastStore';
import api from '../../services/api';
import { leaveServices } from '../../services/leave';
import { useAuthStore } from '../../stores/useAuthStore';
import { AdvanceRequest } from './AdvanceRequest';
import { SepayWebhookSimulatorModal } from './SepayWebhookSimulatorModal';
import { formatCurrency, formatTime, formatDate } from '../../utils/format';

export function Payroll() {
  const { user, token } = useAuthStore();
  const [searchParams] = useSearchParams();
  
  const currentYear = new Date().getFullYear();
  const currentMonth = String(new Date().getMonth() + 1).padStart(2, '0');
  const [selectedPeriod, setSelectedPeriod] = useState(`${currentMonth}/${currentYear}`);
  const initialPayrollTab = (searchParams.get('tab') === 'advance' ? 'advance' : searchParams.get('tab') === 'explanations' ? 'explanations' : 'payroll');
  const [activeTab, setActiveTab] = useState<'payroll' | 'advance' | 'explanations'>(initialPayrollTab);

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'advance' || t === 'explanations' || t === 'payroll') {
      setActiveTab(t);
    }
  }, [searchParams]);
  
  const [pendingExplanations, setPendingExplanations] = useState<any[]>([]);
  const [explanationApproveModal, setExplanationApproveModal] = useState<any>(null);
  const [checkInTime, setCheckInTime] = useState('');
  const [checkOutTime, setCheckOutTime] = useState('');
  
  const [payrolls, setPayrolls] = useState<any[]>([]);
  const [searchPayroll, setSearchPayroll] = useState('');
  const [loading, setLoading] = useState(false);
  const [calculating, setCalculating] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [simulateRequest, setSimulateRequest] = useState<any>(null);
  const [isSimulating, setIsSimulating] = useState(false);
  const [isWebhookSimulatorOpen, setIsWebhookSimulatorOpen] = useState(false);
  const [sepaySandboxMode, setSepaySandboxMode] = useState(false);
  const [editAdvanceModal, setEditAdvanceModal] = useState<{ item: any; amount: string } | null>(null);

  const userRole = (user?.role || '').toLowerCase().replace(/\s+/g, '_');
  const userRoles = (user?.roles || []).map((r: any) => 
    (typeof r === 'string' ? r : r.name || '').toLowerCase().replace(/\s+/g, '_')
  );
  const allRoles = [...new Set([userRole, ...userRoles])];
  const isAdmin = allRoles.includes('admin');
  const isHR = allRoles.includes('hr_manager');
  const isDeptManager = allRoles.includes('department_manager');
  const isTeamLead = allRoles.includes('team_lead');
  const isAdminOrHR = allRoles.some(r => ['admin', 'hr_manager', 'accountant'].includes(r));
  const canApproveExplanations = allRoles.some(r => ['admin', 'hr_manager', 'department_manager', 'team_lead'].includes(r));
  const canManage = isAdminOrHR;

  const [explanationModal, setExplanationModal] = useState<{ date: string } | null>(null);
  const [explanationReason, setExplanationReason] = useState('');
  const [explanationType, setExplanationType] = useState('Missing_Punch');

  // Generate 12 months for the current year (descending)
  const monthOptions = Array.from({ length: 12 }, (_, i) => {
    const m = String(12 - i).padStart(2, '0');
    return `${m}/${currentYear}`;
  });

  const handleSelectAll = (checked: boolean) => {

    
    if (checked) {
      setSelectedIds(payrolls.map(p => p.id));
    } else {
      setSelectedIds([]);
    }
  };

  const handleSelect = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedIds(prev => [...prev, id]);
    } else {
      setSelectedIds(prev => prev.filter(item => item !== id));
    }
  };

  const fetchPayroll = useCallback(async () => {
    try {
      setLoading(true);
      const [month, year] = selectedPeriod.split('/');
      
      if (isAdminOrHR) {
        const endpoint = `/payroll?month=${month}&year=${year}`;
        const res = await api.get(endpoint);
        setPayrolls(res.data);
      } else {
        const endpoint = `/payroll/me`;
        const res = await api.get(endpoint);
        const filtered = res.data.filter((p: any) => `${String(p.periodMonth).padStart(2, '0')}/${p.periodYear}` === selectedPeriod);
        setPayrolls(filtered);

        if (filtered.length > 0) {
          setLoadingDetails(true);
          try {
            const attRes = await api.get(`/attendance/employee-history?employeeId=${user?.id}&month=${month}&year=${year}`);
            const validAttendances = attRes.data.records.filter((r: any) => ['Present', 'Late', 'Half-day'].includes(r.status));
            setAttendanceDetails(validAttendances.sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime()));
            
            const advRes = await api.get(`/advance-requests/me?month=${month}&year=${year}`);
            setAdvanceDetails(advRes.data.filter((r: any) => r.status === 'Approved'));
          } catch {
            console.error('Error fetching details');
          }
          setLoadingDetails(false);
        } else {
          setAttendanceDetails([]);
          setAdvanceDetails([]);
        }
      }
      setSelectedIds([]);
    } catch {
      toast.error('Lỗi', 'Không thể tải bảng lương');
    } finally {
      setLoading(false);
    }
  }, [selectedPeriod, user]);

  const fetchPendingExplanations = useCallback(async () => {
    if (!canApproveExplanations) return;
    try {
      const explanations = await leaveServices.getPendingExplanations();
      setPendingExplanations(explanations);
    } catch (err) {
      console.error(err);
    }
  }, [canApproveExplanations]);

  useEffect(() => {
    fetchPayroll();
    fetchPendingExplanations();
  }, [fetchPayroll, fetchPendingExplanations]);

  // Kiểm tra chế độ SePay Production hay Sandbox từ Backend để tự động ẩn/hiện công cụ giả lập
  useEffect(() => {
    if (!isAdminOrHR) return;
    api
      .get('/sepay/mode')
      .then((res) => setSepaySandboxMode(Boolean(res.data?.sandboxMode)))
      .catch(() => setSepaySandboxMode(false));
  }, [isAdminOrHR]);

  // Lắng nghe sự kiện thanh toán lương realtime qua Socket.io (tự động đóng popup QR khi SePay xác nhận)
  useEffect(() => {
    if (!token) return;
    const backendUrl = import.meta.env.VITE_API_URL
      ? import.meta.env.VITE_API_URL.replace(/\/api\/?$/, '')
      : window.location.origin;
    const socket = io(backendUrl, { auth: { token } });

    socket.on('payroll_payment_success', (data: any) => {
      toast.success('Lương đã về tài khoản!', data?.message || 'Phiếu lương đã được thanh toán qua SePay.');
      setSimulateRequest(null);
      fetchPayroll();
    });

    return () => {
      socket.disconnect();
    };
  }, [token, fetchPayroll]);


  const filteredPayrolls = payrolls.filter((p) => {
    const q = searchPayroll.trim().toLowerCase();
    if (!q) return true;
    return (
      (p.employee?.fullName || '').toLowerCase().includes(q) ||
      (p.employee?.code || '').toLowerCase().includes(q) ||
      (p.employee?.department || '').toLowerCase().includes(q)
    );
  });

  // Quy đổi thu nhập theo công thực tế khớp với công thức tính netSalary ở Backend
  const getActualIncomeBreakdown = (p: any) => {
    const baseSalary = Number(p?.baseSalary || 0);
    const allowance = Number(p?.allowance || 0);
    const overtimePay = Number(p?.overtimePay || 0);
    const workedHours = Number(p?.workedHours || 0);
    const deductions = Number(p?.deductions || 0);
    const tax = Number(p?.tax || 0);
    const advancePayment = Number(p?.advancePayment || 0);
    const netSalary = Number(p?.netSalary || 0);
    const totalDeductions = deductions + tax + advancePayment;

    if (p?.grossSalary !== null && p?.grossSalary !== undefined) {
      const actualGross = Math.round(Number(p.grossSalary));
      const actualBasePay = Math.max(0, Math.round(actualGross - allowance - overtimePay));
      return { actualBasePay, actualGross };
    }

    if (netSalary > 0) {
      const actualGross = Math.round(netSalary + totalDeductions);
      const actualBasePay = Math.max(0, Math.round(actualGross - allowance - overtimePay));
      return { actualBasePay, actualGross };
    }

    // Khi netSalary = 0 (thu nhập thực tế <= tổng khấu trừ), ước tính lương công từ số giờ làm thực tế
    const month = Number(p?.periodMonth || selectedPeriod.split('/')[0] || 1);
    const year = Number(p?.periodYear || selectedPeriod.split('/')[1] || new Date().getFullYear());
    const lastDay = new Date(year, month, 0).getDate();
    let standardWorkingDays = 0;
    for (let d = 1; d <= lastDay; d++) {
      const dow = new Date(year, month - 1, d, 12, 0, 0).getDay();
      if (dow !== 0 && dow !== 6) standardWorkingDays++;
    }
    const hourlyRate = baseSalary / ((standardWorkingDays || 22) * 8);
    const estimatedOtHours = hourlyRate > 0 ? overtimePay / (hourlyRate * 1.5) : 0;
    const regularHours = Math.max(0, workedHours - estimatedOtHours);
    const actualBasePay = Math.max(0, Math.round(regularHours * hourlyRate));
    const actualGross = Math.round(actualBasePay + allowance + overtimePay);
    return { actualBasePay, actualGross };
  };

  const calculateStats = () => {
    const source = filteredPayrolls;
    const totalGross = source.reduce((sum, p) => sum + getActualIncomeBreakdown(p).actualGross, 0);
    const totalNet = source.reduce((sum, p) => sum + Number(p.netSalary), 0);
    const totalDeductions = source.reduce((sum, p) => sum + Number(p.deductions) + Number(p.tax) + Number(p.advancePayment || 0), 0);
    const paidCount = source.filter(p => p.status === 'Paid').length;
    return [
      { label: 'Tổng lương Gross', value: formatCurrency(totalGross), trend: 'Thu nhập thực tế trước khấu trừ', up: true, icon: 'gross' as const },
      { label: 'Tổng lương Net', value: formatCurrency(totalNet), trend: 'Thực nhận', up: true, icon: 'net' as const },
      { label: 'Khấu trừ & Ứng lương', value: formatCurrency(totalDeductions), trend: 'BHXH, thuế, phạt & tạm ứng', up: false, icon: 'deduct' as const },
      { label: 'Số phiếu lương', value: `${source.length}`, trend: `${paidCount} đã thanh toán`, up: true, icon: 'count' as const },
    ];
  };

  const stats = calculateStats();

  const [detailsModalOpen, setDetailsModalOpen] = useState(false);
  const [selectedEmployeePayroll, setSelectedEmployeePayroll] = useState<any>(null);
  const [attendanceDetails, setAttendanceDetails] = useState<any[]>([]);
  const [advanceDetails, setAdvanceDetails] = useState<any[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(false);

  const openDetails = async (item: any) => {
    setSelectedEmployeePayroll(item);
    setDetailsModalOpen(true);
    setLoadingDetails(true);
    try {
      const [month, year] = selectedPeriod.split('/');
      const res = await api.get(`/attendance/employee-history?employeeId=${item.employeeId}&month=${Number(month)}&year=${Number(year)}`);
      const validAttendances = res.data.records.filter((r: any) => ['Present', 'Late', 'Half-day'].includes(r.status));
      setAttendanceDetails(validAttendances.sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime()));
      
      const advRes = await api.get(`/advance-requests?employeeId=${item.employeeId}&month=${Number(month)}&year=${Number(year)}`);
      setAdvanceDetails(advRes.data.filter((r: any) => r.status === 'Approved'));
    } catch {
      toast.error('Lỗi', 'Không thể tải chi tiết chấm công');
    } finally {
      setLoadingDetails(false);
    }
  };

  const handleUpdateAdvance = (item: any) => {
    setEditAdvanceModal({ item, amount: item.advancePayment?.toString() || '0' });
  };

  const submitUpdateAdvance = async () => {
    if (!editAdvanceModal) return;
    const { item, amount } = editAdvanceModal;
    const numVal = parseFloat(amount.replace(/,/g, ''));
    if (!isNaN(numVal)) {
      try {
        await api.put(`/payroll/${item.id}/advance`, { advancePayment: numVal });
        toast.success('Thành công', 'Đã cập nhật ứng lương');
        fetchPayroll();
        setEditAdvanceModal(null);
      } catch (err: any) {
        toast.error('Lỗi', err?.response?.data?.message || 'Không thể cập nhật ứng lương');
      }
    } else {
      toast.error('Lỗi', 'Số tiền không hợp lệ');
    }
  };

  const columns: ColumnDef<any>[] = [];

  if (canManage) {
    columns.push({
      accessor: 'selection',
      label: (
        <input 
          type="checkbox" 
          className="rounded border-border text-brand-600 focus:ring-brand-500 w-4 h-4 cursor-pointer"
          checked={payrolls.length > 0 && selectedIds.length === payrolls.length}
          onChange={(e) => handleSelectAll(e.target.checked)}
        />
      ),
      width: '40px',
      render: (item) => (
        <input 
          type="checkbox" 
          className="rounded border-border text-brand-600 focus:ring-brand-500 w-4 h-4 cursor-pointer"
          checked={selectedIds.includes(item.id)}
          onChange={(e) => handleSelect(item.id, e.target.checked)}
        />
      )
    });
  }

  columns.push(
    { accessor: 'employee', label: 'Nhân viên', render: (item) => <span className="font-medium">{item.employee?.fullName || user?.fullName}</span> },
    { accessor: 'baseSalary', label: 'Lương cơ bản', render: (item) => <span className="font-mono">{formatCurrency(item.baseSalary)}</span> },
    { accessor: 'hours', label: 'Số giờ làm', render: (item) => <span className="font-mono text-brand-600">{Number(item.workedHours || 0).toFixed(1)} h</span> },
    { accessor: 'allowance', label: 'Phụ cấp', render: (item) => <span className="font-mono">{formatCurrency(item.allowance)}</span> },
    { accessor: 'overtimePay', label: 'OT (VNĐ)', render: (item) => <span className="font-mono text-green-600">{formatCurrency(item.overtimePay)}</span> },
    { accessor: 'grossSalary', label: 'Tổng thu nhập', render: (item) => (
      <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
        {formatCurrency(getActualIncomeBreakdown(item).actualGross)}
      </span>
    )},
    { accessor: 'deductions', label: 'Khấu trừ', render: (item) => <span className="font-mono text-red-500">{formatCurrency(Number(item.deductions) + Number(item.tax))}</span> },
    { accessor: 'advancePayment', label: 'Ứng lương', render: (item) => (
      <div className="flex items-center gap-2 group">
        <span className="font-mono text-orange-500">{formatCurrency(item.advancePayment)}</span>
        {canManage ? (
          <button 
            onClick={() => handleUpdateAdvance(item)}
            className="opacity-0 group-hover:opacity-100 text-xs text-brand-500 hover:underline"
          >
            Sửa
          </button>
        ) : null}
      </div>
    )},
    { accessor: 'netSalary', label: 'Thực nhận', render: (item) => <span className="font-mono font-bold text-brand-600">{formatCurrency(item.netSalary)}</span> },
    { accessor: 'status', label: 'Trạng thái', render: (item) => {
      let badgeClass = 'bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-1 ring-amber-500/20';
      let label = 'Chờ duyệt';
      if (item.status === 'Approved') {
         badgeClass = 'bg-blue-500/12 text-blue-600 dark:text-blue-400 ring-1 ring-blue-500/20';
         label = 'Đã duyệt';
      } else if (item.status === 'Paid') {
         badgeClass = 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/20';
         label = 'Đã thanh toán';
      }
      return (
        <div className="flex flex-col items-start gap-0.5">
          <span
            className={`px-2.5 py-1 text-[11px] font-semibold rounded-full whitespace-nowrap inline-block ${badgeClass}`}
            title={
              item.status === 'Paid' && item.paymentDate
                ? `Thanh toán lúc: ${new Date(item.paymentDate).toLocaleString('vi-VN')}${item.transactionRef ? ` • Mã GD: ${item.transactionRef}` : ''}`
                : undefined
            }
          >
            {label}
          </span>
          {item.status === 'Paid' && item.transactionRef && (
            <span className="text-[10px] font-mono text-text-muted truncate max-w-[120px]" title={item.transactionRef}>
              {item.transactionRef}
            </span>
          )}
        </div>
      );
    }},
    {
      accessor: 'actions',
      label: '',
      render: (item) => (
        <div className="flex gap-2 items-center flex-nowrap">
          {item.status === 'Approved' && canManage && Number(item.netSalary || 0) > 0 && (
            <Button variant="primary" size="sm" className="whitespace-nowrap flex-shrink-0" onClick={() => setSimulateRequest(item)}>
              Giải ngân
            </Button>
          )}
          {item.status === 'Paid' && canManage && sepaySandboxMode && (
            <Button
              variant="outline"
              size="sm"
              className="whitespace-nowrap flex-shrink-0 text-amber-600 border-amber-300 hover:bg-amber-50"
              onClick={() => handleResetSinglePaid(item.id)}
              title="Khôi phục về Đã duyệt để test chuyển khoản lại"
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1" /> Test lại
            </Button>
          )}
          <Button variant="ghost" size="sm" className="whitespace-nowrap flex-shrink-0" onClick={() => openDetails(item)}>
            <FileCheck className="w-4 h-4 mr-1" /> Chi tiết
          </Button>
        </div>
      )
    }
  );

  const handleCalculatePayroll = async () => {
    try {
      setCalculating(true);
      const [month, year] = selectedPeriod.split('/');
      const payload: any = { month: Number(month), year: Number(year) };
      
      // If some rows are selected, only recalculate for those employees
      if (selectedIds.length > 0) {
        const selectedEmployees = payrolls.filter(p => selectedIds.includes(p.id)).map(p => p.employeeId);
        payload.employeeIds = selectedEmployees;
      }

      const res = await api.post('/payroll/calculate', payload);
      toast.success('Thành công', res.data.message);
      fetchPayroll();
    } catch (err: any) {
      toast.error('Thất bại', err?.response?.data?.message || 'Lỗi khi tính toán bảng lương');
    } finally {
      setCalculating(false);
    }
  };

  const handleSimulatePayment = async () => {
    if (!simulateRequest) return;
    try {
      setIsSimulating(true);
      const res = await api.post('/sepay/webhook', {
        isSimulation: true,
        transferType: 'out',
        transferAmount: simulateRequest.netSalary,
        content: `L${simulateRequest.id}`
      });
      if (res.data?.success === false) {
        toast.warning('Không thể giải ngân', res.data.message || 'Giao dịch không hợp lệ');
        return;
      }
      toast.success('Thành công', res.data?.message || 'Đã mô phỏng thanh toán qua SePay');
      setSimulateRequest(null);
      fetchPayroll();
    } catch {
      toast.error('Thất bại', 'Lỗi khi mô phỏng thanh toán');
    } finally {
      setIsSimulating(false);
    }
  };

  const handleApprovePayroll = async () => {
    try {
      const [month, year] = selectedPeriod.split('/');
      const payload: any = { month: Number(month), year: Number(year) };
      
      // If some rows are selected, only approve those
      if (selectedIds.length > 0) {
        payload.payrollIds = selectedIds;
      }

      const res = await api.post('/payroll/approve-all', payload);
      toast.success('Thành công', res.data.message);
      fetchPayroll();
    } catch (err: any) {
      toast.error('Thất bại', err?.response?.data?.message || 'Lỗi khi duyệt bảng lương');
    }
  };

  const handleResetSinglePaid = async (payrollId: number) => {
    try {
      await api.post('/sepay/sandbox/reset', { payrollIds: [payrollId] });
      toast.success('Đã khôi phục Sandbox', 'Phiếu lương đã chuyển về trạng thái Đã duyệt để test lại.');
      fetchPayroll();
    } catch (err: any) {
      toast.error('Lỗi', err?.response?.data?.message || 'Không thể reset trạng thái phiếu lương');
    }
  };

  const handleBulkSimulatePayment = async () => {
    let toSimulate = payrolls.filter(p => p.status === 'Approved');
    if (selectedIds.length > 0) {
      toSimulate = toSimulate.filter(p => selectedIds.includes(p.id));
    }
    
    if (toSimulate.length === 0) {
      toast.error('Lỗi', 'Không có phiếu lương nào hợp lệ để thanh toán.');
      return;
    }

    try {
      setIsSimulating(true);
      const totalAmount = toSimulate.reduce((sum, p) => sum + Math.round(Number(p.netSalary || 0)), 0);
      const batchContent = `Chi luong lo ${toSimulate.map(p => `L${p.id}`).join(' ')}`;
      const res = await api.post('/sepay/webhook', {
        isSimulation: true,
        gateway: 'MBBank',
        transferType: 'out',
        transferAmount: totalAmount,
        content: batchContent,
        referenceCode: `BATCH${Date.now().toString().slice(-6)}`
      });
      if (res.data?.success === false) {
        toast.warning('Không thể giải ngân', res.data.message || 'Không có phiếu đủ điều kiện');
        return;
      }
      const count = res.data?.processedItems?.length ?? toSimulate.length;
      toast.success('Thành công', `Đã mô phỏng giải ngân thành công cho ${count} phiếu lương`);
      fetchPayroll();
    } catch {
      toast.error('Thất bại', 'Lỗi khi mô phỏng thanh toán hàng loạt');
    } finally {
      setIsSimulating(false);
    }
  };

  const toLocalDateTimeInput = (val?: string | null) => {
    if (!val) return '';
    const d = new Date(val);
    if (isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const canActOnExplanation = useCallback((item: any) => {
    if (typeof item?.canCurrentUserAct === 'boolean') return item.canCurrentUserAct;
    if (!user || String(item?.employeeId) === String(user.id)) return false;
    const empDept = (item?.employee?.department || '').trim();
    const myDept = (user?.department || '').trim();
    if (item?.status === 'Pending') return isTeamLead && Boolean(myDept) && empDept === myDept;
    if (item?.status === 'Pending_Manager' || item?.status === 'Pending_HR') return isDeptManager && Boolean(myDept) && empDept === myDept;
    if (item?.status === 'Pending_Admin') return isAdmin;
    return false;
  }, [user, isTeamLead, isDeptManager, isAdmin]);

  const getExplanationButtonLabel = (item: any) => {
    const status = typeof item === 'string' ? item : item?.status;
    if (typeof item === 'object' && item?.isFallbackAction && isAdmin) return 'BGĐ duyệt thay';
    if (status === 'Pending') return isDeptManager && !isTeamLead ? 'Duyệt hoàn tất (TP)' : 'Duyệt Cấp 1 (TN)';
    if (status === 'Pending_Manager' || status === 'Pending_HR') return 'Duyệt hoàn tất (TP)';
    if (status === 'Pending_Admin') return 'Phê duyệt (BGĐ)';
    return 'Duyệt';
  };

  const explanationStatusBadge = (status: string) => {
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
        return <Badge variant="danger">Đã từ chối</Badge>;
      default:
        return <Badge variant="default">{status}</Badge>;
    }
  };

  const handleApproveExplanation = async () => {
    try {
      const res = await leaveServices.approveExplanation(explanationApproveModal.id, {
        checkInTime: checkInTime || undefined,
        checkOutTime: checkOutTime || undefined
      });
      toast.success(res?.message || 'Đã duyệt đơn giải trình');
      setExplanationApproveModal(null);
      fetchPendingExplanations();
      fetchPayroll();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Lỗi khi duyệt giải trình');
    }
  };

  const handleRejectExplanation = async (id: number) => {
    const reason = window.prompt('Nhập lý do từ chối giải trình (tùy chọn):');
    if (reason === null) return;
    try {
      await leaveServices.rejectExplanation(id, reason);
      toast.error('Đã từ chối đơn giải trình');
      fetchPendingExplanations();
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Lỗi khi từ chối giải trình');
    }
  };

  const typeLabel = (type: string) => {
    const dict: Record<string, string> = {
      Annual: 'Nghỉ phép', Sick: 'Nghỉ phép', Personal: 'Nghỉ phép', Unpaid: 'Nghỉ phép',
      Late: 'Đi trễ', Missing_Punch: 'Quên chấm công', Leave_Early: 'Về sớm'
    };
    return dict[type] || type;
  };

  const pendingExplanationColumns: ColumnDef<any>[] = [
    {
      accessor: 'employee',
      label: 'Nhân viên',
      render: (item) => (
        <div>
          <span className="font-medium block">{item.employee?.fullName}</span>
          <span className="text-xs text-text-muted">{item.employee?.department || 'Chưa phân phòng'} ({item.employee?.code})</span>
        </div>
      )
    },
    { accessor: 'type', label: 'Loại', render: (item) => <span className="font-medium">{typeLabel(item.type)}</span> },
    { accessor: 'date', label: 'Ngày', render: (item) => <span>{formatDate(item.date)}</span> },
    {
      accessor: 'reason',
      label: 'Lý do & Đề xuất giờ',
      render: (item) => (
        <div>
          <span>{item.reason}</span>
          {(item.proposedCheckIn || item.proposedCheckOut) && (
            <p className="text-xs text-brand-600 dark:text-brand-400 mt-0.5 font-mono">
              Đề xuất: {item.proposedCheckIn ? formatTime(item.proposedCheckIn) : '--:--'} - {item.proposedCheckOut ? formatTime(item.proposedCheckOut) : '--:--'}
            </p>
          )}
        </div>
      )
    },
    { accessor: 'status', label: 'Cấp hiện tại', render: (item) => explanationStatusBadge(item.status) },
    {
      accessor: 'actions', label: 'Thao tác / Theo dõi',
      render: (item) => canActOnExplanation(item) ? (
        <div className="flex gap-2">
          <Button variant="outline" size="sm" className="text-green-600 border-green-300 hover:bg-green-50 dark:hover:bg-green-950/30" onClick={() => {
            setExplanationApproveModal(item);
            setCheckInTime(toLocalDateTimeInput(item.proposedCheckIn));
            setCheckOutTime(toLocalDateTimeInput(item.proposedCheckOut));
          }}>
            <Check className="w-4 h-4 mr-1" /> {getExplanationButtonLabel(item)}
          </Button>
          <Button variant="outline" size="sm" className="text-red-600 border-red-300 hover:bg-red-50 dark:hover:bg-red-950/30" onClick={() => handleRejectExplanation(item.id)}>
            <X className="w-4 h-4 mr-1" /> Từ chối
          </Button>
        </div>
      ) : (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-surface-alt text-text-sec border border-border">
          {item.isViewOnlyForBGD || isAdmin || isHR ? (
            <Eye className="w-3.5 h-3.5 text-brand-500 flex-shrink-0" />
          ) : (
            <Lock className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
          )}
          {item.waitingForLabel || 'Chỉ xem theo dõi'}
        </span>
      )
    }
  ];

  const handleExportExcel = async () => {
    try {
      const [month, year] = selectedPeriod.split('/');
      const res = await api.get(`/payroll/export-excel?month=${month}&year=${year}`, {
        responseType: 'blob'
      });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `BangLuong_T${month}_${year}.xlsx`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      toast.success('Thành công', 'Đã tải xuống file Excel');
    } catch (error) {
      toast.error('Lỗi', 'Không thể xuất Excel');
    }
  };

  const submitExplanation = async () => {
    if (!explanationReason.trim()) return toast.error('Lỗi', 'Vui lòng nhập lý do');
    try {
      await api.post('/leaves/explanations', {
        date: explanationModal?.date,
        type: explanationType,
        reason: explanationReason
      });
      toast.success('Thành công', 'Đã gửi đơn kiến nghị');
      setExplanationModal(null);
      setExplanationReason('');
    } catch (err: any) {
      toast.error('Lỗi', err.response?.data?.message || 'Không thể gửi giải trình');
    }
  };

  const actionableExplanationsCount = pendingExplanations.filter(canActOnExplanation).length;

  return (
    <div className="space-y-5">
      {/* Page Header + Segmented Pill Tabs */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-md shadow-brand-500/20 shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-text-primary tracking-tight">Bảng lương</h1>
            <p className="text-xs text-text-muted mt-0.5">
              {isAdminOrHR
                ? 'Tính toán, phê duyệt, giải ngân và theo dõi bảng lương hàng tháng'
                : 'Tra cứu phiếu lương cá nhân, tạm ứng và bảng kê công hàng tháng'}
            </p>
          </div>
        </div>

        <div className="inline-flex p-1 bg-surface-alt border border-border/80 rounded-2xl gap-1 flex-wrap">
          <button
            type="button"
            onClick={() => setActiveTab('payroll')}
            className={`px-4 py-2 text-xs font-semibold rounded-xl transition-all inline-flex items-center gap-2 ${
              activeTab === 'payroll'
                ? 'bg-surface shadow-xs text-brand-600 dark:text-brand-400 ring-1 ring-border'
                : 'text-text-sec hover:text-text-primary'
            }`}
          >
            <Wallet className="w-3.5 h-3.5" />
            Bảng lương
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('advance')}
            className={`px-4 py-2 text-xs font-semibold rounded-xl transition-all inline-flex items-center gap-2 ${
              activeTab === 'advance'
                ? 'bg-surface shadow-xs text-brand-600 dark:text-brand-400 ring-1 ring-border'
                : 'text-text-sec hover:text-text-primary'
            }`}
          >
            <DollarSign className="w-3.5 h-3.5" />
            Ứng lương
          </button>
          {canApproveExplanations && (
            <button
              type="button"
              onClick={() => setActiveTab('explanations')}
              className={`px-4 py-2 text-xs font-semibold rounded-xl transition-all inline-flex items-center gap-2 ${
                activeTab === 'explanations'
                  ? 'bg-surface shadow-xs text-brand-600 dark:text-brand-400 ring-1 ring-border'
                  : 'text-text-sec hover:text-text-primary'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              Duyệt giải trình
              {actionableExplanationsCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-brand-600 text-white leading-none">
                  {actionableExplanationsCount}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {activeTab === 'advance' ? (
        <AdvanceRequest />
      ) : activeTab === 'explanations' ? (
        <Card className="animate-fade-in rounded-2xl overflow-hidden border-border shadow-sm">
          <CardHeader className="bg-surface-alt/35 border-b border-border/80">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <CardTitle className="text-base">
                  Giải trình & điều chỉnh chấm công
                </CardTitle>
                <p className="text-xs text-text-muted mt-1">
                  Thứ tự bắt buộc: Trưởng nhóm duyệt (Cấp 1) → Trưởng phòng duyệt hoàn tất (Cấp 2). Ban Giám Đốc chỉ xem theo dõi (chỉ duyệt thay khi phòng ban khuyết Trưởng phòng).
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-brand-500/12 text-brand-600 dark:text-brand-400">
                {actionableExplanationsCount} đơn cần xử lý
              </span>
            </div>
          </CardHeader>
          <div className="p-0">
            <Table columns={pendingExplanationColumns} data={pendingExplanations} emptyState="Không có đơn giải trình chờ duyệt." pagination pageSize={10} />
          </div>
        </Card>
      ) : (
        <>
          {/* Unified Action Toolbar */}
          <div className="bg-surface rounded-2xl border border-border shadow-xs p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
              <select
                className="h-9 rounded-xl border border-border bg-surface-alt/60 focus:bg-surface text-xs font-semibold text-text-primary px-3 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
              >
                {monthOptions.map(period => (
                  <option key={period} value={period}>Kỳ tháng {period}</option>
                ))}
              </select>

              {isAdminOrHR && (
                <div className="relative flex-1 min-w-[180px] max-w-xs">
                  <Search className="w-3.5 h-3.5 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchPayroll}
                    onChange={(e) => setSearchPayroll(e.target.value)}
                    placeholder="Tìm nhân viên, phòng ban..."
                    className="w-full h-9 pl-8 pr-7 rounded-xl border border-border bg-surface-alt/60 focus:bg-surface text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-all"
                  />
                  {searchPayroll && (
                    <button
                      type="button"
                      onClick={() => setSearchPayroll('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {selectedIds.length > 0 && (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-brand-500/12 text-brand-600 dark:text-brand-400">
                  Đã chọn {selectedIds.length} phiếu
                </span>
              )}
            </div>

            {isAdminOrHR && (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" className="h-9 rounded-xl text-xs font-semibold" onClick={handleCalculatePayroll} disabled={calculating}>
                  <Calculator className="w-3.5 h-3.5 mr-1.5" />
                  {calculating ? 'Đang tính...' : 'Tính lương'}
                </Button>
                <Button variant="primary" size="sm" className="h-9 rounded-xl text-xs font-semibold" onClick={handleApprovePayroll}>
                  <FileCheck className="w-3.5 h-3.5 mr-1.5" />
                  Duyệt & Gửi
                </Button>
                <Button variant="outline" size="sm" onClick={handleExportExcel} className="h-9 rounded-xl text-xs font-semibold border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10">
                  <Download className="w-3.5 h-3.5 mr-1.5" />
                  Xuất Excel
                </Button>
                {sepaySandboxMode && (
                  <Button
                    size="sm"
                    onClick={() => setIsWebhookSimulatorOpen(true)}
                    className="h-9 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white"
                  >
                    <Landmark className="w-3.5 h-3.5 mr-1.5" />
                    Sandbox SePay
                  </Button>
                )}
                {sepaySandboxMode && payrolls.some(p => p.status === 'Approved') && (
                  <Button size="sm" onClick={handleBulkSimulatePayment} disabled={isSimulating} className="h-9 rounded-xl text-xs font-semibold bg-orange-500 hover:bg-orange-600 text-white">
                    <DollarSign className="w-3.5 h-3.5 mr-1" />
                    Giải ngân tất cả
                  </Button>
                )}
              </div>
            )}
          </div>

      {isAdminOrHR ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {stats.map((s, i) => {
              const iconStyle =
                s.icon === 'net'
                  ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                  : s.icon === 'deduct'
                  ? 'bg-red-500/12 text-red-500'
                  : s.icon === 'count'
                  ? 'bg-violet-500/12 text-violet-600 dark:text-violet-400'
                  : 'bg-brand-500/12 text-brand-600 dark:text-brand-400';
              return (
                <div key={i} className="bg-surface rounded-2xl border border-border shadow-xs p-5 flex flex-col justify-between">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <p className="text-xs font-semibold text-text-muted">{s.label}</p>
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconStyle}`}>
                      {s.icon === 'count' ? (
                        <Users className="w-4 h-4" />
                      ) : s.icon === 'net' ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : (
                        <DollarSign className="w-4 h-4" />
                      )}
                    </div>
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-text-primary tabular-nums tracking-tight">{s.value}</h3>
                    <span className={`inline-flex items-center text-[11px] font-medium mt-1 ${s.up ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>
                      {s.up ? <ArrowUpRight className="w-3 h-3 mr-0.5" /> : <ArrowDownRight className="w-3 h-3 mr-0.5" />}
                      {s.trend}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <Card className="rounded-2xl overflow-hidden border-border shadow-sm">
            <CardHeader className="bg-surface-alt/35 border-b border-border/80 flex flex-row items-center justify-between">
              <CardTitle className="text-sm font-bold">Bảng lương chi tiết · Kỳ {selectedPeriod}</CardTitle>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-brand-500/12 text-brand-600 dark:text-brand-400">
                {filteredPayrolls.length} nhân sự
              </span>
            </CardHeader>
            <div className="p-0">
              {loading ? (
                <div className="p-10 text-center text-sm text-text-muted animate-pulse">Đang tải bảng lương...</div>
              ) : filteredPayrolls.length === 0 ? (
                <div className="p-10 text-center text-sm text-text-muted">
                  {payrolls.length === 0
                    ? 'Chưa có dữ liệu lương kỳ này. Bấm "Tính lương" để khởi tạo.'
                    : 'Không tìm thấy nhân sự phù hợp với từ khóa.'}
                </div>
              ) : (
                <Table columns={columns} data={filteredPayrolls} pagination pageSize={10} />
              )}
            </div>
            <CardFooter className="bg-surface-alt/40 border-t border-border flex justify-between items-center text-xs">
              <span className="text-text-muted">Hiển thị {filteredPayrolls.length} / {payrolls.length} nhân viên</span>
            </CardFooter>
          </Card>
        </>
      ) : (
        /* Employee View */
        <div className="space-y-6 animate-fade-in">
          {loading ? (
            <div className="p-12 text-center text-sm text-text-muted animate-pulse bg-surface rounded-2xl border border-border">Đang tải phiếu lương...</div>
          ) : payrolls.length === 0 ? (
            <div className="p-12 text-center text-text-muted bg-surface rounded-2xl border border-border flex flex-col items-center">
              <div className="w-12 h-12 rounded-2xl bg-surface-alt flex items-center justify-center mb-3">
                <Wallet className="w-6 h-6 text-text-muted/60" />
              </div>
              <p className="text-sm font-semibold text-text-primary">Chưa có phiếu lương cho kỳ {selectedPeriod}</p>
              <p className="text-xs text-text-muted mt-1">Vui lòng chọn kỳ lương khác hoặc chờ phòng HR chốt công.</p>
            </div>
          ) : (
            <Card className="overflow-hidden rounded-2xl border-border shadow-sm">
              <div className="p-6 border-b border-border bg-gradient-to-r from-brand-500/10 via-indigo-500/5 to-transparent flex flex-wrap justify-between items-center gap-4">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400">Phiếu lương điện tử</p>
                  <h2 className="text-xl font-bold text-text-primary mt-0.5">Kỳ tháng {selectedPeriod}</h2>
                  <p className="text-xs text-text-sec mt-1">Nhân viên: <span className="font-semibold text-text-primary">{user?.fullName}</span></p>
                </div>
                <div className={`px-3.5 py-1.5 rounded-full text-xs font-bold ${
                  payrolls[0].status === 'Paid'
                    ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/20'
                    : payrolls[0].status === 'Approved'
                      ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400 ring-1 ring-blue-500/20'
                      : 'bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-1 ring-amber-500/20'
                }`}>
                  {payrolls[0].status === 'Paid'
                    ? 'Đã thanh toán'
                    : payrolls[0].status === 'Approved'
                      ? 'Đã duyệt'
                      : 'Chờ duyệt'}
                </div>
              </div>
              
              <div className="p-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-7">
                  <div className="p-4 bg-surface-alt/70 rounded-2xl border border-border">
                    <p className="text-xs text-text-muted mb-1">Lương cơ bản</p>
                    <p className="font-mono text-lg font-bold text-text-primary">{formatCurrency(payrolls[0].baseSalary)}</p>
                  </div>
                  <div className="p-4 bg-brand-500/10 rounded-2xl border border-brand-500/20">
                    <p className="text-xs text-brand-600 dark:text-brand-400 mb-1">Tổng giờ làm</p>
                    <p className="font-mono text-lg font-bold text-brand-600 dark:text-brand-300">{Number(payrolls[0].workedHours || 0).toFixed(2)} h</p>
                  </div>
                  <div className="p-4 bg-surface-alt/70 rounded-2xl border border-border">
                    <p className="text-xs text-text-muted mb-1">Phụ cấp</p>
                    <p className="font-mono text-lg font-bold text-text-primary">{formatCurrency(payrolls[0].allowance)}</p>
                  </div>
                  <div className="p-4 bg-emerald-500/10 rounded-2xl border border-emerald-500/20">
                    <p className="text-xs text-emerald-600 dark:text-emerald-400 mb-1">Thực nhận (Net)</p>
                    <p className="font-mono text-xl font-bold text-emerald-600 dark:text-emerald-300">{formatCurrency(payrolls[0].netSalary)}</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
                   {(() => {
                     const { actualBasePay, actualGross } = getActualIncomeBreakdown(payrolls[0]);
                     return (
                       <div className="p-5 rounded-xl border border-border bg-surface shadow-sm">
                         <h3 className="font-bold mb-4 text-text-primary border-b border-border pb-2">Chi tiết thu nhập</h3>
                         <div className="space-y-3">
                           <div className="flex justify-between items-center text-xs text-text-muted">
                             <span>Lương cơ bản (định mức đủ công tháng)</span>
                             <span className="font-mono">{formatCurrency(payrolls[0].baseSalary)}</span>
                           </div>
                           <div className="flex justify-between items-center text-sm">
                             <span className="text-text-sec">Lương theo công thực tế ({Number(payrolls[0].workedHours || 0).toFixed(2)} h)</span>
                             <span className="font-mono font-medium">{formatCurrency(actualBasePay)}</span>
                           </div>
                           <div className="flex justify-between items-center text-sm">
                             <span className="text-text-sec">Phụ cấp</span>
                             <span className="font-mono font-medium">{formatCurrency(payrolls[0].allowance)}</span>
                           </div>
                           <div className="flex justify-between items-center text-sm">
                             <span className="text-text-sec">Thưởng làm thêm (OT)</span>
                             <span className="font-mono font-medium text-green-600">{formatCurrency(payrolls[0].overtimePay)}</span>
                           </div>
                           <div className="pt-3 border-t border-dashed border-border flex justify-between items-center mt-4">
                             <span className="font-semibold">Tổng thu nhập thực tế (Gross)</span>
                             <span className="font-mono font-bold text-brand-600">
                               {formatCurrency(actualGross)}
                             </span>
                           </div>
                         </div>
                       </div>
                     );
                   })()}

                   <div className="p-5 rounded-xl border border-border bg-surface shadow-sm">
                     <h3 className="font-bold mb-4 text-text-primary border-b border-border pb-2">Khấu trừ & Thuế</h3>
                     <div className="space-y-3 h-full flex flex-col">
                       <div className="flex justify-between items-center text-sm">
                         <span className="text-text-sec">BHXH (10.5%) & Khấu trừ (Đi trễ...)</span>
                         <span className="font-mono font-medium text-red-500">-{formatCurrency(payrolls[0].deductions)}</span>
                       </div>
                       <div className="flex justify-between items-center text-sm">
                         <span className="text-text-sec">Thuế TNCN</span>
                         <span className="font-mono font-medium text-red-500">-{formatCurrency(payrolls[0].tax)}</span>
                       </div>
                       <div className="flex justify-between items-center text-sm mt-1">
                         <span className="text-text-sec">Ứng lương</span>
                         <span className="font-mono font-medium text-orange-500">-{formatCurrency(payrolls[0].advancePayment || 0)}</span>
                       </div>
                       <div className="pt-3 border-t border-dashed border-border flex justify-between items-center mt-auto">
                         <span className="font-semibold">Tổng khấu trừ & Ứng</span>
                         <span className="font-mono font-bold text-red-600">
                           -{formatCurrency(Number(payrolls[0].deductions) + Number(payrolls[0].tax) + Number(payrolls[0].advancePayment || 0))}
                         </span>
                       </div>
                     </div>
                   </div>
                </div>
                
                {advanceDetails.length > 0 && (
                  <div className="mb-8">
                    <h3 className="font-bold mb-4 flex items-center gap-2">
                      <DollarSign className="w-5 h-5 text-orange-500" />
                      Lịch sử ứng lương trong tháng
                    </h3>
                    <div className="overflow-x-auto border border-border rounded-lg shadow-sm">
                      <table className="w-full text-sm text-left">
                        <thead className="bg-surface-alt text-text-muted border-b border-border">
                          <tr>
                            <th className="px-4 py-3 font-medium">Ngày yêu cầu</th>
                            <th className="px-4 py-3 font-medium">Lý do</th>
                            <th className="px-4 py-3 font-medium text-right">Số tiền</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/50">
                          {advanceDetails.map((adv, idx) => (
                            <tr key={idx} className="hover:bg-surface-alt/50 transition-colors">
                              <td className="px-4 py-3 font-medium">{formatDate(adv.createdAt)}</td>
                              <td className="px-4 py-3">{adv.reason || '-'}</td>
                              <td className="px-4 py-3 text-right font-mono text-orange-500 font-bold">
                                {formatCurrency(adv.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div>
                  <h3 className="font-bold mb-4 flex items-center gap-2">
                    <Printer className="w-5 h-5 text-brand-600" />
                    Bảng kê điểm danh tháng {selectedPeriod}
                  </h3>
                  {loadingDetails ? (
                    <div className="text-center p-8 text-text-muted animate-pulse">Đang tải chi tiết...</div>
                  ) : attendanceDetails.length === 0 ? (
                    <div className="text-center p-8 text-text-muted border rounded-lg border-dashed">Không có dữ liệu điểm danh</div>
                  ) : (
                    <div className="overflow-x-auto border border-border rounded-lg shadow-sm">
                      <table className="w-full text-sm text-left">
                        <thead className="bg-surface-alt text-text-muted border-b border-border">
                          <tr>
                            <th className="px-4 py-3 font-medium">Ngày</th>
                            <th className="px-4 py-3 font-medium">Giờ vào</th>
                            <th className="px-4 py-3 font-medium">Giờ ra</th>
                            <th className="px-4 py-3 font-medium text-right">Số giờ</th>
                            <th className="px-4 py-3 font-medium text-right">Thao tác</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/50">
                          {attendanceDetails.map((att, idx) => {
                            let hours = 0;
                            let inTime = formatTime(att.checkInTime);
                            let outTime = formatTime(att.checkOutTime);
                            
                            if (att.checkInTime && att.checkOutTime) {
                              const checkIn = new Date(att.checkInTime);
                              const checkOut = new Date(att.checkOutTime);
                              hours = (checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60);
                              if (hours > 5) hours -= 1; // Nghỉ trưa
                            }

                            return (
                              <tr key={idx} className="hover:bg-surface-alt/50 transition-colors">
                                <td className="px-4 py-3 font-medium">{formatDate(att.date)}</td>
                                <td className="px-4 py-3 font-mono text-xs">{inTime}</td>
                                <td className="px-4 py-3 font-mono text-xs">{outTime}</td>
                                <td className="px-4 py-3 text-right font-mono text-brand-600 font-bold">
                                  {hours > 0 ? hours.toFixed(2) + ' h' : '-'}
                                </td>
                                <td className="px-4 py-3 text-right">
                                  {(!att.checkInTime || !att.checkOutTime) && (
                                    <Button size="sm" variant="outline" onClick={() => setExplanationModal({ date: att.date })} className="text-xs py-1 h-auto text-brand-600 border-brand-200 hover:bg-brand-50">
                                      Kiến nghị
                                    </Button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          )}
        </div>
      )}

      {explanationModal && createPortal(
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[100] animate-fade-in">
          <div className="bg-surface p-6 rounded-xl w-[400px] shadow-lg">
            <h2 className="text-xl font-bold mb-4">Kiến nghị giải trình</h2>
            <p className="mb-4 text-sm text-text-sec">Ngày: <span className="font-medium text-text-primary">{formatDate(explanationModal.date)}</span></p>
            <div className="space-y-4 mb-6">
              <div>
                <label className="block text-sm font-medium mb-1">Loại giải trình</label>
                <select className="w-full p-2 border border-border rounded-lg bg-surface-alt focus:ring-2 focus:ring-brand-500/30" value={explanationType} onChange={e => setExplanationType(e.target.value)}>
                  <option value="Missing_Punch">Quên chấm công (Missing Punch)</option>
                  <option value="Late">Đi trễ</option>
                  <option value="Leave_Early">Về sớm</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Lý do</label>
                <textarea className="w-full p-2 border border-border rounded-lg bg-surface-alt h-24 focus:ring-2 focus:ring-brand-500/30" value={explanationReason} onChange={e => setExplanationReason(e.target.value)} placeholder="Nhập lý do chi tiết..." />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setExplanationModal(null)}>Hủy</Button>
              <Button variant="primary" onClick={submitExplanation}>Gửi duyệt</Button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Chi tiết phiếu lương Modal */}
      {detailsModalOpen && selectedEmployeePayroll && createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-fade-in">
          <div className="bg-surface border border-border rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 border-b border-border flex justify-between items-center bg-surface-alt/60">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-600 dark:text-brand-400">Chi tiết phiếu lương · Kỳ {selectedPeriod}</p>
                <h2 className="text-base font-bold text-text-primary mt-0.5">{selectedEmployeePayroll.employee?.fullName || user?.fullName}</h2>
              </div>
              <button onClick={() => setDetailsModalOpen(false)} className="p-1.5 rounded-xl text-text-muted hover:text-text-primary hover:bg-surface transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-5 overflow-y-auto flex-1 space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                <div className="p-3.5 bg-surface-alt/70 rounded-xl border border-border">
                  <p className="text-[11px] text-text-muted">Lương cơ bản</p>
                  <p className="font-mono font-bold text-sm text-text-primary mt-0.5">{formatCurrency(selectedEmployeePayroll.baseSalary)}</p>
                </div>
                <div className="p-3.5 bg-brand-500/10 rounded-xl border border-brand-500/20">
                  <p className="text-[11px] text-brand-600 dark:text-brand-400">Tổng giờ làm</p>
                  <p className="font-mono font-bold text-sm text-brand-600 dark:text-brand-300 mt-0.5">{Number(selectedEmployeePayroll.workedHours || 0).toFixed(2)} h</p>
                </div>
                <div className="p-3.5 bg-surface-alt/70 rounded-xl border border-border">
                  <p className="text-[11px] text-text-muted">Phụ cấp</p>
                  <p className="font-mono font-bold text-sm text-text-primary mt-0.5">{formatCurrency(selectedEmployeePayroll.allowance)}</p>
                </div>
                <div className="p-3.5 bg-emerald-500/10 rounded-xl border border-emerald-500/20">
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400">Thực nhận</p>
                  <p className="font-mono font-bold text-sm text-emerald-600 dark:text-emerald-300 mt-0.5">{formatCurrency(selectedEmployeePayroll.netSalary)}</p>
                </div>
              </div>
              
              {advanceDetails.length > 0 && (
                <div>
                  <h3 className="font-bold mb-3 flex items-center gap-2">
                    <DollarSign className="w-4 h-4 text-orange-500" />
                    Lịch sử ứng lương tháng {selectedPeriod}
                  </h3>
                  <div className="overflow-x-auto border border-border rounded-lg">
                    <table className="w-full text-sm text-left">
                      <thead className="bg-surface-alt text-text-muted">
                        <tr>
                          <th className="px-4 py-3 border-b border-border">Ngày yêu cầu</th>
                          <th className="px-4 py-3 border-b border-border">Lý do</th>
                          <th className="px-4 py-3 border-b border-border text-right">Số tiền</th>
                        </tr>
                      </thead>
                      <tbody>
                        {advanceDetails.map((adv, idx) => (
                          <tr key={idx} className="border-b border-border/50 hover:bg-surface-alt/50">
                            <td className="px-4 py-2">{formatDate(adv.createdAt)}</td>
                            <td className="px-4 py-2">{adv.reason || '-'}</td>
                            <td className="px-4 py-2 text-right font-mono text-orange-500 font-medium">
                              {formatCurrency(adv.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div>
                <h3 className="font-bold mb-3 flex items-center gap-2">
                  <Printer className="w-4 h-4 text-brand-600" />
                  Bảng kê điểm danh tháng {selectedPeriod}
                </h3>
                {loadingDetails ? (
                  <div className="text-center p-8 text-text-muted animate-pulse">Đang tải chi tiết...</div>
                ) : attendanceDetails.length === 0 ? (
                  <div className="text-center p-8 text-text-muted border rounded-lg border-dashed">Không có dữ liệu điểm danh</div>
                ) : (
                  <div className="overflow-x-auto border border-border rounded-lg">
                    <table className="w-full text-sm text-left">
                      <thead className="bg-surface-alt text-text-muted">
                        <tr>
                          <th className="px-4 py-3 border-b border-border">Ngày</th>
                          <th className="px-4 py-3 border-b border-border">Giờ vào</th>
                          <th className="px-4 py-3 border-b border-border">Giờ ra</th>
                          <th className="px-4 py-3 border-b border-border text-right">Số giờ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {attendanceDetails.map((att, idx) => {
                          let hours = 0;
                          let inTime = formatTime(att.checkInTime);
                          let outTime = formatTime(att.checkOutTime);
                          
                          if (att.checkInTime && att.checkOutTime) {
                            const checkIn = new Date(att.checkInTime);
                            const checkOut = new Date(att.checkOutTime);
                            hours = (checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60);
                            if (hours > 5) hours -= 1; // Nghỉ trưa
                          }

                          return (
                            <tr key={idx} className="border-b border-border/50 hover:bg-surface-alt/50">
                              <td className="px-4 py-2">{formatDate(att.date)}</td>
                              <td className="px-4 py-2 font-mono text-xs">{inTime}</td>
                              <td className="px-4 py-2 font-mono text-xs">{outTime}</td>
                              <td className="px-4 py-2 text-right font-mono text-brand-600 font-medium">
                                {hours > 0 ? hours.toFixed(2) + ' h' : '-'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-border bg-surface-alt/40 flex justify-end">
              <Button variant="outline" onClick={() => setDetailsModalOpen(false)}>Đóng</Button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Simulate Modal cho Lương */}
      {simulateRequest && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 animate-fade-in p-4 backdrop-blur-sm">
          <div className="bg-white w-full max-w-sm rounded-xl shadow-2xl overflow-hidden flex flex-col border border-gray-200">
            {/* SePay Header */}
            <div className="bg-[#0052CC] px-4 py-3.5 flex justify-between items-center text-white">
              <div className="font-bold text-base flex items-center gap-2">
                <DollarSign className="w-5 h-5" />
                <span>Cổng Thanh Toán SePay</span>
                {sepaySandboxMode && (
                  <span className="text-[11px] font-medium bg-white/20 px-2 py-0.5 rounded">Sandbox</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSimulateRequest(null)}
                className="p-1 rounded-lg hover:bg-white/20 text-white transition-colors"
                title="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-5 flex flex-col items-center">
              <div className="text-sm text-gray-500 mb-1">Số tiền thanh toán</div>
              <div className="text-3xl font-extrabold text-[#0052CC] mb-4">{formatCurrency(simulateRequest.netSalary)}</div>
              
              {(() => {
                const rawBankName = simulateRequest.employee?.salaryInfo?.bankName || simulateRequest.employee?.onboarding?.bankName;
                const rawBankAcc = simulateRequest.employee?.salaryInfo?.bankAccount || simulateRequest.employee?.onboarding?.bankAccountNumber;
                const isDemoBank = !rawBankName || !rawBankAcc;

                if (isDemoBank && !sepaySandboxMode) {
                  return (
                    <div className="w-full bg-red-50 px-4 py-3 border border-red-200 rounded-lg text-center mb-4 text-red-700 text-xs leading-relaxed">
                      <strong>Nhân viên chưa khai báo tài khoản ngân hàng.</strong>
                      <br />
                      Vui lòng cập nhật tên ngân hàng &amp; số tài khoản thật trước khi tạo mã VietQR giải ngân.
                    </div>
                  );
                }

                const bName = rawBankName || 'MBBank';
                const bAcc = rawBankAcc || '0000123456789';

                return (
                  <>
                    {isDemoBank && sepaySandboxMode && (
                      <div className="w-full bg-amber-50 px-3 py-2 border border-amber-200 rounded-lg text-center mb-3 text-amber-800 text-xs">
                        Nhân viên chưa khai báo STK — tự động dùng <strong>STK Demo Sandbox ({bName})</strong> để hiển thị mã VietQR mẫu.
                      </div>
                    )}
                    <div className="w-full bg-gray-50 p-3 rounded-lg border border-gray-200 shadow-sm mb-4">
                      <div className="flex justify-between items-center mb-2">
                        <span className="text-gray-500 text-xs uppercase tracking-wider">Người nhận:</span>
                        <span className="font-semibold text-gray-800 text-sm">{simulateRequest.employee?.fullName}</span>
                      </div>
                      <div className="flex justify-between items-center mb-2">
                        <span className="text-gray-500 text-xs uppercase tracking-wider">Tài khoản:</span>
                        <span className="font-semibold text-gray-800 text-sm">{bAcc} - {bName}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-gray-500 text-xs uppercase tracking-wider">Nội dung:</span>
                        <span className="font-bold text-[#0052CC] bg-blue-50 px-2 py-0.5 rounded border border-blue-100 text-sm">L{simulateRequest.id}</span>
                      </div>
                    </div>
                    
                    <div className="p-1 border-2 border-dashed border-blue-200 rounded-xl bg-white mb-5 hover:border-blue-400 transition-colors w-44 h-44 flex items-center justify-center">
                      <img 
                        src={`https://img.vietqr.io/image/${bName}-${bAcc}-compact2.png?amount=${Math.round(Number(simulateRequest.netSalary || 0))}&addInfo=L${simulateRequest.id}&accountName=${encodeURIComponent(simulateRequest.employee?.fullName || 'NHAN VIEN')}`} 
                        alt="VietQR" 
                        className="w-full h-full object-contain"
                      />
                    </div>
                  </>
                );
              })()}

              {sepaySandboxMode ? (
                <div className="w-full space-y-2 mt-1">
                  <div className="text-xs text-center text-gray-400 mb-2 font-semibold uppercase tracking-wider">Thao tác Mô phỏng</div>
                  <Button 
                    className="w-full bg-green-600 hover:bg-green-700 text-white shadow-sm" 
                    onClick={handleSimulatePayment} 
                    isLoading={isSimulating}
                  >
                    <FileCheck className="w-4 h-4 mr-2" /> Thanh toán Thành công
                  </Button>
                  <Button 
                    className="w-full bg-red-600 hover:bg-red-700 text-white shadow-sm" 
                    onClick={() => {
                      toast.error('Lỗi giao dịch', 'Mô phỏng ngân hàng từ chối thanh toán.');
                      setSimulateRequest(null);
                    }}
                  >
                    <span className="w-4 h-4 mr-2 text-xl font-bold flex items-center justify-center leading-none">&times;</span> Lỗi giao dịch
                  </Button>
                </div>
              ) : (
                <div className="w-full space-y-3 mt-1">
                  <div className="text-xs text-center text-blue-700 bg-blue-50 border border-blue-100 rounded-lg px-3 py-2">
                    Quét mã VietQR bằng app ngân hàng — hệ thống sẽ tự động xác nhận qua SePay Webhook ngay khi chuyển khoản thành công.
                  </div>
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => setSimulateRequest(null)}
                  >
                    Đóng
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      <SepayWebhookSimulatorModal
        isOpen={isWebhookSimulatorOpen}
        onClose={() => setIsWebhookSimulatorOpen(false)}
        payrolls={payrolls}
        selectedPeriod={selectedPeriod}
        onRefreshPayrolls={fetchPayroll}
      />

      {/* Edit Advance Modal */}
      {editAdvanceModal && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 backdrop-blur-sm animate-fade-in p-4">
          <div className="bg-surface w-full max-w-sm rounded-xl shadow-2xl border border-border overflow-hidden flex flex-col">
            <div className="px-4 py-3.5 border-b border-border bg-brand-50 dark:bg-brand-950/40 flex justify-between items-center">
              <h3 className="font-bold text-base text-brand-700 dark:text-brand-300">Cập nhật Ứng lương</h3>
              <button
                type="button"
                onClick={() => setEditAdvanceModal(null)}
                className="w-7 h-7 flex items-center justify-center rounded-lg text-text-muted hover:text-text-primary hover:bg-surface-alt transition-colors"
                title="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4">
              <p className="text-sm text-text-sec mb-2">Nhân viên: <strong className="text-text-primary">{editAdvanceModal.item.employee?.fullName}</strong></p>
              <label className="block text-sm font-medium text-text-primary mb-1">Số tiền (VNĐ):</label>
              <input 
                type="text" 
                value={editAdvanceModal.amount} 
                onChange={(e) => setEditAdvanceModal({ ...editAdvanceModal, amount: e.target.value })}
                className="w-full bg-surface text-text-primary border border-border rounded-lg p-2.5 focus:ring-2 focus:ring-brand-500/30 text-lg font-mono"
              />
            </div>
            <div className="p-4 border-t border-border flex justify-end gap-3 bg-surface-alt">
              <Button variant="outline" onClick={() => setEditAdvanceModal(null)}>Hủy</Button>
              <Button variant="primary" onClick={submitUpdateAdvance}>Cập nhật</Button>
            </div>
          </div>
        </div>,
        document.body
      )}
      
      </> // close activeTab === 'payroll' wrapper
      )}

      {explanationApproveModal && createPortal(
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[9999] p-4 animate-fade-in">
          <div className="bg-surface rounded-xl w-full max-w-md shadow-2xl border border-border overflow-hidden">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between">
              <h2 className="text-lg font-bold text-text-primary">Duyệt giải trình chấm công</h2>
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
              <div>
                <p className="text-sm font-medium text-text-sec mb-1">Nhân viên</p>
                <p className="font-semibold text-text-primary">{explanationApproveModal.employee?.fullName}</p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-sm font-medium text-text-sec mb-1">Loại</p>
                  <p className="font-semibold text-text-primary">{typeLabel(explanationApproveModal.type)}</p>
                </div>
                <div>
                  <p className="text-sm font-medium text-text-sec mb-1">Ngày</p>
                  <p className="font-semibold text-text-primary">{formatDate(explanationApproveModal.date)}</p>
                </div>
              </div>
              <div>
                <p className="text-sm font-medium text-text-sec mb-1">Lý do</p>
                <p className="text-sm p-3 bg-surface-alt rounded-lg border border-border text-text-primary">{explanationApproveModal.reason}</p>
              </div>
              
              <div className="border-t border-border pt-4">
                <p className="text-sm font-medium text-text-primary mb-3">Điền giờ check-in / check-out (Tuỳ chọn)</p>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-text-sec mb-1">Giờ vào</label>
                    <input type="datetime-local" className="w-full p-2 bg-surface text-text-primary border border-border rounded-lg text-xs focus:ring-2 focus:ring-brand-500/30" value={checkInTime} onChange={(e: any) => setCheckInTime(e.target.value)} />
                  </div>
                  <div>
                    <label className="block text-xs text-text-sec mb-1">Giờ ra</label>
                    <input type="datetime-local" className="w-full p-2 bg-surface text-text-primary border border-border rounded-lg text-xs focus:ring-2 focus:ring-brand-500/30" value={checkOutTime} onChange={(e: any) => setCheckOutTime(e.target.value)} />
                  </div>
                </div>
              </div>
            </div>
            
            <div className="px-5 py-4 border-t border-border bg-surface-alt flex justify-end gap-2">
              <Button variant="outline" onClick={() => setExplanationApproveModal(null)}>Hủy</Button>
              <Button variant="primary" onClick={handleApproveExplanation}>Xác nhận Duyệt</Button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
