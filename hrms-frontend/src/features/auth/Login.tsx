import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Shield,
  Sparkles,
  User,
  Lock,
  ScanFace,
  KeyRound,
  Download,
  ShieldAlert,
  ChevronRight,
  X,
  Eye,
  EyeOff,
  Wallet,
  ShieldCheck,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Smile,
} from 'lucide-react';
import { Button } from '../../components/ui/Button/Button';
import { Input } from '../../components/ui/Input/Input';
import { useAuthStore } from '../../stores/useAuthStore';
import { toast } from '../../stores/useToastStore';
import { authServices } from '../../services/auth';
import { useFaceRecognition, type LivenessChallenge } from '../../hooks/useFaceRecognition';
import { isExtensionActive } from '../../utils/checkExtension';

export function Login() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loginMethod, setLoginMethod] = useState<'password' | 'face'>('password');
  const [livenessStatus, setLivenessStatus] = useState<'idle' | LivenessChallenge>('idle');
  const { login } = useAuthStore();
  const {
    isModelsLoaded,
    isVideoReady,
    videoRef,
    startVideo,
    stopVideo,
    extractFaceVector,
    verifyLivenessDynamic,
  } = useFaceRecognition();
  const navigate = useNavigate();

  const [showExtensionModal, setShowExtensionModal] = useState(false);

  const processLoginSuccess = async (data: any) => {
    stopVideo();
    login(data.token, data.user);
    toast.success(data.message || 'Đăng nhập thành công');

    if (data.user.role === 'admin') {
      navigate('/');
      return;
    }

    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent
    );
    if (isMobile) {
      navigate('/');
      return;
    }

    if (!data.user.requiresExtension) {
      navigate('/');
      return;
    }

    const hasExtension = isExtensionActive();
    if (!hasExtension) {
      setShowExtensionModal(true);
    } else {
      navigate('/');
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!username || !password) {
      toast.error('Vui lòng nhập đầy đủ thông tin');
      return;
    }

    setIsLoading(true);
    try {
      const data = await authServices.login(username, password);
      await processLoginSuccess(data);
    } catch (err: any) {
      if (err.response?.data?.errorCode === 'EXTENSION_REQUIRED') {
        setShowExtensionModal(true);
      } else {
        toast.error(err.response?.data?.message || 'Đăng nhập thất bại');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleFaceLogin = async () => {
    if (!username) {
      toast.error('Vui lòng nhập Tên đăng nhập hoặc Email trước khi quét khuôn mặt');
      return;
    }

    if (!isModelsLoaded) {
      toast.error('Đang tải mô hình AI, vui lòng đợi giây lát');
      return;
    }

    setIsLoading(true);

    const challenges: LivenessChallenge[] = ['turn_left', 'turn_right', 'look_up', 'smile'];
    const randomChallenge = challenges[Math.floor(Math.random() * challenges.length)];
    setLivenessStatus(randomChallenge);

    const getChallengeInstruction = (c: LivenessChallenge) => {
      if (c === 'turn_left') return 'Hãy quay mặt sang TRÁI';
      if (c === 'turn_right') return 'Hãy quay mặt sang PHẢI';
      if (c === 'look_up') return 'Hãy ngước mặt lên TRÊN';
      return 'Hãy MỈM CƯỜI thật tươi';
    };

    toast.info(`Bắt đầu. ${getChallengeInstruction(randomChallenge)} để tiếp tục.`, {
      duration: 5000,
    });

    const isLivenessPassed = await verifyLivenessDynamic(randomChallenge, 15000);
    setLivenessStatus('idle');

    if (!isLivenessPassed) {
      toast.error('Không vượt qua thử thách người thật. Đăng nhập thất bại.');
      setIsLoading(false);
      return;
    }

    const result = await extractFaceVector();

    if (!result) {
      toast.error('Không nhận diện được khuôn mặt. Hãy đưa mặt vào gần hơn.');
      setIsLoading(false);
      return;
    }

    const { vector, image } = result;

    try {
      const data = await authServices.loginFace(username, vector, image);
      await processLoginSuccess(data);
    } catch (err: any) {
      if (err.response?.data?.errorCode === 'EXTENSION_REQUIRED') {
        stopVideo();
        setShowExtensionModal(true);
      } else {
        toast.error(err.response?.data?.message || 'Lỗi server');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-bg grid grid-cols-1 lg:grid-cols-2">
      {/* Left Brand Showcase Panel */}
      <div className="hidden lg:flex relative overflow-hidden bg-gradient-to-br from-brand-700 via-indigo-700 to-slate-900 text-white p-12 flex-col justify-between">
        {/* Ambient Orbs */}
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

        {/* Center Hero Copy & Feature Cards */}
        <div className="relative space-y-8 max-w-lg">
          <div className="space-y-3">
            <h2 className="text-4xl font-bold leading-tight tracking-tight">
              Quản trị nhân sự thông minh, bảo mật & toàn diện
            </h2>
            <p className="text-sm text-white/75 leading-relaxed">
              Tự động hóa chấm công Face ID, bảng lương, phê duyệt phân cấp và giám sát bảo mật
              trong một nền tảng duy nhất.
            </p>
          </div>

          <div className="space-y-3">
            {[
              {
                icon: ScanFace,
                title: 'Chấm công Face ID & Remote',
                desc: 'Nhận diện khuôn mặt AI kèm thử thách Liveness chống giả mạo.',
              },
              {
                icon: Wallet,
                title: 'Bảng lương & Giải ngân tự động',
                desc: 'Tổng hợp công, tạm ứng và đối soát chuyển khoản VietQR realtime.',
              },
              {
                icon: ShieldCheck,
                title: 'Phân quyền & Giám sát bảo mật',
                desc: 'Quy trình phê duyệt đa tầng kết hợp cảnh báo truy cập tức thời.',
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
          <span>Bảo mật · Realtime · AI Powered</span>
        </div>
      </div>

      {/* Right Auth Form Panel */}
      <div className="flex flex-col items-center justify-center p-5 sm:p-8">
        <div className="w-full max-w-md space-y-6">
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
            <p className="text-xs text-text-muted mt-1">Hệ thống quản trị nhân sự toàn diện</p>
          </div>

          {/* Auth Card */}
          <div className="bg-surface border border-border rounded-3xl shadow-xl p-6 sm:p-8">
            <div className="mb-6">
              <h2 className="text-2xl font-bold text-text-primary tracking-tight">
                Chào mừng trở lại
              </h2>
              <p className="text-xs text-text-muted mt-1">
                Đăng nhập để truy cập không gian làm việc của bạn
              </p>
            </div>

            {/* Method Segmented Toggle */}
            <div className="grid grid-cols-2 p-1 bg-surface-alt border border-border/70 rounded-2xl mb-6 gap-1">
              <button
                type="button"
                className={`py-2.5 text-xs font-semibold rounded-xl transition-all flex items-center justify-center gap-2 ${
                  loginMethod === 'password'
                    ? 'bg-surface shadow-xs text-brand-600 dark:text-brand-400 ring-1 ring-border'
                    : 'text-text-sec hover:text-text-primary'
                }`}
                onClick={() => {
                  setLoginMethod('password');
                  stopVideo();
                }}
              >
                <KeyRound className="w-3.5 h-3.5" /> Mật khẩu
              </button>
              <button
                type="button"
                className={`py-2.5 text-xs font-semibold rounded-xl transition-all flex items-center justify-center gap-2 ${
                  loginMethod === 'face'
                    ? 'bg-surface shadow-xs text-brand-600 dark:text-brand-400 ring-1 ring-border'
                    : 'text-text-sec hover:text-text-primary'
                }`}
                onClick={() => {
                  setLoginMethod('face');
                  startVideo();
                }}
              >
                <ScanFace className="w-3.5 h-3.5" /> Khuôn mặt (Face ID)
              </button>
            </div>

            {loginMethod === 'password' ? (
              <form className="space-y-4 animate-fade-in" onSubmit={handleLogin}>
                <Input
                  label="Tên đăng nhập hoặc Email"
                  type="text"
                  placeholder="VD: nguyenvana hoặc email@company.com"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  leftIcon={<User className="w-4 h-4" />}
                  required
                />

                <div className="relative">
                  <Input
                    label="Mật khẩu"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Nhập mật khẩu của bạn"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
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

                <div className="flex items-center justify-between text-xs pt-1">
                  <label className="flex items-center gap-2 text-text-sec cursor-pointer select-none">
                    <input
                      type="checkbox"
                      className="rounded border-border text-brand-600 focus:ring-brand-500"
                    />
                    Ghi nhớ phiên đăng nhập
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      toast.info('Liên hệ Quản trị viên hoặc HR để được cấp lại mật khẩu.')
                    }
                    className="text-brand-600 dark:text-brand-400 hover:underline font-semibold"
                  >
                    Quên mật khẩu?
                  </button>
                </div>

                <Button
                  type="submit"
                  className="w-full h-11 rounded-xl bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-700 hover:to-indigo-700 text-white font-semibold shadow-md shadow-brand-500/25 mt-2"
                  size="lg"
                  isLoading={isLoading}
                >
                  Đăng nhập
                </Button>
              </form>
            ) : (
              <div className="space-y-4 animate-fade-in">
                <Input
                  label="Tên đăng nhập hoặc Email"
                  type="text"
                  placeholder="Nhập tài khoản trước khi quét khuôn mặt"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  leftIcon={<User className="w-4 h-4" />}
                  required
                />

                {/* Status Banner */}
                <div className="text-center">
                  {!isModelsLoaded ? (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/12 text-amber-600 dark:text-amber-400 text-xs font-semibold">
                      <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                      Đang tải mô hình AI...
                    </div>
                  ) : !isVideoReady ? (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/12 text-amber-600 dark:text-amber-400 text-xs font-semibold">
                      <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                      Đang khởi tạo Camera...
                    </div>
                  ) : livenessStatus !== 'idle' ? (
                    <div className="bg-brand-500/12 border border-brand-500/30 rounded-xl px-4 py-2.5 animate-pulse">
                      <p className="text-xs text-brand-600 dark:text-brand-400 font-bold flex items-center justify-center gap-2">
                        {livenessStatus === 'turn_left' && <ArrowLeft className="w-4 h-4" />}
                        {livenessStatus === 'turn_right' && <ArrowRight className="w-4 h-4" />}
                        {livenessStatus === 'look_up' && <ArrowUp className="w-4 h-4" />}
                        {livenessStatus === 'smile' && <Smile className="w-4 h-4" />}
                        {livenessStatus === 'turn_left' && 'Vui lòng quay mặt sang TRÁI'}
                        {livenessStatus === 'turn_right' && 'Vui lòng quay mặt sang PHẢI'}
                        {livenessStatus === 'look_up' && 'Vui lòng ngước mặt lên TRÊN'}
                        {livenessStatus === 'smile' && 'Vui lòng MỈM CƯỜI thật tươi'}
                      </p>
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 text-xs font-semibold">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                      Đã sẵn sàng. Đưa mặt vào khung hình.
                    </div>
                  )}
                </div>

                {/* Camera Viewport */}
                <div className="w-full h-52 bg-slate-950 rounded-2xl overflow-hidden border-2 border-brand-500/70 shadow-lg relative">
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
                      style={{ animation: 'loginScan 2.2s ease-in-out infinite' }}
                    />
                  )}
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <ScanFace className="w-20 h-20 text-white/20" />
                  </div>
                </div>

                <Button
                  type="button"
                  className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-md shadow-emerald-500/20"
                  size="lg"
                  isLoading={isLoading}
                  onClick={handleFaceLogin}
                  disabled={!isModelsLoaded || !isVideoReady}
                >
                  <ScanFace className="w-4 h-4 mr-2" />
                  Xác nhận Đăng nhập
                </Button>

                <style>{`
                  @keyframes loginScan {
                    0% { transform: translateY(0); }
                    50% { transform: translateY(202px); }
                    100% { transform: translateY(0); }
                  }
                `}</style>
              </div>
            )}

            <div className="text-center mt-6 pt-5 border-t border-border/80">
              <p className="text-xs text-text-muted">
                Chưa có tài khoản?{' '}
                <button
                  type="button"
                  onClick={() => {
                    stopVideo();
                    navigate('/register');
                  }}
                  className="text-brand-600 dark:text-brand-400 font-bold hover:underline"
                >
                  Đăng ký ngay
                </button>
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Extension Required Modal */}
      {showExtensionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
          <div className="bg-surface w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden border border-border">
            <div className="bg-gradient-to-r from-brand-600 to-indigo-600 p-6 text-white text-center relative">
              <button
                type="button"
                onClick={() => setShowExtensionModal(false)}
                className="absolute top-4 right-4 p-2 bg-white/15 hover:bg-white/25 rounded-xl transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-white/15 backdrop-blur-md flex items-center justify-center">
                <ShieldAlert className="w-8 h-8 text-white" />
              </div>
              <h2 className="text-xl font-bold mb-1">Bảo mật Web Filter</h2>
              <p className="text-white/80 text-xs">
                Hệ thống phát hiện bạn chưa cài đặt tiện ích bảo mật của công ty.
              </p>
            </div>

            <div className="p-6 space-y-5">
              <div className="bg-brand-500/8 border border-brand-500/20 rounded-2xl p-4">
                <h3 className="font-bold text-xs uppercase tracking-wider text-brand-600 dark:text-brand-400 mb-3 flex items-center gap-2">
                  <Download className="w-4 h-4" /> Hướng dẫn cài đặt nhanh (30 giây)
                </h3>
                <ol className="text-xs space-y-3 text-text-sec leading-relaxed">
                  <li className="flex items-start gap-2.5">
                    <span className="shrink-0 w-5 h-5 rounded-full bg-brand-600 text-white flex items-center justify-center font-bold text-[10px] mt-0.5">
                      1
                    </span>
                    <div>
                      Nhấn nút tải xuống bên dưới để tải file{' '}
                      <strong className="text-text-primary">hrms-extension.zip</strong> về máy.
                    </div>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="shrink-0 w-5 h-5 rounded-full bg-brand-600 text-white flex items-center justify-center font-bold text-[10px] mt-0.5">
                      2
                    </span>
                    <div>
                      Giải nén file vừa tải. Mở thẻ mới trên Chrome/Edge và truy cập:{' '}
                      <code className="bg-surface-alt px-1.5 py-0.5 rounded text-brand-600 dark:text-brand-400 border border-border">
                        chrome://extensions
                      </code>
                    </div>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="shrink-0 w-5 h-5 rounded-full bg-brand-600 text-white flex items-center justify-center font-bold text-[10px] mt-0.5">
                      3
                    </span>
                    <div>
                      Bật <strong className="text-text-primary">Chế độ dành cho nhà phát triển</strong>{' '}
                      và nhấn <strong className="text-text-primary">Tải tiện ích đã giải nén</strong>{' '}
                      chọn thư mục vừa giải nén.
                    </div>
                  </li>
                </ol>
              </div>

              <div className="flex flex-col gap-2.5">
                <a
                  href="/hrms-extension.zip"
                  download="hrms-extension.zip"
                  className="w-full h-11 flex items-center justify-center gap-2 bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-700 hover:to-indigo-700 text-white text-sm font-semibold rounded-xl shadow-md shadow-brand-500/20 transition-all"
                >
                  <Download className="w-4 h-4" />
                  Tải xuống Tiện ích (Extension)
                </a>
                <Button
                  variant="outline"
                  className="w-full h-11 rounded-xl text-sm font-semibold"
                  onClick={() => {
                    if (isExtensionActive()) {
                      toast.success('Đã nhận diện Extension!');
                      navigate('/');
                    } else {
                      toast.error(
                        'Hệ thống vẫn chưa nhận diện được Extension. Bạn vui lòng kiểm tra lại thao tác!'
                      );
                    }
                  }}
                >
                  Tôi đã cài đặt xong <ChevronRight className="w-4 h-4 ml-1" />
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
