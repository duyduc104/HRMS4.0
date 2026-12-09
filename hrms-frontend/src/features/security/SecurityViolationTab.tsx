import { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Table, type ColumnDef } from '../../components/ui/Table/Table';
import { Badge } from '../../components/ui/Badge/Badge';
import { Button } from '../../components/ui/Button/Button';
import { Check, X, ShieldAlert, Search, RefreshCw, Send } from 'lucide-react';
import { toast } from '../../stores/useToastStore';
import api from '../../services/api';

type ViolationFilter = 'ALL' | 'Submitted' | 'Pending' | 'Resolved' | 'Rejected';

export function SecurityViolationTab() {
  const [violations, setViolations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedViolation, setSelectedViolation] = useState<any>(null);
  const [requestingId, setRequestingId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<ViolationFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const fetchViolations = async () => {
    try {
      setLoading(true);
      const res = await api.get('/web-filters/violations');
      const list = Array.isArray(res.data) ? res.data : res.data?.data || [];
      setViolations(list);
    } catch {
      toast.error('Lỗi', 'Không thể tải danh sách vi phạm bảo mật');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchViolations();

    const handleNewViolation = () => {
      fetchViolations();
    };
    window.addEventListener('new_violation_submitted', handleNewViolation);
    return () => window.removeEventListener('new_violation_submitted', handleNewViolation);
  }, []);

  const handleReview = async (
    id: number,
    status: 'Resolved' | 'Rejected',
    adminNote: string = ''
  ) => {
    try {
      await api.post('/web-filters/review-violation', { violationId: id, status, adminNote });
      toast.success('Thành công', `Đã ${status === 'Resolved' ? 'duyệt' : 'từ chối'} giải trình!`);
      fetchViolations();
      setSelectedViolation(null);
    } catch (err: any) {
      toast.error('Lỗi', err.response?.data?.message || 'Không thể thao tác');
    }
  };

  const handleRequestExplanation = async (item: any) => {
    const targetEmployeeId = item.employeeId || item.employee?.id;
    if (!targetEmployeeId) {
      toast.error('Lỗi', 'Không xác định được nhân viên để gửi yêu cầu');
      return;
    }
    try {
      setRequestingId(item.id);
      await api.post('/web-filters/request-violation-explanation', {
        employeeId: targetEmployeeId,
        url: item.blockedUrls,
        timestamp: item.date,
      });
      toast.success(
        'Đã gửi yêu cầu giải trình',
        `Đã gửi thông báo bắt buộc giải trình tới ${item.employee?.fullName || 'nhân viên'}.`
      );
      fetchViolations();
    } catch (err: any) {
      toast.error('Lỗi', err.response?.data?.message || 'Không thể gửi yêu cầu giải trình');
    } finally {
      setRequestingId(null);
    }
  };

  const counts = useMemo(() => {
    const c: Record<ViolationFilter, number> = {
      ALL: violations.length,
      Submitted: 0,
      Pending: 0,
      Resolved: 0,
      Rejected: 0,
    };
    for (const v of violations) {
      const s = v.status as Exclude<ViolationFilter, 'ALL'>;
      if (s && c[s] !== undefined) c[s] += 1;
    }
    return c;
  }, [violations]);

  const filteredViolations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return violations.filter((v) => {
      if (statusFilter !== 'ALL' && v.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (v.employee?.fullName || '').toLowerCase().includes(q) ||
        (v.employee?.email || '').toLowerCase().includes(q) ||
        (v.date || '').toLowerCase().includes(q)
      );
    });
  }, [violations, statusFilter, searchQuery]);

  const columns: ColumnDef<any>[] = [
    {
      accessor: 'employee',
      label: 'Nhân viên',
      render: (item) => (
        <div>
          <p className="font-semibold text-text-primary">{item.employee?.fullName || '—'}</p>
          <p className="text-xs text-text-muted">{item.employee?.email}</p>
        </div>
      ),
    },
    {
      accessor: 'date',
      label: 'Ngày vi phạm',
      render: (item) => <span className="font-mono text-xs font-medium">{item.date}</span>,
    },
    {
      accessor: 'blockedCount',
      label: 'Số URL bị chặn',
      render: (item) => (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-500/12 text-red-500">
          {item.blockedCount} lần
        </span>
      ),
    },
    {
      accessor: 'status',
      label: 'Trạng thái',
      render: (item) => {
        const colors: Record<string, any> = {
          Pending: 'warning',
          Submitted: 'info',
          Resolved: 'active',
          Rejected: 'danger',
        };
        const labels: Record<string, string> = {
          Pending: 'Chưa giải trình',
          Submitted: 'Chờ duyệt',
          Resolved: 'Đã duyệt',
          Rejected: 'Đã từ chối',
        };
        return <Badge variant={colors[item.status] || 'default'}>{labels[item.status] || item.status}</Badge>;
      },
    },
    {
      accessor: 'actions',
      label: 'Thao tác',
      render: (item) => (
        <div className="flex flex-wrap items-center gap-2">
          {(item.status === 'Pending' || item.status === 'Rejected') && (
            <Button
              variant="primary"
              size="sm"
              className="rounded-xl text-xs"
              isLoading={requestingId === item.id}
              onClick={() => handleRequestExplanation(item)}
            >
              <Send className="w-3.5 h-3.5 mr-1.5" />
              Yêu cầu giải trình
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="rounded-xl text-xs"
            onClick={() => setSelectedViolation(item)}
          >
            Xem chi tiết
          </Button>
        </div>
      ),
    },
  ];

  const filterOptions: { id: ViolationFilter; label: string }[] = [
    { id: 'ALL', label: 'Tất cả' },
    { id: 'Submitted', label: 'Chờ duyệt' },
    { id: 'Pending', label: 'Chưa giải trình' },
    { id: 'Resolved', label: 'Đã duyệt' },
    { id: 'Rejected', label: 'Đã từ chối' },
  ];

  return (
    <div className="space-y-4">
      {/* Filter & Search Bar */}
      <div className="bg-surface rounded-2xl border border-border shadow-xs p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {filterOptions.map((opt) => {
            const active = statusFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-all border ${
                  active
                    ? 'bg-brand-600 text-white border-brand-600 shadow-xs'
                    : 'bg-surface-alt/60 border-border text-text-sec hover:text-text-primary hover:bg-surface-alt'
                }`}
              >
                <span>{opt.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] leading-none ${
                    active ? 'bg-white/20 text-white' : 'bg-surface text-text-muted'
                  }`}
                >
                  {counts[opt.id]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm nhân viên, ngày..."
              className="w-full h-9 pl-8 pr-7 rounded-xl border border-border bg-surface-alt/60 focus:bg-surface text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={fetchViolations}
            disabled={loading}
            className="h-9 px-3 rounded-xl bg-surface-alt hover:bg-border/60 border border-border text-text-sec hover:text-text-primary transition-colors"
            title="Làm mới"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Violations Table Card */}
      <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden">
        <Table
          columns={columns}
          data={filteredViolations}
          isLoading={loading}
          emptyState="Chưa có bản ghi vi phạm bảo mật nào vượt ngưỡng hoặc được yêu cầu giải trình."
          pagination
          pageSize={10}
        />
      </div>

      {/* Violation Detail Modal */}
      {selectedViolation &&
        createPortal(
          <div className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
            <div className="max-w-2xl w-full bg-surface rounded-2xl shadow-2xl border border-border overflow-hidden">
              <div className="px-6 py-4 bg-gradient-to-r from-red-600 to-rose-600 text-white flex justify-between items-center">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-white/15 backdrop-blur-md">
                    <ShieldAlert className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-white/80">
                      Chi tiết Vi phạm Bảo mật
                    </p>
                    <h3 className="text-sm font-bold leading-tight">
                      {selectedViolation.employee?.fullName}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedViolation(null)}
                  className="p-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white transition-colors"
                  title="Đóng"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-4">
                <div className="bg-surface-alt/70 border border-border/70 p-4 rounded-2xl space-y-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-text-sec text-xs">Ngày vi phạm</span>
                    <span className="font-mono font-semibold text-text-primary text-xs">
                      {selectedViolation.date}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-text-sec text-xs">Số lần bị chặn</span>
                    <span className="font-bold text-red-500 text-xs">
                      {selectedViolation.blockedCount} lần
                    </span>
                  </div>
                  <div className="pt-2 border-t border-border/60">
                    <span className="text-text-sec text-xs block mb-1.5">Các URL bị chặn:</span>
                    <div className="text-xs font-mono bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 p-3 rounded-xl max-h-32 overflow-y-auto break-all">
                      {selectedViolation.blockedUrls}
                    </div>
                  </div>
                </div>

                {selectedViolation.status !== 'Pending' && (
                  <div className="bg-brand-500/10 border border-brand-500/20 p-4 rounded-2xl">
                    <h4 className="font-bold text-xs uppercase tracking-wider text-brand-600 dark:text-brand-400 mb-1.5">
                      Nội dung giải trình
                    </h4>
                    <p className="text-sm text-text-primary leading-relaxed">
                      &ldquo;{selectedViolation.explanation}&rdquo;
                    </p>
                  </div>
                )}

                {selectedViolation.status === 'Pending' && (
                  <div className="space-y-3">
                    <p className="text-amber-600 dark:text-amber-400 text-xs font-medium text-center italic py-3 bg-amber-500/10 rounded-xl border border-amber-500/20">
                      Nhân viên chưa nộp giải trình cho vi phạm này.
                    </p>
                    <Button
                      variant="primary"
                      className="w-full rounded-xl"
                      isLoading={requestingId === selectedViolation.id}
                      onClick={() => handleRequestExplanation(selectedViolation)}
                    >
                      <Send className="w-4 h-4 mr-2" />
                      Gửi yêu cầu giải trình tới nhân viên
                    </Button>
                  </div>
                )}

                {selectedViolation.status === 'Submitted' && (
                  <div className="flex gap-3 pt-4 border-t border-border">
                    <Button
                      variant="danger"
                      className="flex-1 rounded-xl"
                      onClick={() => {
                        const reason = window.prompt(
                          'Lý do từ chối (Nhân viên sẽ phải viết lại):'
                        );
                        if (reason !== null)
                          handleReview(selectedViolation.id, 'Rejected', reason);
                      }}
                    >
                      Từ chối
                    </Button>
                    <Button
                      variant="primary"
                      className="flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-700"
                      onClick={() => handleReview(selectedViolation.id, 'Resolved')}
                    >
                      <Check className="w-4 h-4 mr-1.5" />
                      Duyệt & Mở khóa
                    </Button>
                  </div>
                )}

                {(selectedViolation.status === 'Resolved' ||
                  selectedViolation.status === 'Rejected') && (
                  <div className="pt-2 text-center space-y-1.5">
                    <Badge
                      variant={selectedViolation.status === 'Resolved' ? 'active' : 'danger'}
                      className="text-xs px-3.5 py-1"
                    >
                      Đã xử lý: {selectedViolation.status === 'Resolved' ? 'Đã duyệt' : 'Từ chối'}
                    </Badge>
                    {selectedViolation.adminNote && (
                      <p className="text-xs text-text-sec">
                        Ghi chú: {selectedViolation.adminNote}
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
