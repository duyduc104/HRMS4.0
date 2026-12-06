import { useState, useEffect } from 'react';
import { Building, Clock, Globe, ToggleRight, MapPin, Laptop, Info } from 'lucide-react';
import { Card, CardBody, CardHeader, CardTitle } from '../../components/ui/Card/Card';
import { Button } from '../../components/ui/Button/Button';
import { Input } from '../../components/ui/Input/Input';
import { Tabs } from '../../components/ui/Tabs/Tabs';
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

export function Settings() {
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

  const tabs = [
    {
      id: 'general',
      label: 'Thông tin Công ty',
      content: (
        <Card className="animate-fade-in">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building className="w-5 h-5 text-brand-500" /> Thông tin doanh nghiệp
            </CardTitle>
          </CardHeader>
          <CardBody className="space-y-4">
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
            <div className="flex justify-end pt-4">
              <Button onClick={handleSave} isLoading={isLoading}>
                Lưu thông tin
              </Button>
            </div>
          </CardBody>
        </Card>
      ),
    },
    {
      id: 'attendance',
      label: 'Quy định Chấm công',
      content: (
        <Card className="animate-fade-in">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-brand-500" /> Ca làm việc & Chấm công GPS / Remote
            </CardTitle>
          </CardHeader>
          <CardBody className="space-y-5">
            {/* Bật / Tắt GPS Chấm công (Chế độ làm việc Remote toàn công ty) */}
            {(() => {
              const gpsRequired = settingsForm.REQUIRE_GPS_ATTENDANCE !== 'false';
              return (
                <div
                  className={`p-4 rounded-xl border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    gpsRequired
                      ? 'bg-brand-50/50 dark:bg-brand-950/20 border-brand-200 dark:border-brand-800/60'
                      : 'bg-emerald-50/60 dark:bg-emerald-950/25 border-emerald-300 dark:border-emerald-800/60'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`p-2.5 rounded-lg shrink-0 ${
                        gpsRequired
                          ? 'bg-brand-100 dark:bg-brand-900/40 text-brand-600 dark:text-brand-400'
                          : 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {gpsRequired ? <MapPin className="w-5 h-5" /> : <Laptop className="w-5 h-5" />}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-text-primary">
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
                      gpsRequired ? 'bg-brand-500' : 'bg-gray-300 dark:bg-gray-700'
                    }`}
                    title={gpsRequired ? 'Bấm để tắt bắt buộc GPS ngay lập tức (cho phép làm Remote)' : 'Bấm để bật lại kiểm tra GPS văn phòng ngay lập tức'}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                        gpsRequired ? 'translate-x-6' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              );
            })()}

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
              <div className={settingsForm.REQUIRE_GPS_ATTENDANCE === 'false' ? 'opacity-50' : ''}>
                <Input
                  type="number"
                  label="Bán kính chấm công GPS (mét)"
                  value={settingsForm.ALLOWED_RADIUS || '1000'}
                  disabled={settingsForm.REQUIRE_GPS_ATTENDANCE === 'false'}
                  onChange={(e) => updateField('ALLOWED_RADIUS', e.target.value)}
                />
              </div>
              <div className={settingsForm.REQUIRE_GPS_ATTENDANCE === 'false' ? 'opacity-50' : ''}>
                <Input
                  label="Vĩ độ (Latitude) Công ty"
                  value={settingsForm.OFFICE_LAT || ''}
                  disabled={settingsForm.REQUIRE_GPS_ATTENDANCE === 'false'}
                  onChange={(e) => updateField('OFFICE_LAT', e.target.value)}
                />
              </div>
              <div className={settingsForm.REQUIRE_GPS_ATTENDANCE === 'false' ? 'opacity-50' : ''}>
                <Input
                  label="Kinh độ (Longitude) Công ty"
                  value={settingsForm.OFFICE_LNG || ''}
                  disabled={settingsForm.REQUIRE_GPS_ATTENDANCE === 'false'}
                  onChange={(e) => updateField('OFFICE_LNG', e.target.value)}
                />
              </div>
            </div>
            <div className="flex justify-end pt-4">
              <Button onClick={handleSave} isLoading={isLoading}>
                Cập nhật quy định
              </Button>
            </div>
          </CardBody>
        </Card>
      ),
    },
    ...(SHOW_MODULES_TAB
      ? [
          {
            id: 'modules',
            label: 'Bật / Tắt Phân hệ',
            content: (
              <Card className="animate-fade-in">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <ToggleRight className="w-5 h-5 text-brand-500" /> Quản lý trạng thái các Phân hệ (Feature Flags)
                  </CardTitle>
                  <p className="text-xs text-text-sec mt-1 flex items-start gap-1.5">
                    <Info className="w-4 h-4 text-brand-500 shrink-0 mt-0.5" />
                    <span>
                      <strong>Khác với Quản lý Menu Sidebar:</strong> Tắt phân hệ tại đây sẽ <strong>khóa hoàn toàn đường dẫn URL, phím tắt Ctrl+K và ẩn luôn menu</strong> trên toàn hệ thống. Nếu bạn chỉ muốn đổi tên, sắp xếp thứ tự hoặc chọn Role nào được thấy nút trên thanh bên trái, hãy dùng tab <strong>Quản lý Menu Sidebar</strong>.
                    </span>
                  </p>
                </CardHeader>
                <CardBody className="space-y-3">
                  <div className="divide-y divide-border">
                    {FEATURE_FLAGS.map((item) => {
                      const enabled = settingsForm[item.key] !== 'false';
                      return (
                        <div key={item.key} className="py-3 flex items-center justify-between gap-4">
                          <div>
                            <p className="text-sm font-semibold text-text-primary">{item.label}</p>
                            <p className="text-xs text-text-sec">{item.desc}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => updateField(item.key, enabled ? 'false' : 'true')}
                            className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                              enabled ? 'bg-brand-500' : 'bg-gray-300 dark:bg-gray-700'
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
                  <div className="flex justify-end pt-4">
                    <Button onClick={handleSave} isLoading={isLoading}>
                      Lưu trạng thái phân hệ
                    </Button>
                  </div>
                </CardBody>
              </Card>
            ),
          },
        ]
      : []),
    {
      id: 'localization',
      label: 'Khu vực & Định dạng',
      content: (
        <Card className="animate-fade-in">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Globe className="w-5 h-5 text-brand-500" /> Cài đặt hiển thị
            </CardTitle>
          </CardHeader>
          <CardBody className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Múi giờ</label>
                <select
                  value={settingsForm.TIMEZONE || 'Asia/Ho_Chi_Minh (GMT+7)'}
                  onChange={(e) => updateField('TIMEZONE', e.target.value)}
                  className="w-full bg-surface-alt border border-border rounded-lg pl-3 pr-9 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-brand-500/50"
                >
                  <option value="Asia/Ho_Chi_Minh (GMT+7)">Asia/Ho_Chi_Minh (GMT+7)</option>
                  <option value="Asia/Tokyo (GMT+9)">Asia/Tokyo (GMT+9)</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Định dạng ngày</label>
                <select
                  value={settingsForm.DATE_FORMAT || 'DD/MM/YYYY'}
                  onChange={(e) => updateField('DATE_FORMAT', e.target.value)}
                  className="w-full bg-surface-alt border border-border rounded-lg pl-3 pr-9 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-brand-500/50"
                >
                  <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                  <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                  <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end pt-4">
              <Button onClick={handleSave} isLoading={isLoading}>
                Lưu cài đặt
              </Button>
            </div>
          </CardBody>
        </Card>
      ),
    },
    {
      id: 'departments',
      label: 'Phòng ban',
      content: <DepartmentTab />,
    },
    {
      id: 'menus',
      label: 'Quản lý Menu Sidebar',
      content: <MenuManagementTab />,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-end">
        <div>
          <h1 className="text-h2 font-bold mb-1">Cài đặt hệ thống</h1>
          <p className="text-text-sec">Cấu hình thông số toàn cầu cho tổ chức.</p>
        </div>
      </div>

      <Tabs tabs={tabs} defaultTab="general" />
    </div>
  );
}
