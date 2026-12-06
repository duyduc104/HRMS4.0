import { useState, useEffect } from 'react';
import {
  Clock,
  Calendar as CalendarIcon,
  FileText,
  CheckCircle2,
  Briefcase,
  Activity,
  CalendarClock,
  ArrowRight,
  User,
  ScanFace,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import { Badge } from '../../components/ui/Badge/Badge';
import { WeatherWidget } from '../../components/ui/WeatherWidget/WeatherWidget';
import { useAuthStore } from '../../stores/useAuthStore';
import { leaveServices } from '../../services/leave';
import { attendanceServices } from '../../services/attendance';
import api from '../../services/api';
import { Link } from 'react-router-dom';
import { formatTime } from '../../utils/format';

export function EmployeeDashboard() {
  const { user } = useAuthStore();
  const [time, setTime] = useState(new Date());

  // Data States
  const [annualUsed, setAnnualUsed] = useState(0);
  const [latestPayslip, setLatestPayslip] = useState<any>(null);
  const [todayAttendance, setTodayAttendance] = useState<any>(null);
  const [recentLeaves, setRecentLeaves] = useState<any[]>([]);

  // 1. Đồng hồ thời gian thực
  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // 2. Gọi các API cần thiết
  useEffect(() => {
    leaveServices
      .getMyLeaves()
      .then((leaves) => {
        const currentYear = new Date().getFullYear();
        const used = leaves
          .filter((l: any) => {
            const year = new Date(l.startDate).getFullYear();
            return (
              l.leaveType === 'Annual' &&
              year === currentYear &&
              ['Approved', 'Pending', 'Pending_Manager', 'Pending_HR', 'Pending_Admin'].includes(
                l.status
              )
            );
          })
          .reduce((total: number, l: any) => {
            const start = new Date(l.startDate);
            const end = new Date(l.endDate);
            const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
            const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
            if (startDay.getTime() === endDay.getTime()) {
              const dow = startDay.getDay();
              if (dow === 0 || dow === 6) return total;
              const hours = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
              return total + (hours > 0 && hours <= 4.5 ? 0.5 : 1);
            }
            let workDays = 0;
            const cur = new Date(startDay);
            while (cur <= endDay) {
              const dow = cur.getDay();
              if (dow !== 0 && dow !== 6) workDays++;
              cur.setDate(cur.getDate() + 1);
            }
            return total + workDays;
          }, 0);
        setAnnualUsed(used);

        const sortedLeaves = [...leaves].sort(
          (a: any, b: any) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        setRecentLeaves(sortedLeaves.slice(0, 4));
      })
      .catch(console.error);

    api
      .get('/payroll/me')
      .then((res) => {
        const payslips = Array.isArray(res.data) ? res.data : res.data.payrolls || [];
        const validPayslips = payslips.filter(
          (p: any) => p.status === 'Approved' || p.status === 'Paid'
        );
        if (validPayslips.length > 0) {
          validPayslips.sort((a: any, b: any) => {
            if (a.periodYear !== b.periodYear) return b.periodYear - a.periodYear;
            return b.periodMonth - a.periodMonth;
          });
          setLatestPayslip(validPayslips[0]);
        }
      })
      .catch(console.error);

    attendanceServices
      .getToday()
      .then((res) => {
        setTodayAttendance(res.attendance);
      })
      .catch(console.error);
  }, []);

  const getGreeting = () => {
    const hour = time.getHours();
    if (hour < 12) return 'Chào buổi sáng';
    if (hour < 18) return 'Chào buổi chiều';
    return 'Chào buổi tối';
  };

  const getLeaveStatusBadge = (status: string) => {
    if (status === 'Approved') return <Badge variant="active">Đã duyệt</Badge>;
    if (status === 'Rejected') return <Badge variant="danger">Từ chối</Badge>;
    return <Badge variant="pending">Chờ duyệt</Badge>;
  };

  const leavePercentage = Math.min((annualUsed / 12) * 100, 100);
  const remainingLeaves = Math.max(12 - annualUsed, 0);

  return (
    <div className="space-y-6 pb-8">
      {/* 1. HERO BANNER */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-brand-600 via-indigo-600 to-indigo-800 text-white shadow-xl shadow-brand-500/20">
        <div className="absolute top-0 right-0 -mt-20 -mr-20 w-80 h-80 bg-white/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-0 left-0 -mb-20 -ml-20 w-60 h-60 bg-brand-400/20 rounded-full blur-2xl pointer-events-none" />

        <div className="relative p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="flex-1 min-w-0">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 backdrop-blur-md text-[11px] font-semibold mb-3">
              <Sparkles className="w-3 h-3" />
              {time.toLocaleDateString('vi-VN', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              })}
              <span>·</span>
              <span className="font-mono tabular-nums">
                {time.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              {getGreeting()}, {user?.fullName || user?.name || 'Bạn'}!
            </h1>
            <p className="text-white/80 text-sm mt-1.5">
              Chúc bạn một ngày làm việc tràn đầy năng lượng và hiệu quả.
            </p>

            <div className="flex flex-wrap items-center gap-2.5 mt-5">
              <div className="inline-flex items-center gap-2.5 bg-white/12 backdrop-blur-md border border-white/20 px-4 py-2 rounded-full text-xs font-semibold">
                {todayAttendance?.checkInTime ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span>Đã Check-in lúc {formatTime(todayAttendance.checkInTime)}</span>
                  </>
                ) : (
                  <>
                    <span className="w-2 h-2 rounded-full bg-amber-300" />
                    <span>Bạn chưa chấm công hôm nay</span>
                  </>
                )}
              </div>

              {!todayAttendance?.checkInTime && (
                <Link
                  to="/attendance"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white text-brand-700 hover:bg-white/90 text-xs font-bold shadow-sm transition-colors"
                >
                  <ScanFace className="w-3.5 h-3.5" />
                  Chấm công ngay
                </Link>
              )}
            </div>
          </div>

          <div className="shrink-0">
            <WeatherWidget />
          </div>
        </div>
      </div>

      {/* 2. METRIC CARDS */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {/* Card 1: Chấm công */}
        <div className="bg-surface rounded-2xl border border-border shadow-xs hover:shadow-md hover:border-brand-500/25 transition-all p-5 flex flex-col justify-between">
          <div className="flex justify-between items-start mb-4">
            <div className="w-10 h-10 bg-blue-500/12 text-blue-600 dark:text-blue-400 rounded-xl flex items-center justify-center">
              <Clock className="w-5 h-5" />
            </div>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-500/12 text-blue-600 dark:text-blue-400">
              Hôm nay
            </span>
          </div>
          <p className="text-xs font-semibold text-text-muted mb-3">Giờ làm việc</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-surface-alt/70 border border-border/60 p-3">
              <p className="text-[11px] text-text-muted">Check-in</p>
              <p className="text-lg font-mono font-bold text-text-primary mt-0.5 tabular-nums">
                {todayAttendance?.checkInTime ? formatTime(todayAttendance.checkInTime) : '--:--'}
              </p>
            </div>
            <div className="rounded-xl bg-surface-alt/70 border border-border/60 p-3">
              <p className="text-[11px] text-text-muted">Check-out</p>
              <p className="text-lg font-mono font-bold text-text-primary mt-0.5 tabular-nums">
                {todayAttendance?.checkOutTime ? formatTime(todayAttendance.checkOutTime) : '--:--'}
              </p>
            </div>
          </div>
        </div>

        {/* Card 2: Quỹ phép năm */}
        <div className="bg-surface rounded-2xl border border-border shadow-xs hover:shadow-md hover:border-emerald-500/25 transition-all p-5 flex flex-col justify-between">
          <div className="flex justify-between items-start mb-3">
            <div className="w-10 h-10 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 rounded-xl flex items-center justify-center">
              <CalendarIcon className="w-5 h-5" />
            </div>
            <Link
              to="/leave"
              className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
            >
              Chi tiết <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <p className="text-xs font-semibold text-text-muted mb-2">Quỹ phép năm</p>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-3xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {remainingLeaves}
              </p>
              <p className="text-xs text-text-muted mt-0.5">Ngày phép còn lại</p>
            </div>
            <div className="relative w-16 h-16 shrink-0">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 36 36">
                <path
                  className="text-surface-alt stroke-current"
                  strokeWidth="3.5"
                  fill="none"
                  d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                />
                <path
                  className="text-emerald-500 stroke-current"
                  strokeWidth="3.5"
                  strokeDasharray={`${leavePercentage}, 100`}
                  strokeLinecap="round"
                  fill="none"
                  d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center text-[11px] font-bold text-text-primary tabular-nums">
                {annualUsed}/12
              </div>
            </div>
          </div>
        </div>

        {/* Card 3: Lương gần nhất */}
        <div className="bg-surface rounded-2xl border border-border shadow-xs hover:shadow-md hover:border-violet-500/25 transition-all p-5 relative overflow-hidden group flex flex-col justify-between">
          <div className="absolute -right-4 -bottom-4 opacity-[0.04] group-hover:scale-110 transition-transform duration-500 pointer-events-none">
            <Briefcase className="w-28 h-28" />
          </div>
          <div className="flex justify-between items-start mb-3 relative z-10">
            <div className="w-10 h-10 bg-violet-500/12 text-violet-600 dark:text-violet-400 rounded-xl flex items-center justify-center">
              <FileText className="w-5 h-5" />
            </div>
            {latestPayslip && (
              <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-violet-500/12 text-violet-600 dark:text-violet-400">
                Tháng {latestPayslip.periodMonth}/{latestPayslip.periodYear}
              </span>
            )}
          </div>
          <div className="relative z-10">
            <p className="text-xs font-semibold text-text-muted mb-1">Thực nhận gần nhất</p>
            {latestPayslip ? (
              <>
                <p className="text-2xl font-bold font-mono tabular-nums bg-clip-text text-transparent bg-gradient-to-r from-violet-600 to-brand-500 dark:from-violet-400 dark:to-brand-400 mt-1">
                  {latestPayslip.netSalary
                    ? parseInt(latestPayslip.netSalary).toLocaleString('vi-VN')
                    : (
                        parseInt(latestPayslip.baseSalary || 0) +
                        parseInt(latestPayslip.overtimePay || 0) -
                        parseInt(latestPayslip.deductions || 0)
                      ).toLocaleString('vi-VN')}{' '}
                  ₫
                </p>
                <p className="text-xs text-text-muted mt-2 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  {latestPayslip.status === 'Paid' ? 'Đã thanh toán' : 'Đã duyệt, chờ thanh toán'}
                </p>
              </>
            ) : (
              <p className="text-xs text-text-muted mt-3">Chưa có dữ liệu phiếu lương.</p>
            )}
          </div>
        </div>
      </div>

      {/* 3. DETAILS & QUICK ACTIONS */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Đơn nghỉ phép gần đây */}
        <div className="lg:col-span-2 bg-surface rounded-2xl border border-border shadow-sm overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                <Activity className="w-4 h-4" />
              </div>
              <h2 className="text-sm font-bold text-text-primary">Đơn nghỉ phép gần đây</h2>
            </div>
            <Link
              to="/leave"
              className="text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline inline-flex items-center gap-1"
            >
              Xem tất cả <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          <div className="flex-1">
            {recentLeaves.length > 0 ? (
              <div className="divide-y divide-border/70">
                {recentLeaves.map((leave, idx) => (
                  <div
                    key={idx}
                    className="px-5 py-3.5 hover:bg-surface-alt/50 transition-colors flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-surface-alt flex items-center justify-center text-text-sec border border-border/70 shrink-0">
                        <CalendarClock className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-text-primary truncate">
                          Nghỉ {leave.leaveType === 'Annual' ? 'Phép năm' : leave.leaveType}
                        </p>
                        <p className="text-xs text-text-muted mt-0.5">
                          {new Date(leave.startDate).toLocaleDateString('vi-VN')} –{' '}
                          {new Date(leave.endDate).toLocaleDateString('vi-VN')}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0">{getLeaveStatusBadge(leave.status)}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-10 text-center">
                <div className="w-11 h-11 rounded-2xl bg-surface-alt border border-border/70 flex items-center justify-center mx-auto mb-3 text-text-muted">
                  <CalendarIcon className="w-5 h-5" />
                </div>
                <p className="text-xs font-semibold text-text-primary">Chưa có đơn nghỉ phép nào</p>
                <p className="text-[11px] text-text-muted mt-1">
                  Bạn có thể tạo đơn nghỉ phép mới bất kỳ lúc nào.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Thao tác nhanh */}
        <div className="space-y-4">
          <div className="bg-surface rounded-2xl border border-border shadow-sm p-5">
            <h3 className="text-sm font-bold text-text-primary mb-3.5">Thao tác nhanh</h3>
            <div className="grid grid-cols-2 gap-3">
              {[
                {
                  to: '/leave',
                  label: 'Xin nghỉ phép',
                  icon: CalendarIcon,
                  tint: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400',
                  hover: 'hover:border-emerald-500/35 hover:bg-emerald-500/5',
                },
                {
                  to: '/payroll',
                  label: 'Phiếu lương',
                  icon: FileText,
                  tint: 'bg-violet-500/12 text-violet-600 dark:text-violet-400',
                  hover: 'hover:border-violet-500/35 hover:bg-violet-500/5',
                },
                {
                  to: '/attendance',
                  label: 'Chấm công',
                  icon: Clock,
                  tint: 'bg-blue-500/12 text-blue-600 dark:text-blue-400',
                  hover: 'hover:border-blue-500/35 hover:bg-blue-500/5',
                },
                {
                  to: '/profile',
                  label: 'Hồ sơ cá nhân',
                  icon: User,
                  tint: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
                  hover: 'hover:border-amber-500/35 hover:bg-amber-500/5',
                },
              ].map((act) => {
                const IconComp = act.icon;
                return (
                  <Link
                    key={act.to}
                    to={act.to}
                    className={`group p-3.5 rounded-xl border border-border bg-surface-alt/40 transition-all ${act.hover}`}
                  >
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center mb-2.5 group-hover:scale-105 transition-transform ${act.tint}`}
                    >
                      <IconComp className="w-4 h-4" />
                    </div>
                    <p className="font-semibold text-xs text-text-primary">{act.label}</p>
                  </Link>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl bg-brand-500/8 border border-brand-500/20 p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-brand-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                <MessageSquare className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-text-primary">Cần trao đổi nhanh?</p>
                <p className="text-[11px] text-text-muted truncate">Nhắn tin đồng nghiệp & HR</p>
              </div>
            </div>
            <Link
              to="/chat"
              className="px-3 py-1.5 rounded-xl bg-surface border border-border hover:border-brand-500/40 text-brand-600 dark:text-brand-400 text-xs font-semibold inline-flex items-center gap-1 shrink-0 transition-colors"
            >
              Chat <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
