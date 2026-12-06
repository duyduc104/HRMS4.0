import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import {
  Users,
  UserCheck,
  Clock,
  CalendarOff,
  TrendingUp,
  DollarSign,
  RefreshCw,
  AlertCircle,
  Sparkles,
  X,
  PlayCircle,
  Zap,
  LayoutDashboard,
  CalendarDays,
  Wallet,
  ScanFace,
  ArrowUpRight,
  Building2,
  PieChart as PieChartIcon,
} from 'lucide-react';
import { Button } from '../../components/ui/Button/Button';
import { WeatherWidget } from '../../components/ui/WeatherWidget/WeatherWidget';
import { analyticsServices } from '../../services/analytics';
import { useAuthStore } from '../../stores/useAuthStore';
import { QuickEventModal } from './QuickEventModal';
import { toast } from '../../stores/useToastStore';
import api from '../../services/api';

// ─── Types ────────────────────────────────────────────────────────────────────
interface Overview {
  totalEmployees: number;
  presentToday: number;
  lateToday: number;
  onLeaveToday: number;
  absentToday: number;
  attendanceRate: number;
}
interface TrendPoint {
  date: string;
  label: string;
  present: number;
  late: number;
  absent: number;
}
interface PayrollPoint {
  month: number;
  label: string;
  totalNet: number;
  totalOT: number;
  headcount: number;
}
interface DeptPoint {
  department: string;
  rate: number;
  headcount: number;
}
interface LeaveSlice {
  name: string;
  value: number;
  color: string;
}

// ─── Stat Card ────────────────────────────────────────────────────────────────
function StatCard({
  icon: Icon,
  label,
  value,
  sub,
  color,
  trend,
  progress,
}: {
  icon: any;
  label: string;
  value: string | number;
  sub?: string;
  color: string;
  trend?: string;
  progress?: number;
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl p-5 border border-border bg-surface shadow-xs hover:shadow-md hover:border-brand-500/25 transition-all">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-text-muted">{label}</p>
          <p className="text-2xl sm:text-3xl font-bold tracking-tight text-text-primary mt-1.5 tabular-nums">
            {value}
          </p>
          {sub && <p className="text-[11px] text-text-sec mt-1 truncate">{sub}</p>}
        </div>
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${color}`}>
          <Icon className="w-5 h-5" />
        </div>
      </div>

      {typeof progress === 'number' && (
        <div className="mt-3.5 w-full h-1.5 rounded-full bg-surface-alt overflow-hidden">
          <div
            className="h-full rounded-full bg-emerald-500 transition-all duration-700"
            style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
          />
        </div>
      )}

      {trend && (
        <div className="mt-3 flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
          <TrendingUp className="w-3.5 h-3.5" />
          {trend}
        </div>
      )}
    </div>
  );
}

// ─── Custom tooltip ───────────────────────────────────────────────────────────
const ChartTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-surface border border-border rounded-xl px-3.5 py-2.5 shadow-xl text-xs">
      <p className="font-bold mb-1.5 text-text-primary">{label}</p>
      <div className="space-y-1">
        {payload.map((p: any) => (
          <div key={p.name} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-text-sec">
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: p.color }} />
              {p.name}
            </span>
            <span className="font-bold tabular-nums text-text-primary">{p.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

// ─── Main Component ────────────────────────────────────────────────────────────
export function AdminDashboard() {
  const { user } = useAuthStore();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [trend, setTrend] = useState<TrendPoint[]>([]);
  const [payroll, setPayroll] = useState<PayrollPoint[]>([]);
  const [deptData, setDeptData] = useState<DeptPoint[]>([]);
  const [leaveData, setLeaveData] = useState<LeaveSlice[]>([]);
  const [trendDays, setTrendDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastRefresh, setLastRefresh] = useState(new Date());

  // --- AI Insights State ---
  const [showAIPanel, setShowAIPanel] = useState(false);
  const [aiLoading, setAILoading] = useState(false);
  const [aiResult, setAiResult] = useState<{
    insights: string[];
    suggestedActions: any[];
  } | null>(null);
  const [selectedAction, setSelectedAction] = useState<any>(null);

  const fetchAIInsights = async () => {
    setShowAIPanel(true);
    setAILoading(true);
    try {
      const res = await api.get('/analytics/ai-insights');
      if (res.status === 200) {
        setAiResult(res.data);
      } else {
        toast.error('Lỗi AI', res.data?.message || 'Không thể phân tích');
        setShowAIPanel(false);
      }
    } catch (err: any) {
      toast.error('Lỗi', err.response?.data?.message || 'Không kết nối được AI');
      setShowAIPanel(false);
    } finally {
      setAILoading(false);
    }
  };

  const loadAll = useCallback(
    async (days = trendDays) => {
      setLoading(true);
      setError(null);
      try {
        const [ov, tr, pay, dept, lv] = await Promise.all([
          analyticsServices.getOverview(),
          analyticsServices.getAttendanceTrend(days),
          analyticsServices.getPayrollSummary(),
          analyticsServices.getDepartmentAttendance(),
          analyticsServices.getLeaveStats(),
        ]);
        setOverview(ov);
        setTrend(tr);
        setPayroll(pay);
        setDeptData(dept);
        setLeaveData(lv);
        setLastRefresh(new Date());
      } catch (e: any) {
        setError(e?.response?.data?.message || 'Không thể tải dữ liệu analytics');
      } finally {
        setLoading(false);
      }
    },
    [trendDays]
  );

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleTrendChange = (days: number) => {
    setTrendDays(days);
  };

  const formatMillion = (v: number) => `${v}M`;
  const totalLeaves = leaveData.reduce((sum, item) => sum + Number(item.value || 0), 0);

  if (error) {
    return (
      <div className="bg-surface rounded-2xl border border-border p-12 flex flex-col items-center justify-center gap-4 text-center">
        <div className="w-12 h-12 rounded-2xl bg-red-500/12 text-red-500 flex items-center justify-center">
          <AlertCircle className="w-6 h-6" />
        </div>
        <div>
          <p className="font-bold text-text-primary">Không thể tải trang Tổng quan</p>
          <p className="text-xs text-text-sec mt-1">{error}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => loadAll()}>
          Thử lại
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-6">
      {/* ── Header ──────────────────────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-md shadow-brand-500/20 shrink-0">
            <LayoutDashboard className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-text-primary tracking-tight">
              Tổng quan Hệ thống
            </h1>
            <p className="text-xs text-text-muted mt-0.5 flex flex-wrap items-center gap-1.5">
              <span>
                Xin chào, <strong className="font-semibold text-text-primary">{user?.fullName}</strong>
              </span>
              <span>·</span>
              <span>Cập nhật lúc {lastRefresh.toLocaleTimeString('vi-VN')}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <WeatherWidget />
          <button
            type="button"
            onClick={fetchAIInsights}
            className="h-10 px-4 rounded-xl bg-gradient-to-r from-brand-600 via-indigo-600 to-purple-600 hover:from-brand-700 hover:to-purple-700 text-white text-xs font-semibold shadow-md shadow-indigo-500/25 transition-all inline-flex items-center gap-2"
          >
            <Sparkles className="w-4 h-4" />
            AI Phân Tích
          </button>
          <button
            type="button"
            onClick={() => loadAll()}
            disabled={loading}
            className="h-10 px-3.5 rounded-xl bg-surface border border-border text-text-sec hover:text-text-primary hover:bg-surface-alt text-xs font-semibold transition-all inline-flex items-center gap-2 shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Làm mới</span>
          </button>
        </div>
      </div>

      {/* ── Quick Access Strip ─────────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {[
          { to: '/employees', label: 'Nhân viên', sub: 'Quản lý hồ sơ', icon: Users, tint: 'text-brand-600 dark:text-brand-400 bg-brand-500/12' },
          { to: '/attendance', label: 'Chấm công', sub: 'Theo dõi ca làm', icon: ScanFace, tint: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/12' },
          { to: '/payroll', label: 'Bảng lương', sub: 'Tính & giải ngân', icon: Wallet, tint: 'text-violet-600 dark:text-violet-400 bg-violet-500/12' },
          { to: '/events', label: 'Lịch & Sự kiện', sub: 'Họp & thông báo', icon: CalendarDays, tint: 'text-orange-600 dark:text-orange-400 bg-orange-500/12' },
        ].map((item) => {
          const IconComp = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className="group flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl bg-surface border border-border hover:border-brand-500/35 hover:bg-surface-alt/40 transition-all"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${item.tint}`}>
                  <IconComp className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-text-primary truncate">{item.label}</p>
                  <p className="text-[10.5px] text-text-muted truncate">{item.sub}</p>
                </div>
              </div>
              <ArrowUpRight className="w-3.5 h-3.5 text-text-muted/60 group-hover:text-brand-500 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
            </Link>
          );
        })}
      </div>

      {/* ── Stat Cards ──────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          icon={Users}
          label="Tổng nhân viên"
          value={loading ? '…' : overview?.totalEmployees ?? 0}
          sub="Đang hoạt động"
          color="bg-brand-500/12 text-brand-600 dark:text-brand-400"
        />
        <StatCard
          icon={UserCheck}
          label="Có mặt hôm nay"
          value={loading ? '…' : overview?.presentToday ?? 0}
          sub={`Tỷ lệ chuyên cần: ${overview?.attendanceRate ?? 0}%`}
          color="bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
          progress={overview?.attendanceRate ?? 0}
        />
        <StatCard
          icon={Clock}
          label="Đi trễ hôm nay"
          value={loading ? '…' : overview?.lateToday ?? 0}
          sub="Cần theo dõi"
          color="bg-amber-500/12 text-amber-600 dark:text-amber-400"
        />
        <StatCard
          icon={CalendarOff}
          label="Đang nghỉ phép"
          value={loading ? '…' : overview?.onLeaveToday ?? 0}
          sub={`Chưa chấm công: ${overview?.absentToday ?? 0} người`}
          color="bg-rose-500/12 text-rose-600 dark:text-rose-400"
        />
      </div>

      {/* ── Row 2: Attendance Trend + Leave Pie ─────────────────────── */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Attendance Area Chart */}
        <div className="xl:col-span-2 bg-surface rounded-2xl border border-border shadow-sm overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-border/80 bg-surface-alt/35 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                <TrendingUp className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-text-primary">Xu hướng Chấm công</h2>
                <p className="text-[11px] text-text-muted">Thống kê có mặt, đi trễ và vắng theo ngày</p>
              </div>
            </div>
            <div className="inline-flex p-1 bg-surface-alt border border-border/80 rounded-xl gap-1">
              {[7, 14, 30].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => handleTrendChange(d)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                    trendDays === d
                      ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
                      : 'text-text-sec hover:text-text-primary'
                  }`}
                >
                  {d} ngày
                </button>
              ))}
            </div>
          </div>
          <div className="p-5 flex-1">
            {loading ? (
              <div className="h-64 flex items-center justify-center text-sm text-text-muted animate-pulse">
                Đang tải biểu đồ…
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <AreaChart data={trend} margin={{ top: 6, right: 6, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gPresent" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#6366f1" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#6366f1" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="gLate" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" strokeOpacity={0.55} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--text-sec)' }} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--text-sec)' }} allowDecimals={false} />
                  <Tooltip content={<ChartTooltip />} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Area
                    type="monotone"
                    dataKey="present"
                    name="Có mặt"
                    stroke="#6366f1"
                    fill="url(#gPresent)"
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="late"
                    name="Đi trễ"
                    stroke="#f59e0b"
                    fill="url(#gLate)"
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="absent"
                    name="Vắng"
                    stroke="#ef4444"
                    fill="none"
                    strokeWidth={1.5}
                    strokeDasharray="4 2"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Leave Pie Chart */}
        <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-400 flex items-center justify-center">
                <PieChartIcon className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-text-primary">Phân bố Nghỉ phép</h2>
                <p className="text-[11px] text-text-muted">Thống kê trong năm nay</p>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-surface-alt text-text-sec border border-border">
              {totalLeaves} đơn
            </span>
          </div>

          <div className="p-5 flex-1 flex flex-col items-center justify-center">
            {loading ? (
              <div className="h-64 flex items-center justify-center text-sm text-text-muted animate-pulse w-full">
                Đang tải…
              </div>
            ) : (
              <>
                <div className="relative w-full h-[200px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={leaveData}
                        cx="50%"
                        cy="50%"
                        innerRadius={56}
                        outerRadius={82}
                        paddingAngle={3}
                        dataKey="value"
                      >
                        {leaveData.map((entry, i) => (
                          <Cell key={i} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(v: any) => [`${v} đơn`, '']} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-2xl font-bold text-text-primary tabular-nums">
                      {totalLeaves}
                    </span>
                    <span className="text-[10.5px] font-medium text-text-muted">Tổng đơn</span>
                  </div>
                </div>
                <div className="flex flex-col gap-2 w-full mt-2 pt-3 border-t border-border/60">
                  {leaveData.map((item) => (
                    <div key={item.name} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ background: item.color }}
                        />
                        <span className="text-text-sec truncate">{item.name}</span>
                      </div>
                      <span className="font-bold tabular-nums text-text-primary">{item.value}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* ── Row 3: Payroll Bar + Department Rate ────────────────────── */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Payroll Bar Chart */}
        <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <DollarSign className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-text-primary">
                Chi phí Lương theo Tháng (triệu ₫)
              </h2>
              <p className="text-[11px] text-text-muted">So sánh tổng thực nhận và thưởng OT</p>
            </div>
          </div>
          <div className="p-5 flex-1">
            {loading ? (
              <div className="h-64 flex items-center justify-center text-sm text-text-muted animate-pulse">
                Đang tải…
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart
                  data={payroll}
                  margin={{ top: 6, right: 6, left: -10, bottom: 0 }}
                  barSize={16}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--border)"
                    strokeOpacity={0.55}
                    vertical={false}
                  />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--text-sec)' }} />
                  <YAxis
                    tickFormatter={formatMillion}
                    tick={{ fontSize: 11, fill: 'var(--text-sec)' }}
                  />
                  <Tooltip formatter={(v: any) => [`${v}M ₫`]} content={<ChartTooltip />} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="totalNet" name="Thực nhận" fill="#6366f1" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="totalOT" name="Thưởng OT" fill="#10b981" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Department Attendance Rate */}
        <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                <Building2 className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-text-primary">
                  Tỷ lệ Chấm công theo Phòng ban
                </h2>
                <p className="text-[11px] text-text-muted">Xếp hạng chuyên cần trong tháng này</p>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-surface-alt text-text-sec border border-border">
              {deptData.length} phòng
            </span>
          </div>

          <div className="p-5 flex-1">
            {loading ? (
              <div className="h-64 flex items-center justify-center text-sm text-text-muted animate-pulse">
                Đang tải…
              </div>
            ) : deptData.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-text-muted text-sm">
                Chưa có dữ liệu phòng ban
              </div>
            ) : (
              <div className="space-y-4">
                {[...deptData]
                  .sort((a, b) => b.rate - a.rate)
                  .map((dept) => {
                    const color =
                      dept.rate >= 90
                        ? 'bg-emerald-500'
                        : dept.rate >= 75
                        ? 'bg-brand-500'
                        : dept.rate >= 50
                        ? 'bg-amber-500'
                        : 'bg-rose-500';
                    return (
                      <div key={dept.department}>
                        <div className="flex items-center justify-between mb-1.5 gap-2">
                          <span className="text-xs font-semibold text-text-primary truncate max-w-[60%]">
                            {dept.department}
                          </span>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="px-2 py-0.5 rounded-full bg-surface-alt text-text-muted text-[10.5px] font-medium">
                              {dept.headcount} NV
                            </span>
                            <span className="font-bold text-text-primary tabular-nums min-w-[36px] text-right">
                              {dept.rate}%
                            </span>
                          </div>
                        </div>
                        <div className="h-2 w-full bg-surface-alt rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-700 ${color}`}
                            style={{ width: `${dept.rate}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* --- AI INSIGHTS DRAWER (Portal) --- */}
      {showAIPanel &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex justify-end bg-black/40 backdrop-blur-xs">
            <div className="flex-1" onClick={() => setShowAIPanel(false)} />
            <div className="w-full max-w-md bg-surface shadow-2xl border-l border-border flex flex-col animate-slide-left">
              <div className="px-5 py-4 border-b border-border flex justify-between items-center bg-gradient-to-r from-brand-600 to-purple-600 text-white">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-white/15 backdrop-blur-md">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm leading-tight">AI Phân Tích & Đề Xuất</h3>
                    <p className="text-[11px] text-white/80">Tổng hợp dữ liệu nhân sự thời gian thực</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAIPanel(false)}
                  className="p-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto flex-1 bg-bg space-y-6">
                {aiLoading ? (
                  <div className="flex flex-col items-center justify-center h-full text-text-sec space-y-4">
                    <div className="relative">
                      <div className="w-12 h-12 border-4 border-brand-200 dark:border-brand-900 border-t-brand-600 rounded-full animate-spin" />
                      <Sparkles className="w-4 h-4 text-purple-500 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 animate-pulse" />
                    </div>
                    <p className="animate-pulse font-medium text-xs">
                      AI đang đọc dữ liệu hệ thống...
                    </p>
                  </div>
                ) : aiResult ? (
                  <>
                    <div className="space-y-3">
                      <h4 className="text-[11px] font-bold text-text-muted flex items-center gap-1.5 uppercase tracking-wider">
                        <Zap className="w-3.5 h-3.5 text-brand-500" /> Nhận xét tổng quan
                      </h4>
                      {(aiResult.insights || []).map((insight, idx) => (
                        <div
                          key={idx}
                          className="p-3.5 bg-surface border border-border rounded-xl shadow-xs text-xs leading-relaxed text-text-primary"
                        >
                          {insight}
                        </div>
                      ))}
                    </div>

                    {aiResult.suggestedActions && aiResult.suggestedActions.length > 0 && (
                      <div className="space-y-3 pt-4 border-t border-border">
                        <h4 className="text-[11px] font-bold text-text-muted flex items-center gap-1.5 uppercase tracking-wider">
                          <PlayCircle className="w-3.5 h-3.5 text-purple-500" /> Hành động đề xuất
                        </h4>
                        {aiResult.suggestedActions.map((action, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setSelectedAction(action)}
                            className="w-full text-left p-4 bg-gradient-to-br from-brand-600 to-purple-600 text-white rounded-xl shadow-md hover:shadow-lg transition-all hover:-translate-y-0.5 group"
                          >
                            <p className="font-bold text-sm mb-1 group-hover:text-white/95">
                              {action.label}
                            </p>
                            <p className="text-xs text-white/75 line-clamp-1">
                              {action.prefill?.title || ''}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                ) : null}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* --- QUICK EVENT MODAL --- */}
      {selectedAction && (
        <QuickEventModal
          isOpen={true}
          onClose={() => setSelectedAction(null)}
          action={selectedAction}
        />
      )}
    </div>
  );
}
