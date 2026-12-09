import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Shield,
  Sparkles,
  User,
  Lock,
  Mail,
  UserCircle,
  ScanFace,
  RefreshCw,
  Eye,
  EyeOff,
  CheckCircle2,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { authServices } from '../../services/auth';
import api from '../../services/api';
import { Button } from '../../components/ui/Button/Button';
import { Input } from '../../components/ui/Input/Input';
import { toast } from '../../stores/useToastStore';
import { useFaceRecognition } from '../../hooks/useFaceRecognition';

export function Register() {
  const [formData, setFormData] = useState({
    username: '',
    password: '',
    email: '',
    fullName: '',
  });
  const [showPassword, setShowPassword] = useState(false);
  const [useFace, setUseFace] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [captchaSvg, setCaptchaSvg] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaValue, setCaptchaValue] = useState('');

  useEffect(() => {
    fetchCaptcha();
  }, []);

  const fetchCaptcha = async () => {
    try {
      const res = await api.get('/auth/captcha');
      setCaptchaSvg(res.data.svg);
      setCaptchaToken(res.data.token);
      setCaptchaValue('');
    } catch (err) {
      console.error('Lỗi khi lấy captcha', err);
    }
  };

  const navigate = useNavigate();
  const { isModelsLoaded, videoRef, startVideo, stopVideo, extractFaceVector } =
    useFaceRecognition();

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    let faceVector = null;

    if (useFace) {
      if (!isModelsLoaded) {
        toast.error('Đang tải mô hình AI, vui lòng đợi');
        setIsLoading(false);
        return;
      }
      const result = await extractFaceVector();
      if (!result) {
        toast.error('Không lấy được dữ liệu khuôn mặt, hãy thử lại!');
        setIsLoading(false);
        return;
      }
      faceVector = result.vector;
      stopVideo();
    }

    try {
      await authServices.register({ ...formData, faceVector, captchaToken, captchaValue });
      toast.success('Đăng ký thành công!');
      navigate('/login');
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Có lỗi xảy ra');
      if (err.response?.data?.message?.includes('Captcha')) {
        fetchCaptcha();
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleFaceToggle = () => {
    const next = !useFace;
    setUseFace(next);
    if (next) {
      startVideo();
    } else {
      stopVideo();
    }
  };

  return (
    <div className="min-h-screen bg-bg grid grid-cols-1 lg:grid-cols-2">
      {/* Left Brand Showcase Panel */}
      <div className="hidden lg:flex relative overflow-hidden bg-gradient-to-br from-brand-700 via-indigo-700 to-slate-900 text-white p-12 flex-col justify-between">
        <div className="pointer-events-none absolute -top-24 -left-24 w-96 h-96 rounded-full bg-brand-400/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 -right-24 w-[28rem] h-[28rem] rounded-full bg-indigo-400/20 blur-3xl" />

        {/* Brand Mark */}
        <div className="relative flex items-center gap-3">
          <div className="relative w-11 h-11 rounded-2xl bg-white/15 backdrop-blur-md border border-white/20 flex items-center justify-center shadow-lg">
            <Shield className="w-5 h-5 text-white" />
            <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-brand-500 flex items-center justify-center ring-2 ring-indigo-800">
              <Sparkles className="w-2.5 h-2.5 text-white" />
            </span>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-bold tracking-tight">HRMS</span>
              <span className="px-2 py-0.5 rounded-md bg-white/15 text-[10px] font-bold tracking-wider uppercase">
                4.0
              </span>
            </div>
            <p className="text-xs text-white/70">Enterprise Human Resource Platform</p>
          </div>
        </div>

        {/* Center Onboarding Highlights */}
        <div className="relative space-y-8 max-w-lg">
          <div className="space-y-3">
            <h2 className="text-4xl font-bold leading-tight tracking-tight">
              Khởi tạo tài khoản nhân sự trong vài giây
            </h2>
            <p className="text-sm text-white/75 leading-relaxed">
              Đăng ký hồ sơ làm việc kèm nhận diện Face ID để sẵn sàng chấm công, xem phiếu lương và
              trao đổi nội bộ ngay lập tức.
            </p>
          </div>

          <div className="space-y-3">
            {[
              {
                icon: CheckCircle2,
                title: 'Thiết lập nhanh & đồng bộ',
                desc: 'Tự động kết nối lịch làm việc, nghỉ phép và quy trình Onboarding.',
              },
              {
                icon: ScanFace,
                title: 'Đăng ký Face ID tùy chọn',
                desc: 'Quét vector khuôn mặt ngay khi đăng ký để mở khóa chấm công AI.',
              },
              {
                icon: ShieldCheck,
                title: 'An toàn & xác thực Captcha',
                desc: 'Bảo vệ tài khoản với mã hóa mật khẩu và lớp xác thực chống bot.',
              },
            ].map((feat) => {
              const IconComp = feat.icon;
              return (
                <div
                  key={feat.title}
                  className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-white/10 backdrop-blur-md border border-white/15"
                >
                  <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                    <IconComp className="w-4 h-4 text-white" />
                  </div>
                  <div>
                    <p className="text-sm font-bold leading-tight">{feat.title}</p>
                    <p className="text-xs text-white/70 mt-1 leading-relaxed">{feat.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="relative text-xs text-white/55 flex items-center justify-between">
          <span>© {new Date().getFullYear()} HRMS 4.0</span>
          <span className="inline-flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5" /> Enterprise HR Suite
          </span>
        </div>
      </div>

      {/* Right Register Form Panel */}
      <div className="flex flex-col items-center justify-center p-5 sm:p-8">
        <div className="w-full max-w-lg space-y-6">
          {/* Mobile Brand Header */}
          <div className="flex lg:hidden flex-col items-center text-center">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-lg shadow-brand-500/25 mb-3">
              <Shield className="w-6 h-6" />
            </div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-text-primary">HRMS</h1>
              <span className="px-2 py-0.5 rounded-md bg-brand-500/12 text-brand-600 dark:text-brand-400 text-[10px] font-bold uppercase">
                4.0
              </span>
            </div>
          </div>

          {/* Register Card */}
          <div className="bg-surface border border-border rounded-3xl shadow-xl p-6 sm:p-8">
            <div className="mb-6">
              <h2 className="text-2xl font-bold text-text-primary tracking-tight">
                Đăng ký tài khoản
              </h2>
              <p className="text-xs text-text-muted mt-1">
                Điền thông tin cơ bản để tham gia hệ thống HRMS 4.0
              </p>
            </div>

            <form onSubmit={handleRegister} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Tên đăng nhập"
                  placeholder="VD: nguyenvana"
                  value={formData.username}
                  onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                  leftIcon={<User className="w-4 h-4" />}
                  required
                />

                <div className="relative">
                  <Input
                    label="Mật khẩu"
                    placeholder="Tối thiểu 6 ký tự"
                    type={showPassword ? 'text' : 'password'}
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    leftIcon={<Lock className="w-4 h-4" />}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-[34px] text-text-muted hover:text-text-primary transition-colors p-1"
                    tabIndex={-1}
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                <Input
                  label="Họ và tên"
                  placeholder="Nguyễn Văn A"
                  value={formData.fullName}
                  onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  leftIcon={<UserCircle className="w-4 h-4" />}
                  required
                />

                <Input
                  label="Email công việc"
                  placeholder="name@company.com"
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  leftIcon={<Mail className="w-4 h-4" />}
                  required
                />
              </div>

              {/* Face ID Registration Toggle Card */}
              <div
                className={`p-3.5 rounded-2xl border transition-colors ${
                  useFace
                    ? 'bg-brand-500/8 border-brand-500/25'
                    : 'bg-surface-alt/60 border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        useFace
                          ? 'bg-brand-500/15 text-brand-600 dark:text-brand-400'
                          : 'bg-surface text-text-muted border border-border/60'
                      }`}
                    >
                      <ScanFace className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-text-primary">
                        Đăng ký khuôn mặt (Face ID)
                      </p>
                      <p className="text-[11px] text-text-muted">
                        Bật camera để tạo vector khuôn mặt phục vụ chấm công & đăng nhập
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleFaceToggle}
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                      useFace ? 'bg-brand-600' : 'bg-border'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                        useFace ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {useFace && (
                  <div className="mt-3 space-y-2 text-center animate-fade-in">
                    {!isModelsLoaded && (
                      <p className="text-xs text-amber-600 dark:text-amber-400 font-medium animate-pulse">
                        Đang tải mô hình AI...
                      </p>
                    )}
                    <div className="w-full h-44 bg-slate-950 rounded-xl overflow-hidden border border-brand-500/50 relative">
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className="w-full h-full object-cover transform scale-x-[-1]"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Captcha Box */}
              <div className="p-4 border border-border rounded-2xl bg-surface-alt/50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-text-sec">
                    Mã xác nhận (Captcha)
                  </label>
                  <button
                    type="button"
                    onClick={fetchCaptcha}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-600 dark:text-brand-400 hover:underline"
                  >
                    <RefreshCw className="w-3 h-3" /> Đổi mã khác
                  </button>
                </div>
                <div className="flex items-center gap-3">
                  <div
                    className="bg-white rounded-xl overflow-hidden cursor-pointer border border-border min-w-[126px] h-[42px] flex items-center justify-center shrink-0"
                    dangerouslySetInnerHTML={{ __html: captchaSvg }}
                    onClick={fetchCaptcha}
                    title="Bấm để đổi mã khác"
                  />
                  <Input
                    placeholder="Nhập mã xác nhận..."
                    value={captchaValue}
                    onChange={(e) => setCaptchaValue(e.target.value)}
                    required
                    className="flex-1"
                  />
                </div>
              </div>

              <Button
                type="submit"
                className="w-full h-11 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-700 hover:to-indigo-700 text-white font-semibold shadow-md shadow-brand-500/25 mt-2"
                size="lg"
                isLoading={isLoading}
              >
                Đăng ký tài khoản
              </Button>

              <div className="text-center mt-5 pt-4 border-t border-border/80">
                <p className="text-xs text-text-muted">
                  Đã có tài khoản?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      stopVideo();
                      navigate('/login');
                    }}
                    className="text-brand-600 dark:text-brand-400 font-bold hover:underline"
                  >
                    Quay lại đăng nhập
                  </button>
                </p>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
