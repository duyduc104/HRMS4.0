import { useState, useEffect } from 'react';
import {
  Save,
  Shield,
  Key,
  ScanFace,
  MessageCircle,
  UserCircle,
  Mail,
  Phone,
  Building2,
  Briefcase,
  Hash,
  CheckCircle2,
  ExternalLink,
  Lock,
} from 'lucide-react';
import { Button } from '../../components/ui/Button/Button';
import { Input } from '../../components/ui/Input/Input';
import { useAuthStore } from '../../stores/useAuthStore';
import { toast } from '../../stores/useToastStore';
import { useFaceRecognition } from '../../hooks/useFaceRecognition';
import api from '../../services/api';

const ROLE_LABELS: Record<string, string> = {
  admin: 'Quản trị viên',
  hr_manager: 'Quản lý Nhân sự',
  department_manager: 'Trưởng phòng',
  team_lead: 'Trưởng nhóm',
  accountant: 'Kế toán',
  employee: 'Nhân viên',
};

function getInitials(name: string) {
  const parts = (name || 'U').trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Profile() {
  const { user, updateUser } = useAuthStore();
  const [isLoading, setIsLoading] = useState(false);
  const [fullName, setFullName] = useState(user?.fullName || user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [phone, setPhone] = useState('');
  const [department, setDepartment] = useState('');
  const [position, setPosition] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');

  useEffect(() => {
    const fetchProfile = async () => {
      try {
        const res = await api.get('/employees/me/profile');
        const data = res.data;
        if (data) {
          setFullName(data.fullName || user?.fullName || user?.name || '');
          setEmail(data.email || user?.email || '');
          setDepartment(data.department || 'Chưa cập nhật');
          setPosition(data.position || 'Nhân viên');
          setEmployeeCode(data.code || `EMP${data.id || user?.id || '001'}`);
          if (data.onboarding?.phone) {
            setPhone(data.onboarding.phone);
          }
        }
      } catch (err) {
        console.error('Lỗi khi tải hồ sơ:', err);
      }
    };
    fetchProfile();
  }, [user]);

  const [isUpdatingFace, setIsUpdatingFace] = useState(false);
  const [faceOtp, setFaceOtp] = useState('');
  const [isFaceOtpSent, setIsFaceOtpSent] = useState(false);
  const [tempFaceVector, setTempFaceVector] = useState<any>(null);
  const { isModelsLoaded, isVideoReady, videoRef, startVideo, stopVideo, extractFaceVector } =
    useFaceRecognition();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otpMethod, setOtpMethod] = useState<'email' | 'telegram'>('email');
  const [otp, setOtp] = useState('');
  const [isOtpSent, setIsOtpSent] = useState(false);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  const handleRequestOtp = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      return toast.error('Vui lòng nhập đủ thông tin mật khẩu');
    }
    if (newPassword !== confirmPassword) {
      return toast.error('Mật khẩu mới không khớp');
    }
    setIsSendingOtp(true);
    try {
      const res = await api.post('/auth/request-otp-update-password', {
        method: otpMethod,
        currentPassword,
      });
      toast.success(res.data.message || 'Đã gửi mã OTP');
      setIsOtpSent(true);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi gửi OTP');
    } finally {
      setIsSendingOtp(false);
    }
  };

  const handleChangePassword = async () => {
    if (!otp) return toast.error('Vui lòng nhập mã OTP');
    setIsChangingPassword(true);
    try {
      const res = await api.post('/auth/update-password', {
        currentPassword,
        newPassword,
        otp,
      });
      toast.success(res.data.message || 'Đổi mật khẩu thành công');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setOtp('');
      setIsOtpSent(false);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi đổi mật khẩu');
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleSave = async () => {
    setIsLoading(true);
    try {
      const res = await api.put('/employees/me/profile', { fullName, email, phone });
      updateUser({ fullName, email });
      toast.success(res.data.message || 'Đã cập nhật hồ sơ cá nhân');
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi khi cập nhật hồ sơ cá nhân');
    } finally {
      setIsLoading(false);
    }
  };

  const displayName = fullName || user?.fullName || user?.name || 'Người dùng';
  const roleLabel = (user?.role && ROLE_LABELS[user.role]) || 'Nhân viên';

  return (
    <div className="space-y-5 pb-8 animate-fade-in">
      {/* Page Header */}
      <div className="flex items-center gap-3.5">
        <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-md shadow-brand-500/20 shrink-0">
          <UserCircle className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-text-primary tracking-tight">Hồ sơ cá nhân</h1>
          <p className="text-xs text-text-muted mt-0.5">
            Quản lý thông tin tài khoản, dữ liệu Face ID, trợ lý Telegram và bảo mật đăng nhập
          </p>
        </div>
      </div>

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Identity Summary Card */}
        <aside className="lg:col-span-4 lg:sticky lg:top-20 space-y-4">
          <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden">
            {/* Cover Banner */}
            <div className="h-24 bg-gradient-to-r from-brand-600 via-indigo-600 to-purple-600 relative">
              <div className="absolute -bottom-8 -right-8 w-32 h-32 rounded-full bg-white/15 blur-2xl pointer-events-none" />
            </div>

            {/* Avatar & Name */}
            <div className="px-5 pb-5">
              <div className="-mt-10 mb-3 flex items-end justify-between">
                <div className="relative">
                  <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-brand-500 to-indigo-600 text-white flex items-center justify-center text-2xl font-bold ring-4 ring-surface shadow-lg">
                    {getInitials(displayName)}
                  </div>
                  <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-emerald-500 ring-2 ring-surface" />
                </div>

                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/20">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  Đang hoạt động
                </span>
              </div>

              <h2 className="text-lg font-bold text-text-primary leading-tight">{displayName}</h2>
              <p className="text-xs font-semibold text-brand-600 dark:text-brand-400 mt-0.5">
                {roleLabel}
              </p>

              {/* Quick Identity Metadata */}
              <div className="mt-5 pt-4 border-t border-border/70 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-text-muted flex items-center gap-2">
                    <Hash className="w-3.5 h-3.5 text-brand-500" /> Mã nhân viên
                  </span>
                  <span className="font-mono font-semibold text-text-primary">
                    {employeeCode || '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-text-muted flex items-center gap-2">
                    <Building2 className="w-3.5 h-3.5 text-brand-500" /> Phòng ban
                  </span>
                  <span className="font-semibold text-text-primary truncate max-w-[160px]">
                    {department || '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-text-muted flex items-center gap-2">
                    <Briefcase className="w-3.5 h-3.5 text-brand-500" /> Chức vụ
                  </span>
                  <span className="font-semibold text-text-primary truncate max-w-[160px]">
                    {position || '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-text-muted flex items-center gap-2">
                    <Mail className="w-3.5 h-3.5 text-brand-500" /> Email
                  </span>
                  <span className="font-medium text-text-primary truncate max-w-[170px]">
                    {email || '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-text-muted flex items-center gap-2">
                    <Phone className="w-3.5 h-3.5 text-brand-500" /> Số điện thoại
                  </span>
                  <span className="font-mono font-medium text-text-primary">
                    {phone || 'Chưa cập nhật'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </aside>

        {/* Right Forms Column */}
        <div className="lg:col-span-8 space-y-5">
          {/* Card 1: Thông tin cơ bản */}
          <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                <UserCircle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-text-primary">Thông tin cơ bản</h3>
                <p className="text-xs text-text-muted">Cập nhật họ tên, email và số điện thoại liên hệ</p>
              </div>
            </div>

            <div className="p-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Họ và tên"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />
                <Input
                  label="Mã nhân viên"
                  value={employeeCode}
                  disabled
                  className="bg-surface-alt opacity-70"
                />
                <Input
                  label="Email công ty"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <Input
                  label="Phòng ban"
                  value={department}
                  disabled
                  className="bg-surface-alt opacity-70"
                />
                <Input
                  label="Chức vụ"
                  value={position}
                  disabled
                  className="bg-surface-alt opacity-70"
                />
                <Input
                  label="Số điện thoại cá nhân"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Nhập số điện thoại..."
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-border bg-surface-alt/30 flex justify-end">
              <Button onClick={handleSave} isLoading={isLoading} className="rounded-xl">
                <Save className="w-4 h-4 mr-1.5" /> Lưu thông tin
              </Button>
            </div>
          </div>

          {/* Card 2: Dữ liệu khuôn mặt (Face ID) */}
          <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                <ScanFace className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-text-primary">Dữ liệu khuôn mặt (Face ID)</h3>
                <p className="text-xs text-text-muted">
                  Dùng để chấm công AI và đăng nhập nhanh không cần mật khẩu
                </p>
              </div>
            </div>

            <div className="p-6">
              {isUpdatingFace ? (
                <div className="flex flex-col items-center py-6 px-4 bg-surface-alt/50 border border-border/70 rounded-2xl">
                  {!isFaceOtpSent ? (
                    <div className="w-full text-center space-y-4">
                      <div>
                        {!isModelsLoaded ? (
                          <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/12 text-amber-600 dark:text-amber-400 text-xs font-semibold">
                            Đang tải mô hình AI...
                          </span>
                        ) : !isVideoReady ? (
                          <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/12 text-amber-600 dark:text-amber-400 text-xs font-semibold animate-pulse">
                            Đang khởi tạo Camera...
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 text-xs font-semibold">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                            Đã sẵn sàng. Đưa khuôn mặt vào chính giữa khung hình.
                          </span>
                        )}
                      </div>

                      <div className="inline-block p-1.5 rounded-full bg-gradient-to-tr from-brand-500 via-indigo-500 to-emerald-400 shadow-lg shadow-brand-500/20">
                        <div className="w-56 h-56 bg-slate-950 rounded-full overflow-hidden ring-4 ring-surface relative">
                          <video
                            ref={videoRef}
                            autoPlay
                            playsInline
                            muted
                            className="absolute inset-0 w-full h-full object-cover transform scale-x-[-1]"
                          />
                          {isModelsLoaded && (
                            <div
                              className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-brand-400 to-transparent shadow-[0_0_15px_3px_rgba(99,102,241,0.85)]"
                              style={{ animation: 'profileScan 2.2s ease-in-out infinite' }}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="w-full max-w-md space-y-4 text-center">
                      <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs font-semibold flex items-center justify-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        Đã ghi nhận khuôn mặt! Nhập mã OTP vừa gửi qua Telegram để hoàn tất.
                      </div>
                      <Input
                        placeholder="Nhập mã OTP từ Telegram (6 số)"
                        value={faceOtp}
                        onChange={(e) => setFaceOtp(e.target.value)}
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-center gap-2.5 mt-5">
                    <Button
                      variant="outline"
                      className="rounded-xl"
                      onClick={() => {
                        setIsUpdatingFace(false);
                        setIsFaceOtpSent(false);
                        setTempFaceVector(null);
                        stopVideo();
                      }}
                    >
                      Hủy bỏ
                    </Button>

                    {!isFaceOtpSent ? (
                      <Button
                        className="rounded-xl bg-brand-600 hover:bg-brand-700 text-white"
                        disabled={!isModelsLoaded || !isVideoReady || isLoading}
                        isLoading={isLoading}
                        onClick={async () => {
                          setIsLoading(true);
                          try {
                            const result = await extractFaceVector();
                            if (!result) {
                              toast.error(
                                'Không nhận diện được khuôn mặt. Vui lòng đưa mặt vào giữa khung hình.'
                              );
                              setIsLoading(false);
                              return;
                            }

                            setTempFaceVector(result.vector);

                            const res = await api.post('/auth/request-face-otp');
                            toast.success(res.data.message || 'Mã OTP đã được gửi đến Telegram!');
                            setIsFaceOtpSent(true);
                            stopVideo();
                          } catch (err: any) {
                            toast.error(
                              err.response?.data?.message ||
                                'Không thể yêu cầu OTP. Bạn đã kết nối Telegram chưa?'
                            );
                          } finally {
                            setIsLoading(false);
                          }
                        }}
                      >
                        <ScanFace className="w-4 h-4 mr-1.5" /> Tiếp tục (Lấy mã OTP)
                      </Button>
                    ) : (
                      <Button
                        className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white"
                        isLoading={isLoading}
                        onClick={async () => {
                          if (!faceOtp) return toast.error('Vui lòng nhập mã OTP');
                          setIsLoading(true);
                          try {
                            await api.post('/auth/register-face', {
                              employeeId: user?.id,
                              faceVector: tempFaceVector,
                              otp: faceOtp,
                            });

                            toast.success('Cập nhật dữ liệu khuôn mặt thành công!');
                            setIsUpdatingFace(false);
                            setIsFaceOtpSent(false);
                            setTempFaceVector(null);
                            setFaceOtp('');
                          } catch (err: any) {
                            toast.error(err.response?.data?.message || 'Cập nhật thất bại');
                          } finally {
                            setIsLoading(false);
                          }
                        }}
                      >
                        <Save className="w-4 h-4 mr-1.5" /> Xác nhận lưu Face ID
                      </Button>
                    )}
                  </div>

                  <style>{`
                    @keyframes profileScan {
                      0% { transform: translateY(0); }
                      50% { transform: translateY(220px); }
                      100% { transform: translateY(0); }
                    }
                  `}</style>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 bg-surface-alt/60 rounded-2xl border border-border/70">
                  <div>
                    <h4 className="font-bold text-sm text-text-primary">
                      Dữ liệu nhận diện hiện tại
                    </h4>
                    <p className="text-xs text-text-muted mt-0.5">
                      Cập nhật lại vector khuôn mặt nếu bạn thay đổi ngoại hình hoặc ánh sáng kém.
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    className="rounded-xl shrink-0"
                    onClick={() => {
                      setIsUpdatingFace(true);
                      startVideo();
                    }}
                  >
                    <ScanFace className="w-4 h-4 mr-1.5" /> Cập nhật khuôn mặt
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* Card 3: Trợ lý ảo Telegram */}
          <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                  <MessageCircle className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-text-primary">
                    Trợ lý ảo Telegram (Chatbot)
                  </h3>
                  <p className="text-xs text-text-muted">
                    Nhận mã OTP, tra cứu lương, điểm danh và xin nghỉ phép qua Telegram
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                className="rounded-xl bg-[#0088cc] hover:bg-[#0077b3] text-white border-none shrink-0"
                onClick={() => {
                  const botUsername = import.meta.env.VITE_TELEGRAM_BOT_USERNAME;
                  if (!botUsername) {
                    toast.error(
                      'Chưa cấu hình',
                      'Hệ thống chưa cấu hình VITE_TELEGRAM_BOT_USERNAME.'
                    );
                    return;
                  }
                  window.open(`https://t.me/${botUsername}`, '_blank');
                }}
              >
                <ExternalLink className="w-3.5 h-3.5 mr-1.5" /> Mở Telegram
              </Button>
            </div>

            <div className="p-6">
              <div className="p-4 bg-sky-500/8 border border-sky-500/20 rounded-2xl space-y-2.5 text-xs text-text-sec leading-relaxed">
                <p className="font-semibold text-text-primary">Hướng dẫn liên kết nhanh:</p>
                <ol className="space-y-2">
                  <li className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-sky-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      1
                    </span>
                    <span>
                      Nhấn nút <strong className="text-text-primary">Mở Telegram</strong> ở góc
                      trên để mở khung chat với Bot của công ty.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-sky-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      2
                    </span>
                    <span>
                      Nhấn <strong className="text-text-primary">Start</strong>, sau đó gõ cú pháp:{' '}
                      <code className="bg-surface px-1.5 py-0.5 rounded-md border border-border font-mono text-brand-600 dark:text-brand-400">
                        /login [Username] [Mật khẩu]
                      </code>{' '}
                      để liên kết tài khoản.
                    </span>
                  </li>
                </ol>
              </div>
            </div>
          </div>

          {/* Card 4: Bảo mật & Đổi mật khẩu */}
          <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                <Shield className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-text-primary">Bảo mật & Đổi mật khẩu</h3>
                <p className="text-xs text-text-muted">
                  Xác thực 2 lớp bằng mã OTP qua Email hoặc Telegram khi thay đổi mật khẩu
                </p>
              </div>
            </div>

            <div className="p-6 space-y-4">
              <Input
                type="password"
                label="Mật khẩu hiện tại"
                placeholder="••••••••"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                leftIcon={<Lock className="w-4 h-4" />}
                disabled={isOtpSent}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  type="password"
                  label="Mật khẩu mới"
                  placeholder="••••••••"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  disabled={isOtpSent}
                />
                <Input
                  type="password"
                  label="Xác nhận mật khẩu mới"
                  placeholder="••••••••"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={isOtpSent}
                />
              </div>

              {!isOtpSent ? (
                <div className="pt-4 border-t border-border/80 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-text-primary">
                        Phương thức nhận mã OTP
                      </p>
                      <p className="text-[11px] text-text-muted mt-0.5">
                        Mật khẩu tối thiểu 8 ký tự, gồm chữ hoa, chữ thường và số.
                      </p>
                    </div>

                    <div className="inline-flex p-1 bg-surface-alt border border-border/80 rounded-xl gap-1 self-start">
                      <button
                        type="button"
                        onClick={() => setOtpMethod('email')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${
                          otpMethod === 'email'
                            ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
                            : 'text-text-sec hover:text-text-primary'
                        }`}
                      >
                        <Mail className="w-3.5 h-3.5" /> Email
                      </button>
                      <button
                        type="button"
                        onClick={() => setOtpMethod('telegram')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${
                          otpMethod === 'telegram'
                            ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
                            : 'text-text-sec hover:text-text-primary'
                        }`}
                      >
                        <MessageCircle className="w-3.5 h-3.5" /> Telegram
                      </button>
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <Button
                      variant="outline"
                      className="rounded-xl"
                      onClick={handleRequestOtp}
                      isLoading={isSendingOtp}
                    >
                      <Key className="w-4 h-4 mr-1.5" /> Gửi mã OTP xác nhận
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="pt-4 border-t border-border/80 space-y-4 animate-fade-in">
                  <div className="bg-brand-500/10 border border-brand-500/20 text-brand-600 dark:text-brand-400 p-3.5 rounded-xl text-xs font-medium">
                    Mã OTP đã được gửi qua{' '}
                    <strong>{otpMethod === 'email' ? 'Email' : 'Telegram'}</strong> của bạn. Vui
                    lòng kiểm tra và nhập mã vào bên dưới.
                  </div>
                  <Input
                    label="Nhập mã OTP (6 số)"
                    placeholder="123456"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                  />
                  <div className="flex justify-end gap-2.5 pt-1">
                    <Button
                      variant="outline"
                      className="rounded-xl"
                      onClick={() => setIsOtpSent(false)}
                      disabled={isChangingPassword}
                    >
                      Hủy bỏ
                    </Button>
                    <Button
                      className="rounded-xl"
                      onClick={handleChangePassword}
                      isLoading={isChangingPassword}
                    >
                      <Shield className="w-4 h-4 mr-1.5" /> Xác nhận & Đổi mật khẩu
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
