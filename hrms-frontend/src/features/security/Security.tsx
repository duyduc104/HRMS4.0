import { useState } from 'react';
import { Shield, GlobeLock, ShieldCheck, ShieldAlert } from 'lucide-react';
import { WebFilterTab } from './WebFilterTab';
import { RbactTab } from './RbactTab';
import { SecurityViolationTab } from './SecurityViolationTab';

type SecurityTabId = 'filter' | 'rbac' | 'violations';

export function Security() {
  const [activeTab, setActiveTab] = useState<SecurityTabId>('filter');

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-md shadow-brand-500/20 shrink-0">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-text-primary tracking-tight">
              Bảo mật & Cấu hình
            </h1>
            <p className="text-xs text-text-muted mt-0.5">
              Giám sát truy cập mạng, quản lý phân quyền hệ thống và xử lý giải trình vi phạm
            </p>
          </div>
        </div>

        {/* Segmented Pill Tabs */}
        <div className="inline-flex p-1 bg-surface-alt border border-border/80 rounded-2xl gap-1 flex-wrap">
          <button
            type="button"
            onClick={() => setActiveTab('filter')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all inline-flex items-center gap-2 ${
              activeTab === 'filter'
                ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
                : 'text-text-sec hover:text-text-primary'
            }`}
          >
            <GlobeLock className="w-3.5 h-3.5" />
            Bảo mật Mạng
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('rbac')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all inline-flex items-center gap-2 ${
              activeTab === 'rbac'
                ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
                : 'text-text-sec hover:text-text-primary'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Phân quyền (RBAC)
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('violations')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all inline-flex items-center gap-2 ${
              activeTab === 'violations'
                ? 'bg-surface text-brand-600 dark:text-brand-400 shadow-xs ring-1 ring-border'
                : 'text-text-sec hover:text-text-primary'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Giải trình Vi phạm
          </button>
        </div>
      </div>

      {/* Tab Content */}
      <div className="animate-fade-in">
        {activeTab === 'filter' && <WebFilterTab />}
        {activeTab === 'rbac' && <RbactTab />}
        {activeTab === 'violations' && <SecurityViolationTab />}
      </div>
    </div>
  );
}
