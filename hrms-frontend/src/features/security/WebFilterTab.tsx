import { useState, useEffect } from 'react';
import { GlobeLock, Activity, ShieldAlert, CheckCircle2, Wifi, WifiOff, MonitorX, Plus, Search, X } from 'lucide-react';
import { io } from 'socket.io-client';
import { useAuthStore } from '../../stores/useAuthStore';
import { Button } from '../../components/ui/Button/Button';
import { Badge } from '../../components/ui/Badge/Badge';
import { Table, type ColumnDef } from '../../components/ui/Table/Table';
import { Input } from '../../components/ui/Input/Input';
import { Modal } from '../../components/ui/Modal/Modal';
import { toast } from '../../stores/useToastStore';
import api from '../../services/api';

export function WebFilterTab() {
  const [rules, setRules] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [extensionStatuses, setExtensionStatuses] = useState<any[]>([]);
  const [stats, setStats] = useState({ totalBlocked: 0, totalAllowed: 0 });
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newRule, setNewRule] = useState<any>({ 
    id: null, urlPattern: '', type: 'blacklist', description: '', exemptedEmployeeIds: [] 
  });
  
  // States for filtering logs
  const [logFilterDate, setLogFilterDate] = useState<string>('');
  const [logFilterUser, setLogFilterUser] = useState<string>('');
  const [logAllUrls, setLogAllUrls] = useState<boolean>(true);
  const [subTab, setSubTab] = useState<'logs' | 'rules' | 'extension'>('logs');

  const { token } = useAuthStore();
  const backendUrl = import.meta.env.VITE_API_URL ? import.meta.env.VITE_API_URL.replace(/\/api\/?$/, '') : window.location.origin;

  const resolveLogEmployee = (log: any) => {
    const embedded = log?.employee || log?.Employee;
    if (embedded && (embedded.fullName || embedded.username || embedded.email)) {
      return embedded;
    }
    if (log?.employeeId && employees.length > 0) {
      return employees.find((e) => String(e.id) === String(log.employeeId)) || null;
    }
    return null;
  };

  useEffect(() => {
    if (!token) return;
    
    const socket = io(backendUrl, {
      auth: { token }
    });

    socket.on('new_access_log', (newLog: any) => {
      setLogs(prev => [newLog, ...prev].slice(0, 1000));
      setStats(prev => ({
        ...prev,
        totalBlocked: newLog.action === 'blocked' ? prev.totalBlocked + 1 : prev.totalBlocked,
        totalAllowed: newLog.action === 'allowed' ? prev.totalAllowed + 1 : prev.totalAllowed
      }));

      if (newLog.action === 'blocked') {
        const empObj = newLog.employee || newLog.Employee;
        const empLabel = empObj?.fullName || empObj?.username || 'Unknown';
        toast.error('Cảnh báo', `Nhân viên ${empLabel} vừa cố truy cập trang bị cấm!`);
      }
    });

    socket.on('extension_status_update', (data: any) => {
      setExtensionStatuses(prev => {
        const index = prev.findIndex(e => e.id === data.employeeId);
        if (index === -1) return prev;
        
        const newStatuses = [...prev];
        newStatuses[index] = {
          ...newStatuses[index],
          extensionStatus: data.status,
          lastPing: data.lastPing,
          browser: data.browser || newStatuses[index].browser,
          os: data.os || newStatuses[index].os,
          extensionVersion: data.extensionVersion || newStatuses[index].extensionVersion
        };
        
        const order: Record<string, number> = { offline: 0, not_installed: 1, active: 2 };
        return newStatuses.sort((a, b) => order[a.extensionStatus] - order[b.extensionStatus]);
      });
    });

    return () => {
      socket.disconnect();
    };
  }, [token, backendUrl]);

  useEffect(() => {
    fetchRules();
    fetchLogs();
    fetchEmployees();
    fetchExtensionStatus();
    fetchLogSettings();

    // Auto-refresh extension status mỗi 30 giây
    const interval = setInterval(fetchExtensionStatus, 30 * 1000);
    return () => clearInterval(interval);
  }, []);

  const fetchRules = async () => {
    try {
      const res = await api.get('/web-filters/rules');
      setRules(res.data);
    } catch (error) {
      console.error('Failed to fetch rules', error);
    }
  };

  const fetchLogs = async () => {
    try {
      const res = await api.get('/web-filters/logs');
      setLogs(res.data.logs);
      setStats(res.data.stats);
    } catch (error) {
      console.error('Failed to fetch logs', error);
    }
  };

  const fetchEmployees = async () => {
    try {
      const res = await api.get('/employees');
      setEmployees(res.data.data || res.data);
    } catch (error) {
      console.error('Failed to fetch employees', error);
    }
  };

  const fetchExtensionStatus = async () => {
    try {
      const res = await api.get('/web-filters/extension-status');
      setExtensionStatuses(res.data);
    } catch (error) {
      console.error('Failed to fetch extension status', error);
    }
  };

  const fetchLogSettings = async () => {
    try {
      const res = await api.get('/web-filters/log-settings');
      setLogAllUrls(res.data.logAllUrls);
    } catch (error) {
      console.error('Failed to fetch log settings', error);
    }
  };

  const toggleLogSettings = async () => {
    const newValue = !logAllUrls;
    setLogAllUrls(newValue);
    try {
      await api.post('/web-filters/log-settings', { logAllUrls: newValue });
      toast.success('Đã cập nhật chế độ ghi log');
    } catch (error) {
      toast.error('Lỗi khi cập nhật cấu hình');
      setLogAllUrls(!newValue);
    }
  };

  const toggleEmployeeRequirement = async (employeeId: string, currentStatus: boolean) => {
    const newStatus = !currentStatus;
    try {
      setExtensionStatuses(prev => prev.map(e => e.id === employeeId ? { ...e, isRequired: newStatus } : e));
      await api.post(`/web-filters/extension-status/${employeeId}/toggle`, { isRequired: newStatus });
      toast.success(newStatus ? 'Đã BẬT yêu cầu cài Extension cho nhân viên' : 'Đã TẮT yêu cầu cài Extension cho nhân viên');
    } catch (error) {
      toast.error('Lỗi khi lưu cấu hình');
      setExtensionStatuses(prev => prev.map(e => e.id === employeeId ? { ...e, isRequired: currentStatus } : e));
    }
  };

  const handleCheckboxChange = (empId: string) => {
    setNewRule((prev: any) => {
      const isChecked = prev.exemptedEmployeeIds.includes(empId);
      return {
        ...prev,
        exemptedEmployeeIds: isChecked 
          ? prev.exemptedEmployeeIds.filter((id: string) => id !== empId) 
          : [...prev.exemptedEmployeeIds, empId]
      };
    });
  };

  const handleSaveRule = async () => {
    if (!newRule.urlPattern) {
      toast.error('Lỗi', 'Vui lòng nhập URL Pattern');
      return;
    }
    try {
      if (newRule.id) {
        await api.put(`/web-filters/rules/${newRule.id}`, newRule);
        toast.success('Thành công', 'Đã cập nhật luật');
      } else {
        await api.post('/web-filters/rules', newRule);
        toast.success('Thành công', 'Đã thêm luật bộ lọc mới');
      }
      setIsModalOpen(false);
      fetchRules();
    } catch (error) {
      console.error('Failed to save rule', error);
      toast.error('Thất bại', 'Không thể lưu luật mới');
    }
  };

  const deleteRule = async (id: number) => {
    try {
      await api.delete(`/web-filters/rules/${id}`);
      toast.success('Thành công', 'Đã xóa luật');
      fetchRules();
    } catch (error) {
      toast.error('Thất bại', 'Không thể xóa luật');
    }
  };

  const handleSendWarning = async (log: any) => {
    try {
      const emp = resolveLogEmployee(log);
      const targetEmployeeId = log.employeeId || emp?.id;
      if (!targetEmployeeId) {
        toast.error('Lỗi', 'Không xác định được ID nhân viên để cảnh báo');
        return;
      }
      
      await api.post('/web-filters/logs/warning', {
        employeeId: targetEmployeeId,
        message: `Bạn đang bị ghi nhận vi phạm bảo mật lúc ${new Date(log.timestamp).toLocaleTimeString()}: Cố tình truy cập ${log.url}. Vui lòng tuân thủ quy định!`
      });
      toast.success('Đã gửi cảnh báo', `Đã bắn thông báo cho ${emp?.fullName || emp?.username || 'nhân viên'}`);
    } catch (error) {
      toast.error('Lỗi', 'Không thể gửi cảnh báo');
    }
  };

  const handleRequestViolationExplanation = async (log: any) => {
    try {
      const emp = resolveLogEmployee(log);
      const targetEmployeeId = log.employeeId || emp?.id;
      if (!targetEmployeeId) {
        toast.error('Lỗi', 'Không xác định được nhân viên để yêu cầu giải trình');
        return;
      }
      await api.post('/web-filters/request-violation-explanation', {
        employeeId: targetEmployeeId,
        url: log.url,
        timestamp: log.timestamp
      });
      toast.success(
        'Đã tạo yêu cầu giải trình',
        `Đã ghi nhận vào mục "Giải trình Vi phạm" cho ${emp?.fullName || emp?.username || 'nhân viên'}`
      );
      window.dispatchEvent(new CustomEvent('new_violation_submitted'));
    } catch (error: any) {
      toast.error('Lỗi', error?.response?.data?.message || 'Không thể tạo yêu cầu giải trình');
    }
  };

  const ruleColumns: ColumnDef<any>[] = [
    { accessor: 'urlPattern', label: 'URL Pattern', render: (item) => <code className="text-sm bg-surface-alt px-1 py-0.5 rounded">{item.urlPattern}</code> },
    { accessor: 'exemptions', label: 'Ngoại lệ (Được phép truy cập)', render: (item) => (
       <div className="flex flex-wrap gap-1 max-w-[250px]">
         {item.exemptedEmployees?.map((emp: any) => (
           <Badge key={emp.id} variant="info">{emp.fullName}</Badge>
         ))}
         {(!item.exemptedEmployees || item.exemptedEmployees.length === 0) && (
           <span className="text-xs font-semibold text-red-500">Chặn tất cả nhân viên</span>
         )}
       </div>
    )},
    { accessor: 'description', label: 'Mô tả', render: (item) => <span className="text-sm text-text-sec">{item.description}</span> },
    { accessor: 'actions', label: 'Thao tác', render: (item) => (
      <div className="flex gap-2">
        <Button size="sm" onClick={() => { 
          setNewRule({ 
            id: item.id, urlPattern: item.urlPattern, 
            type: item.type, description: item.description, 
            exemptedEmployeeIds: (item.exemptedEmployees || []).map((e: any) => e.id) 
          }); 
          setIsModalOpen(true); 
        }}>Sửa</Button>
        <Button variant="danger" size="sm" onClick={() => deleteRule(item.id)}>Xóa</Button>
      </div>
    )},
  ];

  const logColumns: ColumnDef<any>[] = [
    { accessor: 'timestamp', label: 'Thời gian', render: (item) => <span className="text-sm text-text-sec">{new Date(item.timestamp).toLocaleString()}</span> },
    {
      accessor: 'employee',
      label: 'Nhân viên',
      render: (item) => {
        const emp = resolveLogEmployee(item);
        const displayName = emp?.fullName || emp?.username || emp?.email || 'Unknown';
        return (
          <div>
            <span className="font-medium text-text-primary">{displayName}</span>
            {emp?.email && displayName !== emp.email && (
              <span className="block text-xs text-text-muted">{emp.email}</span>
            )}
          </div>
        );
      }
    },
    { accessor: 'url', label: 'URL', render: (item) => (
      <a 
        href={item.url.startsWith('http') ? item.url : `http://${item.url}`} 
        target="_blank" 
        rel="noopener noreferrer"
        className="text-brand-500 hover:text-brand-600 hover:underline font-mono text-xs truncate max-w-[200px] block" 
        title={item.url}
      >
        {item.url}
      </a>
    )},
    { accessor: 'system', label: 'Thiết bị & Trình duyệt', render: (item) => <span className="text-xs text-text-sec">{item.os || 'N/A'} - {item.browser || 'N/A'} <br/>IP: {item.ipAddress || 'N/A'}</span> },
    { accessor: 'action', label: 'Kết quả & Thao tác', render: (item) => (
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant={item.action === 'blocked' ? 'danger' : 'active'}>{item.action === 'blocked' ? 'Bị chặn' : 'Hợp lệ'}</Badge>
        {item.action === 'blocked' && (
          <>
            <Button variant="ghost" size="sm" onClick={() => handleSendWarning(item)} className="text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 px-2 py-1 text-xs">
              Cảnh báo
            </Button>
            <Button variant="outline" size="sm" onClick={() => handleRequestViolationExplanation(item)} className="text-brand-600 border-brand-200 hover:bg-brand-50 dark:hover:bg-brand-950/30 px-2 py-1 text-xs">
              Yêu cầu giải trình
            </Button>
          </>
        )}
      </div>
    )},
  ];

  // Extension status helpers
  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'active': return <Badge variant="active"><Wifi className="w-3 h-3 mr-1 inline" />Đang hoạt động</Badge>;
      case 'offline': return <Badge variant="danger"><WifiOff className="w-3 h-3 mr-1 inline" />Đã ngắt / Gỡ Extension</Badge>;
      default: return <Badge variant="pending"><MonitorX className="w-3 h-3 mr-1 inline" />Chưa cài</Badge>;
    }
  };

  const extensionColumns: ColumnDef<any>[] = [
    { accessor: 'fullName', label: 'Nhân viên', render: (item) => <span className="font-medium">{item.fullName}</span> },
    { accessor: 'username', label: 'Username', render: (item) => <span className="text-sm text-text-sec">{item.username}</span> },
    { accessor: 'extensionStatus', label: 'Trạng thái Extension', render: (item) => getStatusBadge(item.extensionStatus) },
    { accessor: 'os', label: 'Hệ điều hành', render: (item) => <span className="text-sm">{item.os || '—'}</span> },
    { accessor: 'browser', label: 'Trình duyệt', render: (item) => <span className="text-sm">{item.browser || '—'}</span> },
    { accessor: 'lastPing', label: 'Lần ping cuối', render: (item) => <span className="text-xs text-text-muted">{item.lastPing ? new Date(item.lastPing).toLocaleString() : 'Chưa từng'}</span> },
    { accessor: 'isRequired', label: 'Bắt buộc cài', render: (item) => (
      <div className="flex justify-center">
        <label className="cursor-pointer">
          <div className={`w-10 h-6 flex items-center rounded-full p-1 transition-colors ${item.isRequired ? 'bg-brand-500' : 'bg-gray-300 dark:bg-gray-700'}`}>
            <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform ${item.isRequired ? 'translate-x-4' : 'translate-x-0'}`} />
          </div>
          <input type="checkbox" className="hidden" checked={item.isRequired} onChange={() => toggleEmployeeRequirement(item.id, item.isRequired)} />
        </label>
      </div>
    )},
  ];

  const offlineCount = extensionStatuses.filter(e => e.extensionStatus === 'offline').length;
  const notInstalledCount = extensionStatuses.filter(e => e.extensionStatus === 'not_installed').length;

  const filteredLogs = logs.filter(log => {
    let matchDate = true;
    let matchUser = true;

    if (logFilterDate) {
      try {
        // Adjust timestamp to local date string yyyy-mm-dd
        const dateObj = new Date(log.timestamp);
        // format as YYYY-MM-DD in local time
        const year = dateObj.getFullYear();
        const month = String(dateObj.getMonth() + 1).padStart(2, '0');
        const day = String(dateObj.getDate()).padStart(2, '0');
        const logDate = `${year}-${month}-${day}`;
        
        if (logDate !== logFilterDate) matchDate = false;
      } catch (e) {
        matchDate = false;
      }
    }

    if (logFilterUser) {
      const search = logFilterUser.toLowerCase();
      const emp = resolveLogEmployee(log);
      const empName = (emp?.fullName || '').toLowerCase();
      const empUsername = (emp?.username || '').toLowerCase();
      const empEmail = (emp?.email || '').toLowerCase();
      if (!empName.includes(search) && !empUsername.includes(search) && !empEmail.includes(search)) {
        matchUser = false;
      }
    }

    return matchDate && matchUser;
  });

  return (
    <div className="space-y-5">
      {/* Top 4 KPI Stat Cards (Always visible, Dark-mode-safe) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-surface rounded-2xl border border-border shadow-xs p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-text-muted">Lượt bị chặn</p>
            <p className="text-2xl font-bold text-red-500 mt-1 tabular-nums">{stats.totalBlocked}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-red-500/12 text-red-500 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-surface rounded-2xl border border-border shadow-xs p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-text-muted">Lượt hợp lệ</p>
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">{stats.totalAllowed}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>

        <div className={`bg-surface rounded-2xl border shadow-xs p-4 flex items-center justify-between gap-3 ${offlineCount > 0 ? 'border-orange-500/40' : 'border-border'}`}>
          <div>
            <p className="text-xs font-semibold text-text-muted">Extension Offline</p>
            <p className="text-2xl font-bold text-orange-500 mt-1 tabular-nums">{offlineCount}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-orange-500/12 text-orange-500 flex items-center justify-center shrink-0">
            <WifiOff className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-surface rounded-2xl border border-border shadow-xs p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-text-muted">Chưa cài Extension</p>
            <p className="text-2xl font-bold text-amber-500 mt-1 tabular-nums">{notInstalledCount}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/12 text-amber-500 flex items-center justify-center shrink-0">
            <MonitorX className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Sub-navigation Pills */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-surface-alt border border-border/80 rounded-xl gap-1 flex-wrap">
          <button
            type="button"
            onClick={() => setSubTab('logs')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${
              subTab === 'logs'
                ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
                : 'text-text-sec hover:text-text-primary'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            Nhật ký truy cập
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-surface-alt text-text-muted">{filteredLogs.length}</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('rules')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${
              subTab === 'rules'
                ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
                : 'text-text-sec hover:text-text-primary'
            }`}
          >
            <GlobeLock className="w-3.5 h-3.5" />
            Quy tắc Blacklist
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-surface-alt text-text-muted">{rules.length}</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('extension')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${
              subTab === 'extension'
                ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
                : 'text-text-sec hover:text-text-primary'
            }`}
          >
            <Wifi className="w-3.5 h-3.5" />
            Trạng thái Extension
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-surface-alt text-text-muted">{extensionStatuses.length}</span>
          </button>
        </div>

        {subTab === 'rules' && (
          <Button
            size="sm"
            className="h-9 rounded-xl text-xs font-semibold"
            onClick={() => {
              setNewRule({ id: null, urlPattern: '', type: 'blacklist', description: '', exemptedEmployeeIds: [] });
              setIsModalOpen(true);
            }}
          >
            <Plus className="w-3.5 h-3.5 mr-1.5" /> Thêm luật mới
          </Button>
        )}
      </div>

      {/* Sub-tab: Access Logs */}
      {subTab === 'logs' && (
        <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden animate-fade-in">
          <div className="px-5 py-4 border-b border-border/80 bg-surface-alt/35 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center shrink-0">
                <Activity className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-text-primary">Nhật ký truy cập (Access Logs)</h2>
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-[11px] text-text-muted">Chế độ ghi log:</span>
                  <label className="cursor-pointer flex items-center gap-2">
                    <div className={`w-8 h-4.5 flex items-center rounded-full p-0.5 transition-colors ${logAllUrls ? 'bg-brand-500' : 'bg-border'}`}>
                      <div className={`bg-white w-3.5 h-3.5 rounded-full shadow-sm transform transition-transform ${logAllUrls ? 'translate-x-3.5' : 'translate-x-0'}`} />
                    </div>
                    <span className="text-[11px] font-semibold text-text-primary">
                      {logAllUrls ? 'Ghi toàn bộ URL' : 'Chỉ ghi URL bị chặn'}
                    </span>
                    <input type="checkbox" className="hidden" checked={logAllUrls} onChange={toggleLogSettings} />
                  </label>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                className="h-9 px-3 border border-border bg-surface rounded-xl text-xs text-text-primary focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 outline-none"
                value={logFilterDate}
                onChange={(e) => setLogFilterDate(e.target.value)}
                title="Lọc theo ngày"
              />
              <div className="relative min-w-[200px] flex-1 sm:flex-initial">
                <Search className="w-3.5 h-3.5 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Tìm nhân viên..."
                  className="w-full h-9 pl-8 pr-7 border border-border bg-surface rounded-xl text-xs text-text-primary placeholder:text-text-muted focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 outline-none"
                  value={logFilterUser}
                  onChange={(e) => setLogFilterUser(e.target.value)}
                />
                {logFilterUser && (
                  <button
                    type="button"
                    onClick={() => setLogFilterUser('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {(logFilterDate || logFilterUser) && (
                <button
                  type="button"
                  onClick={() => { setLogFilterDate(''); setLogFilterUser(''); }}
                  className="h-9 px-3 rounded-xl text-xs font-semibold text-text-sec hover:text-text-primary hover:bg-surface-alt transition-colors"
                >
                  Xóa lọc
                </button>
              )}
            </div>
          </div>
          <div className="p-0">
            <Table columns={logColumns} data={filteredLogs} pagination pageSize={15} />
          </div>
        </div>
      )}

      {/* Sub-tab: Rules */}
      {subTab === 'rules' && (
        <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden animate-fade-in">
          <div className="px-5 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                <GlobeLock className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-bold text-text-primary">Quy tắc Blacklist</h2>
            </div>
            <span className="text-xs text-text-muted font-medium">{rules.length} quy tắc</span>
          </div>
          <div className="p-0">
            <Table columns={ruleColumns} data={rules} pagination pageSize={10} />
          </div>
        </div>
      )}

      {/* Sub-tab: Extension Status */}
      {subTab === 'extension' && (
        <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden animate-fade-in">
          <div className="px-5 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                <Wifi className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-bold text-text-primary">Trạng thái Extension nhân viên</h2>
            </div>
            <span className="text-xs text-text-muted font-medium">Tự cập nhật mỗi 30 giây</span>
          </div>
          <div className="p-0">
            <Table columns={extensionColumns} data={extensionStatuses} pagination pageSize={10} />
          </div>
        </div>
      )}

      {/* Modal thêm/sửa Rule */}
      <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title={newRule.id ? "Sửa Luật Lọc Web" : "Thêm Luật Lọc Web mới"}>
        <div className="space-y-4">
          <Input 
            label="URL Pattern (*facebook.com*)" 
            placeholder="Ví dụ: *facebook.com*" 
            value={newRule.urlPattern} 
            onChange={e => setNewRule({...newRule, urlPattern: e.target.value})} 
          />
          <Input 
            label="Mô tả" 
            placeholder="Nguyên nhân chặn..." 
            value={newRule.description} 
            onChange={e => setNewRule({...newRule, description: e.target.value})} 
          />
          
          <div className="border border-border p-3 rounded-md bg-surface-alt">
            <label className="font-semibold text-sm mb-2 block text-text-primary">Ngoại lệ (Chọn nhân viên ĐƯỢC PHÉP truy cập)</label>
            <div className="max-h-48 overflow-y-auto space-y-1">
              {employees.length === 0 && <span className="text-xs text-text-muted">Không tìm thấy nhân viên...</span>}
              {employees.map(emp => (
                <label key={emp.id} className="flex items-center gap-2 cursor-pointer text-sm text-text-primary hover:bg-surface p-1.5 rounded transition-colors">
                  <input 
                    type="checkbox" 
                    className="rounded border-border text-brand-500 focus:ring-brand-500 w-4 h-4 cursor-pointer"
                    checked={newRule.exemptedEmployeeIds.includes(emp.id)}
                    onChange={() => handleCheckboxChange(emp.id)}
                  />
                  {emp.fullName}
                </label>
              ))}
            </div>
          </div>

          <div className="pt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setIsModalOpen(false)}>Hủy</Button>
            <Button onClick={handleSaveRule}>Lưu Luật</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
