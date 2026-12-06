import { Shield } from 'lucide-react';
import { Tabs } from '../../components/ui/Tabs/Tabs';
import { WebFilterTab } from './WebFilterTab';
import { RbactTab } from './RbactTab';
import { SecurityViolationTab } from './SecurityViolationTab';

export function Security() {
  const tabs = [
    {
      id: 'filter',
      label: 'Bảo mật Mạng (Web Filter)',
      content: <WebFilterTab />,
    },
    {
      id: 'rbac',
      label: 'Phân quyền (RBAC)',
      content: <RbactTab />,
    },
    {
      id: 'violations',
      label: 'Giải trình Vi phạm',
      content: <SecurityViolationTab />,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 bg-brand-50 dark:bg-brand-950/40 text-brand-600 dark:text-brand-400 rounded-lg flex items-center justify-center">
          <Shield className="w-6 h-6" />
        </div>
        <div>
          <h1 className="text-h2 font-bold mb-1">Bảo mật & Cấu hình</h1>
          <p className="text-text-sec">Quản lý phân quyền truy cập, theo dõi nhật ký hệ thống.</p>
        </div>
      </div>

      <Tabs tabs={tabs} defaultTab="filter" />
    </div>
  );
}
