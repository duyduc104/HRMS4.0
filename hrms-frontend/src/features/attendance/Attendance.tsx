import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  MapPin,
  Clock,
  CheckCircle2,
  LogOut,
  ScanFace,
  X,
  Search,
  Download,
  TrendingUp,
  CalendarDays,
  Bell,
  FileText,
  Mail,
  Laptop,
  AlertTriangle,
  Table as TableIcon,
  Calendar as CalendarIcon,
  ShieldCheck,
  Sparkles,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Smile,
  Eye,
} from 'lucide-react';
import { Button } from '../../components/ui/Button/Button';
import { Badge } from '../../components/ui/Badge/Badge';
import { Table } from '../../components/ui/Table/Table';
import { toast } from '../../stores/useToastStore';
import {
  useFaceRecognition,
  createLivenessSequence,
  LIVENESS_INSTRUCTIONS,
  type LivenessChallenge,
} from '../../hooks/useFaceRecognition';
import { attendanceServices } from '../../services/attendance';
import api from '../../services/api';
import { AttendanceCalendar } from './AttendanceCalendar';
import { useAuthStore } from '../../stores/useAuthStore';
import { useSettingsStore } from '../../stores/useSettingsStore';

interface AttendanceRecord {
  id: number | string;
  employeeId?: string | number;
  date: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  status: string;
  explanationStatus?: string | null;
  explanationText?: string | null;
  employee?: {
    id?: string | number;
    fullName: string;
    code: string;
    department?: string;
  };
}

type AttendanceTabId = 'personal' | 'admin' | 'warnings';

export function Attendance() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<AttendanceTabId>('personal');
  const [time, setTime] = useState(new Date());
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);
  const gpsPromiseRef = useRef<Promise<{ lat: number; lng: number } | null> | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanMode, setScanMode] = useState<'checkin' | 'checkout'>('checkin');
  const [isProcessing, setIsProcessing] = useState(false);
  const [isLoadingToday, setIsLoadingToday] = useState(true);
  const [livenessStatus, setLivenessStatus] = useState<'idle' | LivenessChallenge>('idle');
  const [currentLocation, setCurrentLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [isGettingGPS, setIsGettingGPS] = useState(false);

  const { user } = useAuthStore();
  const { settings, fetchSettings } = useSettingsStore();
  const isGlobalGpsRequired = settings.REQUIRE_GPS_ATTENDANCE !== 'false';
  const isUserExemptGps = Boolean((user as any)?.allowRemoteAttendance);
  const shouldUseGps = isGlobalGpsRequired && !isUserExemptGps;

  const userRole = (user?.role || '').toLowerCase().replace(/\s+/g, '_');
  const userRoles = (user?.roles || []).map((r: any) =>
    (typeof r === 'string' ? r : r.name || '').toLowerCase().replace(/\s+/g, '_')
  );
  const allRoles = [...new Set([userRole, ...userRoles])];
  const isAdmin = allRoles.includes('admin') || allRoles.includes('hr_manager');
  const isManager =
    isAdmin || allRoles.includes('department_manager') || allRoles.includes('team_lead');

  // States cho Lịch sử nhân viên (Admin / Cá nhân)
  const currentYear = new Date().getFullYear();
  const [historyYear, setHistoryYear] = useState(currentYear);
  const [historyMonth, setHistoryMonth] = useState(new Date().getMonth() + 1);
  const [historyDays, setHistoryDays] = useState('');
  const [searchEmployee, setSearchEmployee] = useState('');
  const [myHistory, setMyHistory] = useState<AttendanceRecord[]>([]);
  const [personalMonthHistory, setPersonalMonthHistory] = useState<AttendanceRecord[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [viewMode, setViewMode] = useState<'table' | 'calendar'>('table');

  // States cho Cảnh báo (Admin / Manager)
  const [warnings, setWarnings] = useState<any[]>([]);
  const [isLoadingWarnings, setIsLoadingWarnings] = useState(false);

  const years = [currentYear, currentYear - 1, currentYear - 2, currentYear - 3];
  const months = Array.from({ length: 12 }, (_, i) => i + 1);

  const {
    isModelsLoaded,
    isVideoReady,
    videoRef,
    startVideo,
    stopVideo,
    extractFaceVector,
    verifyLivenessDynamic,
  } = useFaceRecognition();

  // Đồng hồ realtime
  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const loadTodayAttendance = useCallback(async () => {
    setIsLoadingToday(true);
    try {
      const data = await attendanceServices.getToday();
      setTodayRecord(data.attendance);
    } catch (err) {
      console.error('Error loading today attendance:', err);
    } finally {
      setIsLoadingToday(false);
    }
  }, []);

  // Load trạng thái chấm công hôm nay & cấu hình GPS mới nhất khi mount
  useEffect(() => {
    loadTodayAttendance();
    fetchSettings();
  }, [loadTodayAttendance, fetchSettings]);

  // Khi tắt yêu cầu GPS (chuyển sang chế độ Remote), xoá tọa độ GPS cũ trên phiên hiện tại
  useEffect(() => {
    if (!shouldUseGps) {
      setCurrentLocation(null);
      gpsPromiseRef.current = Promise.resolve(null);
    }
  }, [shouldUseGps]);

  const loadPersonalMonthHistory = useCallback(async () => {
    if (!user?.id) return;
    try {
      const now = new Date();
      const data = await attendanceServices.getEmployeeHistory(
        String(user.id),
        now.getFullYear(),
        now.getMonth() + 1
      );
      setPersonalMonthHistory(data.records || []);
    } catch (err) {
      console.error('Error loading personal monthly calendar:', err);
    }
  }, [user?.id]);

  const loadMyHistory = useCallback(async () => {
    setIsLoadingHistory(true);
    try {
      const data = await attendanceServices.getEmployeeHistory(
        undefined,
        historyYear,
        historyMonth,
        historyDays
      );
      setMyHistory(data.records || []);
    } catch (err: any) {
      console.error('Error loading history:', err);
      toast.error(err.response?.data?.message || 'Lỗi khi tải lịch sử chấm công');
    } finally {
      setIsLoadingHistory(false);
    }
  }, [historyYear, historyMonth, historyDays]);

  const loadWarnings = useCallback(async () => {
    if (!isManager) return;
    setIsLoadingWarnings(true);
    try {
      const res = await api.get('/attendance/warnings');
      setWarnings(res.data.warnings || []);
    } catch (err) {
      console.error('Error loading warnings:', err);
    } finally {
      setIsLoadingWarnings(false);
    }
  }, [isManager]);

  useEffect(() => {
    loadMyHistory();
  }, [loadMyHistory]);

  useEffect(() => {
    loadPersonalMonthHistory();
  }, [loadPersonalMonthHistory]);

  // Load warnings nếu là Quản lý/Admin
  useEffect(() => {
    if (isManager) {
      loadWarnings();
    }
  }, [isManager, loadWarnings]);

  // Tự động đồng bộ lại lịch cá nhân, lịch sử & danh sách cảnh báo khi giải trình hoặc nghỉ phép được duyệt
  useEffect(() => {
    const handleSync = () => {
      loadTodayAttendance();
      loadPersonalMonthHistory();
      loadMyHistory();
      if (isManager) loadWarnings();
    };
    window.addEventListener('hrms_explanation_updated', handleSync);
    window.addEventListener('hrms_leave_updated', handleSync);
    return () => {
      window.removeEventListener('hrms_explanation_updated', handleSync);
      window.removeEventListener('hrms_leave_updated', handleSync);
    };
  }, [loadTodayAttendance, loadPersonalMonthHistory, loadMyHistory, loadWarnings, isManager]);

  const handleSendWarning = async (employeeId: number) => {
    try {
      toast.loading('Đang gửi cảnh báo...', { id: `warn-${employeeId}` });
      await api.post(`/attendance/send-warning/${employeeId}`);
      toast.success('Đã gửi cảnh báo thành công', { id: `warn-${employeeId}` });
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi gửi cảnh báo', {
        id: `warn-${employeeId}`,
      });
    }
  };

  const filteredHistory = useMemo(
    () =>
      myHistory.filter(
        (item: any) =>
          !searchEmployee ||
          item.employee?.fullName?.toLowerCase().includes(searchEmployee.toLowerCase()) ||
          item.employee?.code?.toLowerCase().includes(searchEmployee.toLowerCase())
      ),
    [myHistory, searchEmployee]
  );

  const historyStats = useMemo(() => {
    let present = 0;
    let late = 0;
    let leave = 0;
    for (const r of filteredHistory) {
      if (r.status === 'Present') present++;
      else if (r.status === 'Late') late++;
      else if (r.status === 'Leave') leave++;
    }
    return { total: filteredHistory.length, present, late, leave };
  }, [filteredHistory]);

  const handleExportExcel = () => {
    if (filteredHistory.length === 0) {
      toast.error('Không có dữ liệu để xuất');
      return;
    }

    const headers = [
      'Ngày',
      'Mã Nhân Viên',
      'Tên Nhân Viên',
      'Phòng Ban',
      'Giờ Vào',
      'Giờ Ra',
      'Trạng Thái',
    ];

    const rows = filteredHistory.map((item: any) => {
      const date = new Date(item.date).toLocaleDateString('vi-VN');
      const code = item.employee?.code || '';
      const name = item.employee?.fullName || '';
      const dept = item.employee?.department || '';
      const checkIn = item.checkInTime
        ? new Date(item.checkInTime).toLocaleTimeString('vi-VN')
        : '';
      const checkOut = item.checkOutTime
        ? new Date(item.checkOutTime).toLocaleTimeString('vi-VN')
        : '';

      let status = item.status;
      if (status === 'Present') status = 'Đúng giờ';
      else if (status === 'Late') status = 'Đi trễ';

      return [date, code, `"${name}"`, dept, checkIn, checkOut, status].join(',');
    });

    const csvContent =
      'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Lich_Su_Cham_Cong_Thang${historyMonth}_${historyYear}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    toast.success('Xuất dữ liệu thành công');
  };

  const handleStartScan = (mode: 'checkin' | 'checkout') => {
    setScanMode(mode);
    setIsScanning(true);
    startVideo();

    if (!shouldUseGps) {
      setCurrentLocation(null);
      gpsPromiseRef.current = Promise.resolve(null);
      return;
    }

    if (navigator.geolocation) {
      gpsPromiseRef.current = new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (position) => {
            const loc = { lat: position.coords.latitude, lng: position.coords.longitude };
            setCurrentLocation(loc);
            resolve(loc);
          },
          (geoErr) => {
            console.warn('[GPS] Không lấy được vị trí:', geoErr);
            setCurrentLocation(null);
            resolve(null);
          },
          {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 10000,
          }
        );
      });
    } else {
      setCurrentLocation(null);
      gpsPromiseRef.current = Promise.resolve(null);
    }
  };

  const handleCancelScan = () => {
    setIsScanning(false);
    setIsProcessing(false);
    setLivenessStatus('idle');
    stopVideo();
  };

  const handleFaceCheckIn = async () => {
    if (!isModelsLoaded) {
      toast.error('Đang tải mô hình AI, vui lòng đợi');
      return;
    }

    setIsProcessing(true);

    try {
      const gpsRequiredNow =
        useSettingsStore.getState().settings.REQUIRE_GPS_ATTENDANCE !== 'false' &&
        !isUserExemptGps;
      let latitude: number | undefined = gpsRequiredNow ? currentLocation?.lat : undefined;
      let longitude: number | undefined = gpsRequiredNow ? currentLocation?.lng : undefined;

      if (gpsRequiredNow && (!latitude || !longitude)) {
        if (gpsPromiseRef.current) {
          const loc = await gpsPromiseRef.current;
          if (loc) {
            latitude = loc.lat;
            longitude = loc.lng;
          }
        }
      }

      const result = await extractFaceVector();

      if (!result) {
        toast.error('Không nhận diện được khuôn mặt. Hãy đưa mặt vào gần hơn và thử lại.');
        setIsProcessing(false);
        return;
      }

      const { vector, image } = result;

      // Bước 1: Xác minh Vector khuôn mặt
      let verifyToken = '';
      try {
        const verifyRes = await attendanceServices.verifyFace(vector);
        verifyToken = verifyRes.verifyToken;
      } catch (err: any) {
        toast.error(
          err.response?.data?.message || 'Khuôn mặt không khớp với dữ liệu đã đăng ký!'
        );
        setIsProcessing(false);
        return;
      }

      // Bước 2: Thử thách người thật 2 bước (Xoay đầu + Biến đổi cơ mặt) chống ảnh tĩnh 2D
      const challengeSequence = createLivenessSequence();
      for (let idx = 0; idx < challengeSequence.length; idx++) {
        const challenge = challengeSequence[idx];
        setLivenessStatus(challenge);
        toast.info(
          `Xác thực ${idx + 1}/${challengeSequence.length}: ${LIVENESS_INSTRUCTIONS[challenge]}`,
          { duration: 5000 }
        );

        const passed = await verifyLivenessDynamic(challenge, 12000);
        if (!passed) {
          setLivenessStatus('idle');
          toast.error('Không vượt qua xác thực người thật. Chấm công thất bại.');
          setIsProcessing(false);
          return;
        }
      }
      setLivenessStatus('idle');

      // Bước 3: Hoàn thành chấm công
      if (scanMode === 'checkin') {
        const data = await attendanceServices.checkIn(verifyToken, image, latitude, longitude);
        toast.success(
          data.message,
          `Thời gian: ${new Date(data.attendance.checkInTime).toLocaleTimeString('vi-VN')}`
        );
        setTodayRecord(data.attendance);
      } else {
        const data = await attendanceServices.checkOut(verifyToken, image, latitude, longitude);
        toast.success(
          data.message,
          `Thời gian: ${new Date(data.attendance.checkOutTime).toLocaleTimeString('vi-VN')}`
        );
        setTodayRecord(data.attendance);
      }
      setIsScanning(false);
      stopVideo();
      loadPersonalMonthHistory();
      loadMyHistory();
      if (isManager) loadWarnings();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Chấm công thất bại');
    } finally {
      setIsProcessing(false);
    }
  };

  const hasCheckedIn = todayRecord?.checkInTime != null;
  const hasCheckedOut = todayRecord?.checkOutTime != null;

  // Tính tổng thời gian làm việc hôm nay & tiến độ so với ca 8 tiếng
  const workProgress = useMemo(() => {
    if (!todayRecord?.checkInTime) {
      return { text: 'Chưa chấm', percent: 0, active: false };
    }
    const endMs = todayRecord.checkOutTime
      ? new Date(todayRecord.checkOutTime).getTime()
      : time.getTime();
    const diff = Math.max(0, endMs - new Date(todayRecord.checkInTime).getTime());
    const h = Math.floor(diff / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const percent = Math.min(100, Math.round((diff / (8 * 3600000)) * 100));
    return {
      text: todayRecord.checkOutTime ? `${h}h ${m}m` : `${h}h ${m}m`,
      percent,
      active: !todayRecord.checkOutTime,
    };
  }, [todayRecord, time]);

  // ===================== FACE SCANNER UI =====================
  const renderFaceScanner = () => (
    <div className="flex flex-col items-center gap-5 animate-fade-in w-full">
      {/* Video preview */}
      <div className="relative p-1.5 rounded-full bg-gradient-to-tr from-brand-500 via-indigo-500 to-emerald-400 shadow-lg shadow-brand-500/25">
        <div className="relative w-52 h-52 sm:w-60 sm:h-60 bg-slate-950 rounded-full overflow-hidden ring-4 ring-surface">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="absolute inset-0 w-full h-full object-cover transform scale-x-[-1]"
          />
          {isModelsLoaded && (
            <div
              className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-brand-400 to-transparent shadow-[0_0_16px_4px_rgba(99,102,241,0.85)]"
              style={{ animation: 'scan 2.2s ease-in-out infinite' }}
            />
          )}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <ScanFace className="w-20 h-20 text-white/25" />
          </div>
        </div>
      </div>

      {/* Status message */}
      <div className="text-center max-w-sm w-full">
        {!isModelsLoaded ? (
          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-amber-500/12 text-amber-600 dark:text-amber-400 text-xs font-semibold">
            <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
            Đang tải mô hình nhận diện AI...
          </div>
        ) : !isVideoReady ? (
          <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-amber-500/12 text-amber-600 dark:text-amber-400 text-xs font-semibold">
            <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
            Đang khởi tạo Camera...
          </div>
        ) : livenessStatus !== 'idle' ? (
          <div className="bg-brand-500/12 border border-brand-500/30 rounded-2xl px-4 py-3 shadow-sm animate-pulse">
            <p className="text-sm text-brand-600 dark:text-brand-400 font-bold flex items-center justify-center gap-2">
              {livenessStatus === 'turn_left' && <ArrowLeft className="w-4 h-4" />}
              {livenessStatus === 'turn_right' && <ArrowRight className="w-4 h-4" />}
              {livenessStatus === 'look_up' && <ArrowUp className="w-4 h-4" />}
              {livenessStatus === 'blink' && <Eye className="w-4 h-4" />}
              {(livenessStatus === 'smile' || livenessStatus === 'open_mouth') && (
                <Smile className="w-4 h-4" />
              )}
              {LIVENESS_INSTRUCTIONS[livenessStatus]}
            </p>
          </div>
        ) : (
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 text-xs font-semibold">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
            Đã sẵn sàng. Đưa khuôn mặt vào chính giữa khung hình.
          </div>
        )}
      </div>

      {/* Action buttons */}
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={handleCancelScan}
          disabled={livenessStatus !== 'idle' && isProcessing}
          className="h-10 px-4 rounded-xl bg-surface-alt hover:bg-border/60 text-text-sec hover:text-text-primary text-xs font-semibold transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <X className="w-4 h-4" /> Hủy
        </button>
        <Button
          size="sm"
          variant="primary"
          className={`h-10 px-5 rounded-xl text-xs font-semibold shadow-md ${
            scanMode === 'checkin'
              ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-500/20'
              : 'bg-orange-500 hover:bg-orange-600 shadow-orange-500/20'
          }`}
          onClick={handleFaceCheckIn}
          disabled={!isModelsLoaded || !isVideoReady || isProcessing}
          isLoading={isProcessing}
        >
          {scanMode === 'checkin' ? (
            <>
              <Clock className="w-4 h-4 mr-1.5" /> Xác nhận Check-in
            </>
          ) : (
            <>
              <LogOut className="w-4 h-4 mr-1.5" /> Xác nhận Check-out
            </>
          )}
        </Button>
      </div>

      <style>{`
        @keyframes scan {
          0% { transform: translateY(0); }
          50% { transform: translateY(236px); }
          100% { transform: translateY(0); }
        }
      `}</style>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-md shadow-brand-500/20 shrink-0">
            <ScanFace className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-text-primary tracking-tight">Chấm công</h1>
            <p className="text-xs text-text-muted mt-0.5">
              Nhận diện khuôn mặt AI, theo dõi ca làm việc và quản lý lịch sử chấm công
            </p>
          </div>
        </div>

        {/* Live Mode & Shift Pills */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface border border-border text-xs font-medium text-text-sec">
            <Clock className="w-3.5 h-3.5 text-brand-500" />
            <span>
              Ca làm:{' '}
              <strong className="text-text-primary font-semibold">
                {settings.WORK_START_TIME || '08:30'} – {settings.WORK_END_TIME || '17:30'}
              </strong>
            </span>
          </div>
          <div
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border ${
              shouldUseGps
                ? 'bg-brand-500/10 border-brand-500/20 text-brand-600 dark:text-brand-400'
                : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {shouldUseGps ? <MapPin className="w-3.5 h-3.5" /> : <Laptop className="w-3.5 h-3.5" />}
            <span>{shouldUseGps ? 'Chấm công GPS văn phòng' : 'Chế độ Remote'}</span>
          </div>
        </div>
      </div>

      {/* Segmented Pill Navigation Tabs */}
      <div className="inline-flex p-1 bg-surface-alt border border-border/80 rounded-2xl gap-1 flex-wrap">
        <button
          type="button"
          onClick={() => setActiveTab('personal')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all inline-flex items-center gap-2 ${
            activeTab === 'personal'
              ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
              : 'text-text-sec hover:text-text-primary'
          }`}
        >
          <ScanFace className="w-3.5 h-3.5" />
          Chấm công của tôi
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('admin')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all inline-flex items-center gap-2 ${
            activeTab === 'admin'
              ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
              : 'text-text-sec hover:text-text-primary'
          }`}
        >
          <CalendarDays className="w-3.5 h-3.5" />
          {isManager
            ? isAdmin
              ? 'Quản lý chấm công (Admin)'
              : 'Quản lý chấm công (Phòng ban)'
            : 'Lịch sử chấm công'}
        </button>

        {isManager && (
          <button
            type="button"
            onClick={() => setActiveTab('warnings')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all inline-flex items-center gap-2 ${
              activeTab === 'warnings'
                ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
                : 'text-text-sec hover:text-text-primary'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Cảnh báo vi phạm
            {warnings.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-red-500 text-white leading-none">
                {warnings.length}
              </span>
            )}
          </button>
        )}
      </div>

      {/* ===================== TAB 1: CHẤM CÔNG CỦA TÔI ===================== */}
      {activeTab === 'personal' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 animate-fade-in">
          {/* Left Hero Check-in / Scanner Card */}
          <div className="lg:col-span-7 bg-surface rounded-2xl border border-border shadow-sm p-6 sm:p-8 flex flex-col items-center justify-center relative overflow-hidden min-h-[420px]">
            {/* Subtle Ambient Glow */}
            <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-44 rounded-full bg-brand-500/10 blur-3xl" />

            {/* Clock & Date */}
            <div className="relative text-center mb-7">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-alt border border-border/70 text-[11px] font-semibold text-text-sec mb-3">
                <Sparkles className="w-3 h-3 text-brand-500" />
                {time.toLocaleDateString('vi-VN', {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })}
              </div>
              <h2 className="text-4xl sm:text-5xl font-mono font-bold tracking-tight tabular-nums bg-gradient-to-r from-brand-600 via-indigo-600 to-brand-500 dark:from-brand-400 dark:via-indigo-300 dark:to-brand-400 bg-clip-text text-transparent">
                {time.toLocaleTimeString('vi-VN')}
              </h2>
            </div>

            {isLoadingToday ? (
              <div className="flex items-center gap-2.5 text-sm text-text-muted py-8">
                <div className="w-5 h-5 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
                Đang tải trạng thái hôm nay...
              </div>
            ) : isScanning ? (
              renderFaceScanner()
            ) : hasCheckedIn && hasCheckedOut ? (
              <div className="flex flex-col items-center gap-4 w-full max-w-sm text-center">
                <div className="w-16 h-16 rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/20 flex items-center justify-center">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-text-primary">
                    Đã hoàn tất chấm công hôm nay
                  </h3>
                  <p className="text-xs text-text-muted mt-1">
                    Chúc bạn nghỉ ngơi vui vẻ sau một ngày làm việc hiệu quả!
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 w-full">
                  <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/20 p-3">
                    <p className="text-[11px] text-text-muted font-medium">Check-in</p>
                    <p className="font-mono font-bold text-sm text-emerald-600 dark:text-emerald-400 mt-0.5">
                      {new Date(todayRecord!.checkInTime!).toLocaleTimeString('vi-VN')}
                    </p>
                  </div>
                  <div className="rounded-xl bg-orange-500/10 border border-orange-500/20 p-3">
                    <p className="text-[11px] text-text-muted font-medium">Check-out</p>
                    <p className="font-mono font-bold text-sm text-orange-600 dark:text-orange-400 mt-0.5">
                      {new Date(todayRecord!.checkOutTime!).toLocaleTimeString('vi-VN')}
                    </p>
                  </div>
                </div>

                <Badge variant={todayRecord!.status === 'Present' ? 'active' : 'danger'}>
                  {todayRecord!.status === 'Present' ? 'Đúng giờ' : 'Đi trễ'}
                </Badge>
              </div>
            ) : hasCheckedIn ? (
              <div className="flex flex-col items-center gap-4 w-full max-w-sm text-center">
                <div className="w-16 h-16 rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/20 flex items-center justify-center">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-text-primary">
                    Đã chấm công vào lúc{' '}
                    <span className="font-mono text-emerald-600 dark:text-emerald-400">
                      {new Date(todayRecord!.checkInTime!).toLocaleTimeString('vi-VN')}
                    </span>
                  </h3>
                  <div className="mt-2">
                    <Badge variant={todayRecord!.status === 'Present' ? 'active' : 'danger'}>
                      {todayRecord!.status === 'Present' ? 'Đúng giờ' : 'Đi trễ'}
                    </Badge>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleStartScan('checkout')}
                  disabled={isGettingGPS}
                  className="mt-2 w-full h-11 px-5 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white text-sm font-semibold shadow-md shadow-orange-500/25 transition-all inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <LogOut className="w-4 h-4" />
                  Chấm công ra (Check-out)
                </button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-4 w-full max-w-xs text-center">
                <div className="w-16 h-16 rounded-2xl bg-brand-500/10 text-brand-600 dark:text-brand-400 ring-1 ring-brand-500/20 flex items-center justify-center">
                  <ScanFace className="w-8 h-8" />
                </div>
                <p className="text-xs text-text-muted leading-relaxed">
                  Sử dụng Face ID để xác thực nhanh khuôn mặt và ghi nhận thời gian vào ca.
                </p>
                <button
                  type="button"
                  onClick={() => handleStartScan('checkin')}
                  disabled={isGettingGPS}
                  className="w-full h-12 px-6 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-700 hover:to-indigo-700 text-white text-sm font-semibold shadow-lg shadow-brand-500/25 transition-all inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Clock className="w-4 h-4" />
                  Chấm công vào ngay
                </button>
              </div>
            )}
          </div>

          {/* Right Info Cards Column */}
          <div className="lg:col-span-5 flex flex-col gap-4">
            {/* Card 1: Thống kê hôm nay */}
            <div className="bg-surface rounded-2xl border border-border shadow-sm p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                    <TrendingUp className="w-4 h-4" />
                  </div>
                  <span className="font-bold text-sm text-text-primary">Thống kê hôm nay</span>
                </div>
                {todayRecord && (
                  <Badge variant={todayRecord.status === 'Present' ? 'active' : 'danger'}>
                    {todayRecord.status === 'Present'
                      ? 'Đúng giờ'
                      : todayRecord.status === 'Late'
                      ? 'Đi trễ'
                      : todayRecord.status}
                  </Badge>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/15 p-3">
                  <p className="text-[11px] font-medium text-text-muted">Check-in</p>
                  <p className="font-mono font-bold text-base text-emerald-600 dark:text-emerald-400 mt-1">
                    {todayRecord?.checkInTime
                      ? new Date(todayRecord.checkInTime).toLocaleTimeString('vi-VN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '—:——'}
                  </p>
                </div>
                <div className="rounded-xl bg-orange-500/10 border border-orange-500/15 p-3">
                  <p className="text-[11px] font-medium text-text-muted">Check-out</p>
                  <p className="font-mono font-bold text-base text-orange-600 dark:text-orange-400 mt-1">
                    {todayRecord?.checkOutTime
                      ? new Date(todayRecord.checkOutTime).toLocaleTimeString('vi-VN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '—:——'}
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-surface-alt/70 border border-border/60 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-text-muted font-medium">Tổng thời gian làm việc</span>
                  <span className="font-mono font-bold text-brand-600 dark:text-brand-400">
                    {workProgress.text}
                    {workProgress.active && ' · đang tính'}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-border/60 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-brand-500 to-indigo-500 transition-all duration-500"
                    style={{ width: `${workProgress.percent}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Card 2: Mini Calendar */}
            <div className="bg-surface rounded-2xl border border-border shadow-sm p-5">
              <div className="flex items-center justify-between mb-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                    <CalendarDays className="w-4 h-4" />
                  </div>
                  <span className="font-bold text-sm text-text-primary">
                    Lịch tháng {new Date().getMonth() + 1}/{new Date().getFullYear()}
                  </span>
                </div>
              </div>
              <MiniAttendanceCalendar records={personalMonthHistory} />
            </div>

            {/* Card 3: GPS / Remote Status */}
            <div className="bg-surface rounded-2xl border border-border shadow-sm p-5">
              <div className="flex items-center gap-2.5 mb-3">
                <div
                  className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                    shouldUseGps
                      ? 'bg-brand-500/12 text-brand-600 dark:text-brand-400'
                      : 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {shouldUseGps ? <MapPin className="w-4 h-4" /> : <Laptop className="w-4 h-4" />}
                </div>
                <span className="font-bold text-sm text-text-primary">
                  {shouldUseGps ? 'Trạng thái Vị trí (GPS)' : 'Chế độ Chấm công Remote'}
                </span>
              </div>

              {!shouldUseGps ? (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400 font-semibold">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse inline-block" />
                    Đang cho phép Check-in & Check-out từ xa (Remote)
                  </div>
                  <p className="text-xs text-text-sec bg-emerald-500/8 border border-emerald-500/20 rounded-xl p-3 leading-relaxed">
                    {!isGlobalGpsRequired
                      ? 'Quản trị viên đã tắt yêu cầu định vị GPS văn phòng. Bạn có thể Check-in và Check-out trực tiếp bằng Face ID ở bất kỳ đâu.'
                      : 'Tài khoản của bạn được cấp quyền chấm công từ xa (Remote), không cần bật định vị GPS khi Check-in và Check-out.'}
                  </p>
                </div>
              ) : isGettingGPS ? (
                <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400 font-medium animate-pulse">
                  <div className="w-4 h-4 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                  Đang xác định vị trí GPS...
                </div>
              ) : currentLocation ? (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400 font-semibold">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse inline-block" />
                    GPS đã kết nối
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                    <div className="bg-surface-alt/70 border border-border/60 rounded-xl px-3 py-2">
                      <span className="text-[10px] text-text-muted block">Vĩ độ (Lat)</span>
                      <span className="text-text-primary font-semibold">
                        {currentLocation.lat.toFixed(6)}
                      </span>
                    </div>
                    <div className="bg-surface-alt/70 border border-border/60 rounded-xl px-3 py-2">
                      <span className="text-[10px] text-text-muted block">Kinh độ (Lng)</span>
                      <span className="text-text-primary font-semibold">
                        {currentLocation.lng.toFixed(6)}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs text-text-muted">
                    <span className="w-2 h-2 rounded-full bg-text-muted/50 inline-block" />
                    Chưa lấy tọa độ vị trí
                  </div>
                  <button
                    type="button"
                    className="w-full h-9 px-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5"
                    onClick={() => {
                      if (!navigator.geolocation) {
                        toast.error('Trình duyệt không hỗ trợ GPS!');
                        return;
                      }
                      setIsGettingGPS(true);
                      toast.loading('Đang lấy vị trí...', { id: 'gps-manual' });
                      navigator.geolocation.getCurrentPosition(
                        (pos) => {
                          setIsGettingGPS(false);
                          toast.dismiss('gps-manual');
                          setCurrentLocation({
                            lat: pos.coords.latitude,
                            lng: pos.coords.longitude,
                          });
                          toast.success('Đã xác định vị trí thành công!');
                        },
                        (err) => {
                          setIsGettingGPS(false);
                          toast.dismiss('gps-manual');
                          if (err.code === err.PERMISSION_DENIED) {
                            toast.error(
                              'Bạn đã từ chối quyền GPS. Vui lòng bật lại trong cài đặt trình duyệt.'
                            );
                          } else {
                            toast.error('Không lấy được vị trí, thử lại.');
                          }
                        },
                        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
                      );
                    }}
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    Cấp quyền & Lấy GPS
                  </button>
                  <p className="text-[11px] text-text-muted text-center">
                    GPS dùng để xác nhận bạn đang ở khu vực văn phòng khi chấm công.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================== TAB 2: QUẢN LÝ / LỊCH SỬ CHẤM CÔNG ===================== */}
      {activeTab === 'admin' && (
        <div className="space-y-5 animate-fade-in">
          {/* Quick KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <div className="bg-surface rounded-2xl border border-border p-4 shadow-xs">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                Tổng bản ghi
              </p>
              <p className="text-2xl font-bold text-text-primary mt-1 tabular-nums">
                {historyStats.total}
              </p>
            </div>
            <div className="bg-surface rounded-2xl border border-border p-4 shadow-xs">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                Đúng giờ
              </p>
              <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                {historyStats.present}
              </p>
            </div>
            <div className="bg-surface rounded-2xl border border-border p-4 shadow-xs">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-red-500">
                Đi trễ
              </p>
              <p className="text-2xl font-bold text-red-500 mt-1 tabular-nums">
                {historyStats.late}
              </p>
            </div>
            <div className="bg-surface rounded-2xl border border-border p-4 shadow-xs">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                Nghỉ phép
              </p>
              <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1 tabular-nums">
                {historyStats.leave}
              </p>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="bg-surface rounded-2xl border border-border shadow-sm p-5">
            <div className="flex flex-wrap gap-3.5 items-end">
              {isManager && (
                <div className="space-y-1.5 flex-1 min-w-[200px]">
                  <label className="text-xs font-semibold text-text-sec">
                    Tìm nhân viên (Tên / Mã)
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      placeholder="Nhập tên hoặc mã nhân viên..."
                      value={searchEmployee}
                      onChange={(e) => setSearchEmployee(e.target.value)}
                      className="w-full h-10 pl-9 pr-8 rounded-xl border border-border bg-surface-alt/60 focus:bg-surface text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-all"
                    />
                    {searchEmployee && (
                      <button
                        type="button"
                        onClick={() => setSearchEmployee('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-1.5 w-28">
                <label className="text-xs font-semibold text-text-sec">Năm</label>
                <select
                  value={historyYear}
                  onChange={(e) => setHistoryYear(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-border bg-surface-alt/60 focus:bg-surface text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
                >
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5 w-32">
                <label className="text-xs font-semibold text-text-sec">Tháng</label>
                <select
                  value={historyMonth}
                  onChange={(e) => setHistoryMonth(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-border bg-surface-alt/60 focus:bg-surface text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
                >
                  {months.map((m) => (
                    <option key={m} value={m}>
                      Tháng {m}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5 flex-1 min-w-[180px]">
                <label className="text-xs font-semibold text-text-sec">
                  Lọc ngày cụ thể (VD: 1, 15, 30)
                </label>
                <input
                  type="text"
                  placeholder="Cách nhau bằng dấu phẩy..."
                  value={historyDays}
                  onChange={(e) => setHistoryDays(e.target.value)}
                  onBlur={loadMyHistory}
                  onKeyDown={(e) => e.key === 'Enter' && loadMyHistory()}
                  className="w-full h-10 px-3.5 rounded-xl border border-border bg-surface-alt/60 focus:bg-surface text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-all"
                />
              </div>

              <div className="flex gap-2">
                <Button
                  variant="primary"
                  onClick={loadMyHistory}
                  isLoading={isLoadingHistory}
                  className="h-10 rounded-xl text-xs font-semibold"
                >
                  <Search className="w-3.5 h-3.5 mr-1.5" />
                  Tra cứu
                </Button>
                <Button
                  variant="outline"
                  onClick={handleExportExcel}
                  className="h-10 rounded-xl text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5 mr-1.5" />
                  Xuất Excel
                </Button>
              </div>
            </div>
          </div>

          {/* Results Card */}
          <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden">
            <div className="flex flex-wrap justify-between items-center gap-3 px-5 py-4 border-b border-border/80 bg-surface-alt/35">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-text-primary">
                  Chi tiết chấm công tháng {historyMonth}/{historyYear}
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-brand-500/12 text-brand-600 dark:text-brand-400">
                  {filteredHistory.length}
                </span>
              </div>

              <div className="inline-flex p-1 bg-surface-alt border border-border/80 rounded-xl gap-1">
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${
                    viewMode === 'table'
                      ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
                      : 'text-text-sec hover:text-text-primary'
                  }`}
                >
                  <TableIcon className="w-3.5 h-3.5" /> Dạng bảng
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('calendar')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${
                    viewMode === 'calendar'
                      ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
                      : 'text-text-sec hover:text-text-primary'
                  }`}
                >
                  <CalendarIcon className="w-3.5 h-3.5" /> Dạng lịch
                </button>
              </div>
            </div>

            {isLoadingHistory ? (
              <div className="p-10 text-center text-sm text-text-muted flex items-center justify-center gap-2">
                <div className="w-4 h-4 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
                Đang tải dữ liệu...
              </div>
            ) : filteredHistory.length === 0 ? (
              <div className="p-12 text-center">
                <div className="w-12 h-12 rounded-2xl bg-surface-alt border border-border/70 flex items-center justify-center mx-auto mb-3 text-text-muted">
                  <CalendarDays className="w-5 h-5" />
                </div>
                <p className="text-sm font-semibold text-text-primary">
                  Không có dữ liệu chấm công
                </p>
                <p className="text-xs text-text-muted mt-1">
                  Thử thay đổi bộ lọc tháng, năm hoặc từ khóa tìm kiếm.
                </p>
              </div>
            ) : viewMode === 'calendar' ? (
              <div className="p-5">
                {!searchEmployee.trim() && isManager ? (
                  <div className="text-center py-12 flex flex-col items-center">
                    <div className="w-14 h-14 bg-brand-500/12 text-brand-600 dark:text-brand-400 rounded-2xl flex items-center justify-center mb-3.5">
                      <Search className="w-6 h-6" />
                    </div>
                    <h3 className="text-base font-bold text-text-primary mb-1.5">
                      Vui lòng tìm kiếm nhân viên
                    </h3>
                    <p className="text-xs text-text-sec max-w-md leading-relaxed">
                      Chế độ Dạng Lịch hiển thị khi bạn nhập Tên hoặc Mã nhân viên cụ thể ở ô tìm
                      kiếm phía trên.
                    </p>
                  </div>
                ) : (
                  <>
                    {filteredHistory.length > 0 && isManager && (
                      <div className="mb-4 text-sm text-text-sec">
                        <span className="font-bold text-brand-600 dark:text-brand-400">
                          Đang xem lịch của:{' '}
                        </span>
                        <span className="font-semibold text-text-primary">
                          {filteredHistory[0].employee?.fullName || '—'}
                        </span>
                        <span className="text-text-muted ml-1">
                          ({filteredHistory[0].employee?.code || '—'})
                        </span>
                      </div>
                    )}
                    <AttendanceCalendar
                      year={historyYear}
                      month={historyMonth}
                      records={filteredHistory}
                    />
                  </>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table
                  columns={[
                    {
                      accessor: 'date',
                      label: 'Ngày',
                      render: (item) => (
                        <span className="font-medium">
                          {new Date(item.date).toLocaleDateString('vi-VN')}
                        </span>
                      ),
                    },
                    {
                      accessor: 'employee',
                      label: 'Nhân viên',
                      render: (item) => (
                        <span className="font-medium">
                          {item.employee?.fullName || '—'}{' '}
                          <span className="text-text-muted text-xs">
                            ({item.employee?.code || '—'})
                          </span>
                        </span>
                      ),
                    },
                    {
                      accessor: 'department',
                      label: 'Phòng ban',
                      render: (item) => <span>{item.employee?.department || '—'}</span>,
                    },
                    {
                      accessor: 'checkInTime',
                      label: 'Giờ vào',
                      render: (item) => (
                        <span className="font-mono text-xs">
                          {item.checkInTime
                            ? new Date(item.checkInTime).toLocaleTimeString('vi-VN')
                            : '—'}
                        </span>
                      ),
                    },
                    {
                      accessor: 'checkOutTime',
                      label: 'Giờ ra',
                      render: (item) => (
                        <span className="font-mono text-xs">
                          {item.checkOutTime
                            ? new Date(item.checkOutTime).toLocaleTimeString('vi-VN')
                            : '—'}
                        </span>
                      ),
                    },
                    {
                      accessor: 'status',
                      label: 'Trạng thái',
                      render: (item: any) => {
                        const todayIso = new Date().toLocaleDateString('en-CA');
                        const itemDateStr = String(item.date || '').slice(0, 10);
                        const isPastMissingOut = Boolean(
                          item.checkInTime && !item.checkOutTime && itemDateStr < todayIso
                        );
                        if (isPastMissingOut) {
                          return <Badge variant="pending">Thiếu giờ ra</Badge>;
                        }
                        return (
                          <Badge
                            variant={
                              item.status === 'Present'
                                ? 'active'
                                : item.status === 'Leave'
                                ? 'default'
                                : 'danger'
                            }
                          >
                            {item.status === 'Present'
                              ? 'Đúng giờ'
                              : item.status === 'Late'
                              ? 'Đi trễ'
                              : item.status === 'Leave'
                              ? 'Nghỉ phép'
                              : item.status}
                          </Badge>
                        );
                      },
                    },
                    {
                      accessor: 'actions',
                      label: 'Giải trình',
                      render: (item: any) => {
                        const isVirtual =
                          String(item.id || '').startsWith('leave-') ||
                          String(item.id || '').startsWith('exp-');
                        if (isVirtual || item.explanationStatus === 'Approved') {
                          return item.explanationStatus === 'Approved' ? (
                            <Badge variant="active">Đã duyệt giải trình</Badge>
                          ) : (
                            <span className="text-xs text-text-muted">—</span>
                          );
                        }

                        const todayIso = new Date().toLocaleDateString('en-CA');
                        const itemDateStr = String(item.date || '').slice(0, 10);
                        const needsExplanation =
                          item.status === 'Late' ||
                          item.status === 'Absent' ||
                          (item.checkInTime && !item.checkOutTime && itemDateStr < todayIso);

                        if (!needsExplanation) {
                          return <span className="text-xs text-text-muted">—</span>;
                        }

                        if (
                          item.explanationStatus &&
                          ['Pending', 'Pending_Manager', 'Pending_HR', 'Pending_Admin'].includes(
                            item.explanationStatus
                          )
                        ) {
                          return <Badge variant="pending">Đang chờ duyệt</Badge>;
                        }

                        const isOwnRecord =
                          String(item.employeeId || item.employee?.id) === String(user?.id);
                        if (isOwnRecord) {
                          return (
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => navigate(`/explanation/${item.id}`)}
                            >
                              <FileText className="w-3.5 h-3.5 mr-1" />{' '}
                              {item.explanationStatus === 'Rejected' ? 'Từ chối • Gửi lại' : 'Gửi giải trình'}
                            </Button>
                          );
                        }
                        if (isManager) {
                          return (
                            <Button
                              size="xs"
                              variant="ghost"
                              className="text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-950/30"
                              onClick={async () => {
                                try {
                                  await api.post(`/attendance/${item.id}/request-explanation`);
                                  toast.success(
                                    'Đã gửi email yêu cầu nhân viên nộp giải trình'
                                  );
                                } catch (err: any) {
                                  toast.error(
                                    err?.response?.data?.message ||
                                      'Không thể gửi yêu cầu giải trình'
                                  );
                                }
                              }}
                            >
                              <Mail className="w-3.5 h-3.5 mr-1" /> Yêu cầu giải trình
                            </Button>
                          );
                        }
                        return <span className="text-xs text-text-muted">—</span>;
                      },
                    },
                  ]}
                  data={filteredHistory}
                  pagination
                  pageSize={10}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================== TAB 3: CẢNH BÁO VI PHẠM ===================== */}
      {activeTab === 'warnings' && isManager && (
        <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden animate-fade-in">
          <div className="px-5 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-red-500/12 text-red-500 flex items-center justify-center">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-text-primary">
                  Cảnh báo vi phạm tháng {new Date().getMonth() + 1}/{new Date().getFullYear()}
                </h2>
                <p className="text-[11px] text-text-muted">
                  Danh sách nhân viên vượt ngưỡng đi trễ, vắng mặt hoặc quên check-out
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-red-500/12 text-red-600 dark:text-red-400">
              {warnings.length} trường hợp
            </span>
          </div>

          <div className="overflow-x-auto">
            {isLoadingWarnings ? (
              <div className="p-10 text-center text-sm text-text-muted flex items-center justify-center gap-2">
                <div className="w-4 h-4 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
                Đang tải dữ liệu...
              </div>
            ) : warnings.length === 0 ? (
              <div className="p-12 text-center">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto mb-3">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <p className="text-sm font-semibold text-text-primary">
                  Không có nhân viên nào vi phạm trong tháng này
                </p>
                <p className="text-xs text-text-muted mt-1">
                  Toàn bộ nhân sự đều tuân thủ tốt quy định chấm công.
                </p>
              </div>
            ) : (
              <Table
                columns={[
                  {
                    accessor: 'employee',
                    label: 'Nhân viên',
                    render: (item) => (
                      <span className="font-medium">
                        {item.employee?.fullName}{' '}
                        <span className="text-text-muted text-xs">({item.employee?.code})</span>
                      </span>
                    ),
                  },
                  {
                    accessor: 'department',
                    label: 'Phòng ban',
                    render: (item) => <span>{item.employee?.department || '—'}</span>,
                  },
                  {
                    accessor: 'lateCount',
                    label: 'Đi trễ',
                    render: (item) => (
                      <span className={item.lateCount >= 3 ? 'text-orange-500 font-bold' : ''}>
                        {item.lateCount}
                      </span>
                    ),
                  },
                  {
                    accessor: 'absentCount',
                    label: 'Vắng mặt',
                    render: (item) => (
                      <span className={item.absentCount >= 5 ? 'text-red-500 font-bold' : ''}>
                        {item.absentCount}
                      </span>
                    ),
                  },
                  {
                    accessor: 'missingCheckoutCount',
                    label: 'Quên check-out',
                    render: (item) => (
                      <span
                        className={
                          item.missingCheckoutCount >= 3 ? 'text-red-500 font-bold' : ''
                        }
                      >
                        {item.missingCheckoutCount || 0}
                      </span>
                    ),
                  },
                  {
                    accessor: 'status',
                    label: 'Mức độ',
                    render: () => <Badge variant="danger">Vi phạm kỷ luật</Badge>,
                  },
                  {
                    accessor: 'action',
                    label: 'Hành động',
                    render: (item) => (
                      <Button
                        size="xs"
                        variant="outline"
                        className="text-orange-600 dark:text-orange-400 border-orange-500/30 hover:bg-orange-500/10"
                        onClick={() => handleSendWarning(item.employee?.id)}
                      >
                        <Bell className="w-3 h-3 mr-1" />
                        Gửi cảnh báo
                      </Button>
                    ),
                  },
                ]}
                data={warnings}
                pagination
                pageSize={10}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ===================== MINI CALENDAR COMPONENT =====================
function MiniAttendanceCalendar({ records }: { records: AttendanceRecord[] }) {
  const today = new Date();
  const year = today.getFullYear();
  const month = today.getMonth();
  const todayStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const firstDay = new Date(year, month, 1).getDay(); // 0=Sun
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const dayInfoMap = useMemo(() => {
    const map: Record<number, { displayStatus: string; tooltip: string }> = {};
    records.forEach((r) => {
      const dateStr = String(r.date || '').slice(0, 10);
      const [yStr, mStr, dStr] = dateStr.split('-');
      const rYear = Number(yStr);
      const rMonth = Number(mStr) - 1;
      const rDay = Number(dStr);
      if (rYear !== year || rMonth !== month || !rDay) return;

      const isMissingCheckout = Boolean(r.checkInTime && !r.checkOutTime && dateStr < todayStr);
      const displayStatus = isMissingCheckout ? 'Missing_Checkout' : r.status;

      const inStr = r.checkInTime
        ? new Date(r.checkInTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
        : '--:--';
      const outStr = r.checkOutTime
        ? new Date(r.checkOutTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
        : '--:--';
      const label =
        displayStatus === 'Present'
          ? 'Đúng giờ'
          : displayStatus === 'Late'
            ? 'Đi trễ'
            : displayStatus === 'Missing_Checkout'
              ? 'Quên chấm công ra'
              : displayStatus === 'Leave'
                ? 'Nghỉ phép'
                : displayStatus;

      const expSuffix =
        r.explanationStatus &&
        ['Pending', 'Pending_Manager', 'Pending_HR', 'Pending_Admin'].includes(r.explanationStatus)
          ? ' — Đang chờ duyệt giải trình'
          : r.explanationStatus === 'Approved'
            ? ' — Đã duyệt giải trình'
            : '';

      map[rDay] = {
        displayStatus,
        tooltip: `${dateStr}: ${label} (Vào: ${inStr} • Ra: ${outStr})${expSuffix}`,
      };
    });
    return map;
  }, [records, year, month, todayStr]);

  const dayLabels = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

  const cells: (number | null)[] = [
    ...Array(firstDay).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const getColor = (day: number) => {
    if (day === today.getDate()) {
      return 'bg-brand-600 text-white font-bold shadow-sm shadow-brand-500/30';
    }
    const s = dayInfoMap[day]?.displayStatus;
    if (!s) return 'text-text-muted hover:bg-surface-alt';
    if (s === 'Present')
      return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold';
    if (s === 'Late') return 'bg-red-500/15 text-red-600 dark:text-red-400 font-semibold';
    if (s === 'Missing_Checkout')
      return 'bg-orange-500/20 text-orange-600 dark:text-orange-400 font-semibold ring-1 ring-orange-400/50';
    if (s === 'Leave') return 'bg-amber-500/15 text-amber-600 dark:text-amber-400 font-semibold';
    return 'text-text-muted';
  };

  return (
    <div>
      <div className="grid grid-cols-7 mb-1.5">
        {dayLabels.map((l) => (
          <div
            key={l}
            className="text-center text-[11px] text-text-muted font-semibold uppercase py-1"
          >
            {l}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((day, i) => (
          <div
            key={i}
            title={day ? dayInfoMap[day]?.tooltip : undefined}
            className={`text-center text-xs rounded-lg py-1.5 transition-colors ${
              day ? getColor(day) : ''
            }`}
          >
            {day ?? ''}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3.5 mt-3.5 pt-3 border-t border-border/60 text-[11px] text-text-muted flex-wrap">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
          Đúng giờ
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" />
          Đi trễ
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-orange-500 inline-block" />
          Thiếu giờ ra
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" />
          Nghỉ phép
        </span>
      </div>
    </div>
  );
}
