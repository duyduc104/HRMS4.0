import { useState, useEffect } from 'react';
import {
  Building,
  Building2,
  Clock,
  Globe,
  ToggleRight,
  MapPin,
  Laptop,
  Info,
  Settings as SettingsIcon,
  Layers,
  Save,
} from 'lucide-react';
import { Button } from '../../components/ui/Button/Button';
import { Input } from '../../components/ui/Input/Input';
import { Badge } from '../../components/ui/Badge/Badge';
import { toast } from '../../stores/useToastStore';
import api from '../../services/api';
import { DepartmentTab } from './DepartmentTab';
import { MenuManagementTab } from './MenuManagementTab';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useMenuStore } from '../../stores/useMenuStore';

const FEATURE_FLAGS: Array<{ key: string; label: string; desc: string }> = [
  { key: 'ENABLE_ATTENDANCE', label: 'Phân hệ Chấm công', desc: 'Cho phép chấm công GPS/FaceID và xem lịch sử chấm công' },
  { key: 'ENABLE_LEAVE', label: 'Phân hệ Nghỉ phép & Giải trình', desc: 'Tạo và phê duyệt đơn nghỉ phép, giải trình đi muộn' },
  { key: 'ENABLE_PAYROLL', label: 'Phân hệ Bảng lương & Tạm ứng', desc: 'Tính lương, phiếu lương cá nhân và giải ngân SePay' },
  { key: 'ENABLE_EMPLOYEES', label: 'Quản lý Hồ sơ Nhân sự', desc: 'Danh sách và hồ sơ chi tiết nhân viên' },
  { key: 'ENABLE_POLICIES', label: 'Chính sách Công ty', desc: 'Đăng tải và hỏi đáp AI trên văn bản chính sách' },
  { key: 'ENABLE_CHAT', label: 'Trò chuyện Nội bộ (Chat)', desc: 'Nhắn tin thời gian thực giữa các nhân viên' },
  { key: 'ENABLE_EVENTS', label: 'Lịch & Sự kiện', desc: 'Đặt lịch họp Google Meet và hẹn giờ gửi email' },
  { key: 'ENABLE_ONBOARDING', label: 'Quy trình Onboarding', desc: 'Hướng dẫn nhân viên mới cập nhật CCCD & ngân hàng' },
];

const SHOW_MODULES_TAB = false; // Tạm ẩn tab Bật / Tắt Phân hệ (đổi thành true nếu muốn hiện lại)

type SettingsTabId = 'general' | 'attendance' | 'modules' | 'localization' | 'departments' | 'menus';

export function Settings() {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('general');
  const [isLoading, setIsLoading] = useState(false);
  const [settingsForm, setSettingsForm] = useState<Record<string, string>>({
    APP_NAME: 'HRMS Vibe',
    COMPANY_NAME: 'HRMS Vibe Corp',
    COMPANY_TAX_CODE: '0101234567',
    COMPANY_ADDRESS: 'Tòa nhà Vibe Tower, Quận 1, TP.HCM',
    COMPANY_PHONE: '1900 1234',
    COMPANY_EMAIL: 'support@hrmsvibe.com',
    WORK_START_TIME: '08:30',
    WORK_END_TIME: '17:30',
    LATE_GRACE_MINUTES: '15',
    REQUIRE_GPS_ATTENDANCE: 'true',
    OFFICE_LAT: '21.01595',
    OFFICE_LNG: '105.85526',
    ALLOWED_RADIUS: '1000',
    TIMEZONE: 'Asia/Ho_Chi_Minh (GMT+7)',
    DATE_FORMAT: 'DD/MM/YYYY',
    ENABLE_POLICIES: 'true',
    ENABLE_ONBOARDING: 'true',
    ENABLE_CHAT: 'true',
    ENABLE_EVENTS: 'true',
    ENABLE_EMPLOYEES: 'true',
    ENABLE_ATTENDANCE: 'true',
    ENABLE_LEAVE: 'true',
    ENABLE_PAYROLL: 'true',
  });

  useEffect(() => {
    const fetchSettings = async () => {
      try {
        const res = await api.get('/settings');
        if (res.data && typeof res.data === 'object') {
          setSettingsForm((prev) => ({ ...prev, ...res.data }));
        }
      } catch (err) {
        console.error('Error fetching settings:', err);
      }
    };
    fetchSettings();
  }, []);

  const updateField = (key: string, value: string) => {
    setSettingsForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleToggleGpsAttendance = async () => {
    const currentlyRequired = settingsForm.REQUIRE_GPS_ATTENDANCE !== 'false';
    const nextVal = currentlyRequired ? 'false' : 'true';
    updateField('REQUIRE_GPS_ATTENDANCE', nextVal);
    try {
      await api.post('/settings', { REQUIRE_GPS_ATTENDANCE: nextVal });
      await useSettingsStore.getState().fetchSettings();
      toast.success(
        nextVal === 'false'
          ? 'Đã TẮT yêu cầu GPS (Cho phép Check-in & Check-out từ xa Remote)'
          : 'Đã BẬT bắt buộc định vị GPS Văn phòng khi Check-in & Check-out'
      );
    } catch {
      updateField('REQUIRE_GPS_ATTENDANCE', currentlyRequired ? 'true' : 'false');
      toast.error('Không thể lưu trạng thái GPS chấm công');
    }
  };

  const handleSave = async () => {
    setIsLoading(true);
    try {
      await api.post('/settings', settingsForm);
      toast.success('Cập nhật cài đặt hệ thống thành công');
      await useSettingsStore.getState().fetchSettings();
      await useMenuStore.getState().fetchMenus();
    } catch {
      toast.error('Có lỗi xảy ra khi lưu cài đặt');
    } finally {
      setIsLoading(false);
    }
  };

  const gpsRequired = settingsForm.REQUIRE_GPS_ATTENDANCE !== 'false';

  const navItems: Array<{
    id: SettingsTabId;
    label: string;
    desc: string;
    icon: any;
  }> = [
    {
      id: 'general',
      label: 'Thông tin Công ty',
      desc: 'Tên hệ thống, MST, liên hệ',
      icon: Building,
    },
    {
      id: 'attendance',
      label: 'Quy định Chấm công',
      desc: 'Ca làm việc, GPS & Remote',
      icon: Clock,
    },
    ...(SHOW_MODULES_TAB
      ? [
          {
            id: 'modules' as SettingsTabId,
            label: 'Bật / Tắt Phân hệ',
            desc: 'Feature flags toàn hệ thống',
            icon: ToggleRight,
          },
        ]
      : []),
    {
      id: 'localization',
      label: 'Khu vực & Định dạng',
      desc: 'Múi giờ, định dạng ngày',
      icon: Globe,
    },
    {
      id: 'departments',
      label: 'Phòng ban',
      desc: 'Cơ cấu tổ chức công ty',
      icon: Building2,
    },
    {
      id: 'menus',
      label: 'Quản lý Menu Sidebar',
      desc: 'Ẩn/hiện & phân quyền menu',
      icon: Layers,
    },
  ];

  return (
    <div className="space-y-5 pb-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-md shadow-brand-500/20 shrink-0">
            <SettingsIcon className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-text-primary tracking-tight">
              Cài đặt hệ thống
            </h1>
            <p className="text-xs text-text-muted mt-0.5">
              Cấu hình thông tin tổ chức, quy định chấm công, phòng ban và thanh điều hướng
            </p>
          </div>
        </div>

        <div
          className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold border self-start sm:self-auto ${
            gpsRequired
              ? 'bg-brand-500/10 border-brand-500/20 text-brand-600 dark:text-brand-400'
              : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {gpsRequired ? <MapPin className="w-3.5 h-3.5" /> : <Laptop className="w-3.5 h-3.5" />}
          <span>{gpsRequired ? 'GPS Văn phòng: Đang bật' : 'Chế độ Remote: Đang bật'}</span>
        </div>
      </div>

      {/* Main 2-Column Settings Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[248px_1fr] gap-5 items-start">
        {/* Left Navigation Panel */}
        <aside className="bg-surface rounded-2xl border border-border shadow-sm p-2 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible">
          {navItems.map((item) => {
            const IconComp = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all shrink-0 lg:shrink lg:w-full ${
                  isActive
                    ? 'bg-brand-50/90 dark:bg-brand-500/15 text-brand-600 dark:text-brand-400 ring-1 ring-brand-500/20 shadow-xs'
                    : 'text-text-sec hover:bg-surface-alt/80 hover:text-text-primary'
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                    isActive
                      ? 'bg-brand-500/15 text-brand-600 dark:text-brand-400'
                      : 'bg-surface-alt text-text-muted'
                  }`}
                >
                  <IconComp className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold leading-tight truncate">{item.label}</p>
                  <p className="text-[10.5px] text-text-muted truncate mt-0.5 hidden lg:block">
                    {item.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </aside>

        {/* Right Content Area */}
        <div className="min-w-0 animate-fade-in">
          {/* TAB: Thông tin Công ty */}
          {activeTab === 'general' && (
            <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                  <Building className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-text-primary">Thông tin doanh nghiệp</h2>
                  <p className="text-xs text-text-muted">
                    Hiển thị trên thanh bên, phiếu lương và tài liệu xuất ra
                  </p>
                </div>
              </div>

              <div className="p-6 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Input
                    label="Tên hiển thị hệ thống (Sidebar)"
                    value={settingsForm.APP_NAME || ''}
                    onChange={(e) => updateField('APP_NAME', e.target.value)}
                  />
                  <Input
                    label="Tên pháp lý công ty"
                    value={settingsForm.COMPANY_NAME || ''}
                    onChange={(e) => updateField('COMPANY_NAME', e.target.value)}
                  />
                  <Input
                    label="Mã số thuế"
                    value={settingsForm.COMPANY_TAX_CODE || ''}
                    onChange={(e) => updateField('COMPANY_TAX_CODE', e.target.value)}
                  />
                  <Input
                    label="Số điện thoại liên hệ"
                    value={settingsForm.COMPANY_PHONE || ''}
                    onChange={(e) => updateField('COMPANY_PHONE', e.target.value)}
                  />
                  <div className="md:col-span-2">
                    <Input
                      label="Địa chỉ trụ sở chính"
                      value={settingsForm.COMPANY_ADDRESS || ''}
                      onChange={(e) => updateField('COMPANY_ADDRESS', e.target.value)}
                    />
                  </div>
                  <div className="md:col-span-2">
                    <Input
                      label="Email hỗ trợ"
                      value={settingsForm.COMPANY_EMAIL || ''}
                      onChange={(e) => updateField('COMPANY_EMAIL', e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 border-t border-border bg-surface-alt/30 flex justify-end">
                <Button onClick={handleSave} isLoading={isLoading} className="rounded-xl">
                  <Save className="w-4 h-4 mr-1.5" /> Lưu thông tin
                </Button>
              </div>
            </div>
          )}

          {/* TAB: Quy định Chấm công */}
          {activeTab === 'attendance' && (
            <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-text-primary">
                    Ca làm việc & Chấm công GPS / Remote
                  </h2>
                  <p className="text-xs text-text-muted">
                    Thiết lập khung giờ làm việc chuẩn, du di đi trễ và vùng định vị văn phòng
                  </p>
                </div>
              </div>

              <div className="p-6 space-y-5">
                {/* Bật / Tắt GPS Chấm công */}
                <div
                  className={`p-4 rounded-2xl border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    gpsRequired
                      ? 'bg-brand-500/8 border-brand-500/20'
                      : 'bg-emerald-500/8 border-emerald-500/25'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        gpsRequired
                          ? 'bg-brand-500/15 text-brand-600 dark:text-brand-400'
                          : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {gpsRequired ? <MapPin className="w-5 h-5" /> : <Laptop className="w-5 h-5" />}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-text-primary">
                          Bắt buộc định vị GPS Văn phòng khi chấm công
                        </p>
                        <Badge variant={gpsRequired ? 'info' : 'active'}>
                          {gpsRequired ? 'Đang bật GPS Văn phòng' : 'Cho phép làm Remote (Tắt GPS)'}
                        </Badge>
                      </div>
                      <p className="text-xs text-text-sec mt-1 leading-relaxed">
                        {gpsRequired
                          ? 'Nhân viên phải ở trong bán kính GPS công ty mới được Check-in / Check-out (trừ những nhân viên được bật quyền Remote riêng trong Hồ sơ).'
                          : 'Đang cho phép toàn bộ nhân viên làm việc từ xa (Remote / Work From Home): chấm công bằng nhận diện khuôn mặt Face ID mà không kiểm tra vị trí GPS.'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleToggleGpsAttendance}
                    className={`w-12 h-6 rounded-full p-0.5 transition-colors shrink-0 self-end sm:self-center ${
                      gpsRequired ? 'bg-brand-600' : 'bg-border'
                    }`}
                    title={
                      gpsRequired
                        ? 'Bấm để tắt bắt buộc GPS ngay lập tức (cho phép làm Remote)'
                        : 'Bấm để bật lại kiểm tra GPS văn phòng ngay lập tức'
                    }
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                        gpsRequired ? 'translate-x-6' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Input
                    type="time"
                    label="Giờ bắt đầu làm việc"
                    value={settingsForm.WORK_START_TIME || '08:30'}
                    onChange={(e) => updateField('WORK_START_TIME', e.target.value)}
                  />
                  <Input
                    type="time"
                    label="Giờ kết thúc làm việc"
                    value={settingsForm.WORK_END_TIME || '17:30'}
                    onChange={(e) => updateField('WORK_END_TIME', e.target.value)}
                  />
                  <Input
                    type="number"
                    label="Thời gian du di đi trễ (phút)"
                    value={settingsForm.LATE_GRACE_MINUTES || '15'}
                    onChange={(e) => updateField('LATE_GRACE_MINUTES', e.target.value)}
                  />
                  <div className={!gpsRequired ? 'opacity-50' : ''}>
                    <Input
                      type="number"
                      label="Bán kính chấm công GPS (mét)"
                      value={settingsForm.ALLOWED_RADIUS || '1000'}
                      disabled={!gpsRequired}
                      onChange={(e) => updateField('ALLOWED_RADIUS', e.target.value)}
                    />
                  </div>
                  <div className={!gpsRequired ? 'opacity-50' : ''}>
                    <Input
                      label="Vĩ độ (Latitude) Công ty"
                      value={settingsForm.OFFICE_LAT || ''}
                      disabled={!gpsRequired}
                      onChange={(e) => updateField('OFFICE_LAT', e.target.value)}
                    />
                  </div>
                  <div className={!gpsRequired ? 'opacity-50' : ''}>
                    <Input
                      label="Kinh độ (Longitude) Công ty"
                      value={settingsForm.OFFICE_LNG || ''}
                      disabled={!gpsRequired}
                      onChange={(e) => updateField('OFFICE_LNG', e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 border-t border-border bg-surface-alt/30 flex justify-end">
                <Button onClick={handleSave} isLoading={isLoading} className="rounded-xl">
                  <Save className="w-4 h-4 mr-1.5" /> Cập nhật quy định
                </Button>
              </div>
            </div>
          )}

          {/* TAB (Hidden): Bật / Tắt Phân hệ — giữ nguyên code theo yêu cầu */}
          {SHOW_MODULES_TAB && activeTab === 'modules' && (
            <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-border/80 bg-surface-alt/35">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                    <ToggleRight className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-text-primary">
                      Quản lý trạng thái các Phân hệ (Feature Flags)
                    </h2>
                    <p className="text-xs text-text-sec mt-0.5 flex items-start gap-1.5">
                      <Info className="w-3.5 h-3.5 text-brand-500 shrink-0 mt-0.5" />
                      <span>
                        <strong>Khác với Quản lý Menu Sidebar:</strong> Tắt phân hệ tại đây sẽ{' '}
                        <strong>khóa hoàn toàn đường dẫn URL, phím tắt Ctrl+K và ẩn luôn menu</strong>{' '}
                        trên toàn hệ thống.
                      </span>
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-6 divide-y divide-border">
                {FEATURE_FLAGS.map((item) => {
                  const enabled = settingsForm[item.key] !== 'false';
                  return (
                    <div key={item.key} className="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-text-primary">{item.label}</p>
                        <p className="text-xs text-text-muted">{item.desc}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => updateField(item.key, enabled ? 'false' : 'true')}
                        className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                          enabled ? 'bg-brand-600' : 'bg-border'
                        }`}
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                            enabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="px-6 py-4 border-t border-border bg-surface-alt/30 flex justify-end">
                <Button onClick={handleSave} isLoading={isLoading} className="rounded-xl">
                  <Save className="w-4 h-4 mr-1.5" /> Lưu trạng thái phân hệ
                </Button>
              </div>
            </div>
          )}

          {/* TAB: Khu vực & Định dạng */}
          {activeTab === 'localization' && (
            <div className="bg-surface rounded-2xl border border-border shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-border/80 bg-surface-alt/35 flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                  <Globe className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-text-primary">Khu vực & Định dạng hiển thị</h2>
                  <p className="text-xs text-text-muted">
                    Múi giờ chuẩn và định dạng ngày tháng áp dụng toàn hệ thống
                  </p>
                </div>
              </div>

              <div className="p-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-text-sec mb-1.5">
                      Múi giờ
                    </label>
                    <select
                      value={settingsForm.TIMEZONE || 'Asia/Ho_Chi_Minh (GMT+7)'}
                      onChange={(e) => updateField('TIMEZONE', e.target.value)}
                      className="w-full h-10 bg-surface-alt/60 focus:bg-surface border border-border rounded-xl pl-3.5 pr-9 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
                    >
                      <option value="Asia/Ho_Chi_Minh (GMT+7)">Asia/Ho_Chi_Minh (GMT+7)</option>
                      <option value="Asia/Tokyo (GMT+9)">Asia/Tokyo (GMT+9)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-text-sec mb-1.5">
                      Định dạng ngày
                    </label>
                    <select
                      value={settingsForm.DATE_FORMAT || 'DD/MM/YYYY'}
                      onChange={(e) => updateField('DATE_FORMAT', e.target.value)}
                      className="w-full h-10 bg-surface-alt/60 focus:bg-surface border border-border rounded-xl pl-3.5 pr-9 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
                    >
                      <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                      <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                      <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 border-t border-border bg-surface-alt/30 flex justify-end">
                <Button onClick={handleSave} isLoading={isLoading} className="rounded-xl">
                  <Save className="w-4 h-4 mr-1.5" /> Lưu cài đặt
                </Button>
              </div>
            </div>
          )}

          {/* TAB: Phòng ban */}
          {activeTab === 'departments' && <DepartmentTab />}

          {/* TAB: Quản lý Menu Sidebar */}
          {activeTab === 'menus' && <MenuManagementTab />}
        </div>
      </div>
    </div>
  );
}
