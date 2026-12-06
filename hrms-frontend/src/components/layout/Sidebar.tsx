import { useEffect, useMemo, useState } from 'react';
import { clsx } from 'clsx';
import {
  LayoutDashboard,
  Users,
  CalendarClock,
  Target,
  Wallet,
  Settings,
  Shield,
  MessageSquare,
  Rocket,
  FileText,
  X,
  CalendarDays,
  BookOpen,
  HelpCircle,
  Bot,
  Search,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  LogOut,
} from 'lucide-react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/useAuthStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useMenuStore } from '../../stores/useMenuStore';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
}

// Icon Map để chuyển từ Tên chuỗi (string) trong DB sang Icon Component Lucide
const ICON_MAP: Record<string, any> = {
  LayoutDashboard,
  Users,
  CalendarClock,
  Target,
  Wallet,
  Settings,
  Shield,
  MessageSquare,
  Rocket,
  FileText,
  CalendarDays,
  BookOpen,
  Bot,
};

const ROLE_LABELS: Record<string, string> = {
  admin: 'Quản trị viên',
  hr_manager: 'Quản lý HR',
  department_manager: 'Trưởng phòng',
  team_lead: 'Trưởng nhóm',
  accountant: 'Kế toán',
  employee: 'Nhân viên',
};

const AVATAR_GRADIENTS = [
  'from-brand-500 to-indigo-600',
  'from-emerald-500 to-teal-600',
  'from-violet-500 to-purple-600',
  'from-amber-500 to-orange-600',
  'from-rose-500 to-pink-600',
  'from-sky-500 to-blue-600',
];

function getAvatarGradient(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_GRADIENTS[Math.abs(hash) % AVATAR_GRADIENTS.length];
}

function getInitials(name: string) {
  const parts = (name || 'U').trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function normalizeVietnamese(str: string) {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function Sidebar({
  isOpen,
  onClose,
  isCollapsed = false,
  onToggleCollapse,
}: SidebarProps) {
  const { user, logout } = useAuthStore();
  const { settings, fetchSettings } = useSettingsStore();
  const { menuGroups, loading, fetchMenus } = useMenuStore();
  const navigate = useNavigate();

  const [menuQuery, setMenuQuery] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (user?.id) {
      fetchSettings();
      fetchMenus();
    }
  }, [user?.id, fetchSettings, fetchMenus]);

  const filteredGroups = useMemo(() => {
    const q = normalizeVietnamese(menuQuery.trim());
    if (!q) return menuGroups;
    return menuGroups
      .map((group) => ({
        ...group,
        items: group.items.filter(
          (item) =>
            normalizeVietnamese(item.title).includes(q) ||
            normalizeVietnamese(group.title).includes(q)
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [menuGroups, menuQuery]);

  const toggleGroup = (title: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [title]: !prev[title] }));
  };

  const displayName = user?.fullName || user?.name || user?.email || 'Người dùng';
  const roleLabel =
    (user?.role && ROLE_LABELS[user.role]) ||
    user?.role?.replace(/_/g, ' ') ||
    'Nhân viên';
  const avatarGradient = getAvatarGradient(displayName);

  const handleLogout = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    logout();
    navigate('/login');
  };

  return (
    <>
      {/* Mobile overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/45 backdrop-blur-xs z-40 lg:hidden transition-opacity"
          onClick={onClose}
        />
      )}

      <aside
        className={clsx(
          'fixed left-0 top-0 h-full bg-surface/95 backdrop-blur-xl border-r border-border/80 z-50 transition-all duration-300 flex flex-col select-none',
          isCollapsed ? 'w-64 lg:w-[76px]' : 'w-64',
          isOpen ? 'translate-x-0 shadow-2xl lg:shadow-none' : '-translate-x-full lg:translate-x-0'
        )}
      >
        {/* Brand Header (aligned with Topbar h-16) */}
        <div
          className={clsx(
            'h-16 flex items-center border-b border-border/70 shrink-0 transition-all',
            isCollapsed ? 'justify-between px-4 lg:justify-center lg:px-2' : 'justify-between px-4'
          )}
        >
          <NavLink
            to="/"
            onClick={onClose}
            className={clsx(
              'flex items-center gap-3 min-w-0 group',
              isCollapsed && 'lg:justify-center'
            )}
            title={isCollapsed ? `HRMS — ${settings.APP_NAME || 'Human Resource'}` : undefined}
          >
            <div className="relative w-9 h-9 bg-gradient-to-br from-brand-500 to-brand-700 text-white rounded-xl flex items-center justify-center shadow-md shadow-brand-500/25 shrink-0 group-hover:scale-105 transition-transform">
              <Shield className="w-[18px] h-[18px] text-white" />
              <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-surface flex items-center justify-center">
                <Sparkles className="w-2 h-2 text-brand-500" />
              </span>
            </div>
            <div className={clsx('min-w-0', isCollapsed && 'lg:hidden')}>
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-text-primary text-[15px] tracking-tight leading-none">
                  HRMS
                </span>
                <span className="px-1.5 py-0.5 rounded-md bg-brand-50 dark:bg-brand-500/15 text-brand-600 dark:text-brand-400 text-[9px] font-bold tracking-wider uppercase leading-none">
                  4.0
                </span>
              </div>
              <span className="block text-[11px] text-text-muted font-medium truncate mt-0.5">
                {settings.APP_NAME || 'Human Resource'}
              </span>
            </div>
          </NavLink>

          {/* Mobile close button */}
          <button
            onClick={onClose}
            className="lg:hidden p-1.5 rounded-xl hover:bg-surface-alt text-text-muted hover:text-text-primary transition-colors"
            aria-label="Đóng menu"
          >
            <X className="w-4 h-4" />
          </button>

          {/* Desktop collapse toggle */}
          {onToggleCollapse && !isCollapsed && (
            <button
              onClick={onToggleCollapse}
              className="hidden lg:flex p-1.5 rounded-xl text-text-muted hover:text-text-primary hover:bg-surface-alt transition-colors"
              title="Thu gọn thanh bên"
              aria-label="Thu gọn thanh bên"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Expand button when collapsed on desktop */}
        {onToggleCollapse && isCollapsed && (
          <div className="hidden lg:flex justify-center pt-3 pb-1 shrink-0">
            <button
              onClick={onToggleCollapse}
              className="w-10 h-9 rounded-xl flex items-center justify-center text-text-muted hover:text-brand-600 hover:bg-brand-50/70 dark:hover:bg-brand-500/10 transition-colors"
              title="Mở rộng thanh bên"
              aria-label="Mở rộng thanh bên"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Quick Menu Filter (hidden when collapsed on desktop) */}
        <div className={clsx('px-3 pt-3 pb-1 shrink-0', isCollapsed && 'lg:hidden')}>
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-text-muted absolute left-3 pointer-events-none" />
            <input
              type="text"
              value={menuQuery}
              onChange={(e) => setMenuQuery(e.target.value)}
              placeholder="Lọc nhanh menu..."
              className="w-full h-8 pl-8 pr-7 text-xs bg-surface-alt/70 hover:bg-surface-alt focus:bg-surface border border-border/60 focus:border-brand-500/50 rounded-full text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-brand-500/15 transition-all"
            />
            {menuQuery && (
              <button
                onClick={() => setMenuQuery('')}
                className="absolute right-2 p-0.5 rounded-full text-text-muted hover:text-text-primary hover:bg-surface-alt transition-colors"
                aria-label="Xóa bộ lọc"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Navigation List */}
        <nav
          className={clsx(
            'flex-1 overflow-y-auto py-3 space-y-4 scrollbar-thin',
            isCollapsed ? 'px-3 lg:px-2' : 'px-3'
          )}
        >
          {loading && menuGroups.length === 0 ? (
            <div className="space-y-4 px-1">
              {[1, 2, 3].map((g) => (
                <div key={g} className="space-y-1.5">
                  <div className={clsx('h-2.5 w-16 rounded-full bg-surface-alt animate-pulse ml-2', isCollapsed && 'lg:hidden')} />
                  {[1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className={clsx(
                        'h-9 rounded-xl bg-surface-alt/70 animate-pulse',
                        isCollapsed && 'lg:w-11 lg:mx-auto'
                      )}
                    />
                  ))}
                </div>
              ))}
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className={clsx('px-3 py-8 text-center', isCollapsed && 'lg:hidden')}>
              <p className="text-xs font-medium text-text-sec">Không tìm thấy mục nào</p>
              <p className="text-[11px] text-text-muted mt-1">Thử từ khóa khác nhé</p>
            </div>
          ) : (
            filteredGroups.map((group, groupIdx) => {
              const isGroupFolded = !menuQuery && !!collapsedGroups[group.title];
              return (
                <div key={group.title}>
                  {/* Group Header (expanded) */}
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.title)}
                    className={clsx(
                      'w-full flex items-center justify-between px-2.5 mb-1.5 group/hdr text-left',
                      isCollapsed && 'lg:hidden'
                    )}
                  >
                    <span className="text-[10.5px] font-bold text-text-muted/85 uppercase tracking-[0.08em] group-hover/hdr:text-text-sec transition-colors">
                      {group.title}
                    </span>
                    <ChevronDown
                      className={clsx(
                        'w-3 h-3 text-text-muted/70 transition-transform duration-200',
                        isGroupFolded && '-rotate-90'
                      )}
                    />
                  </button>

                  {/* Subtle Divider when collapsed on desktop */}
                  {isCollapsed && groupIdx > 0 && (
                    <div className="hidden lg:block w-7 h-px bg-border/70 mx-auto mb-3" />
                  )}

                  {/* Group Items */}
                  {(!isGroupFolded || isCollapsed) && (
                    <div className="space-y-0.5">
                      {group.items.map((item) => {
                        const IconComp = ICON_MAP[item.icon] || HelpCircle;
                        return (
                          <NavLink
                            key={item.path}
                            to={item.path}
                            end={item.path === '/'}
                            onClick={onClose}
                            title={isCollapsed ? item.title : undefined}
                            className={({ isActive }) =>
                              clsx(
                                'relative flex items-center rounded-xl text-[13.5px] transition-all duration-150 group/item',
                                isCollapsed
                                  ? 'gap-3 px-2.5 py-2 lg:justify-center lg:px-0 lg:w-11 lg:h-11 lg:mx-auto'
                                  : 'gap-3 px-2.5 py-2',
                                isActive
                                  ? 'bg-brand-50/90 dark:bg-brand-500/15 text-brand-600 dark:text-brand-400 font-semibold ring-1 ring-brand-500/20 shadow-xs'
                                  : 'text-text-sec font-medium hover:bg-surface-alt/80 hover:text-text-primary'
                              )
                            }
                          >
                            {({ isActive }) => (
                              <>
                                {/* Left active indicator pill */}
                                <span
                                  className={clsx(
                                    'absolute left-0 top-1/2 -translate-y-1/2 w-[3px] rounded-r-full transition-all duration-200',
                                    isActive
                                      ? 'h-5 bg-brand-600 dark:bg-brand-400 opacity-100'
                                      : 'h-0 bg-brand-500 opacity-0'
                                  )}
                                />

                                <span
                                  className={clsx(
                                    'w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-colors',
                                    isActive
                                      ? 'bg-brand-500/12 dark:bg-brand-400/15 text-brand-600 dark:text-brand-400'
                                      : 'text-text-muted group-hover/item:text-text-primary group-hover/item:bg-surface/80'
                                  )}
                                >
                                  <IconComp className="w-4 h-4" />
                                </span>

                                <span
                                  className={clsx(
                                    'truncate flex-1 leading-snug',
                                    isCollapsed && 'lg:hidden'
                                  )}
                                >
                                  {item.title}
                                </span>

                                {isActive && (
                                  <span
                                    className={clsx(
                                      'w-1.5 h-1.5 rounded-full bg-brand-500 dark:bg-brand-400 shrink-0',
                                      isCollapsed && 'lg:hidden'
                                    )}
                                  />
                                )}
                              </>
                            )}
                          </NavLink>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </nav>

        {/* User Profile Footer Card */}
        <div
          className={clsx(
            'border-t border-border/70 shrink-0',
            isCollapsed ? 'p-3 lg:p-2.5' : 'p-3'
          )}
        >
          <NavLink
            to="/profile"
            onClick={onClose}
            title={isCollapsed ? `${displayName} (${roleLabel})` : undefined}
            className={({ isActive }) =>
              clsx(
                'flex items-center rounded-2xl border transition-all duration-150 group/profile',
                isCollapsed
                  ? 'gap-2.5 p-2 lg:justify-center lg:p-1.5 lg:border-transparent lg:hover:bg-surface-alt'
                  : 'gap-2.5 p-2',
                isActive
                  ? 'bg-brand-50/70 dark:bg-brand-500/10 border-brand-500/25'
                  : 'bg-surface-alt/55 hover:bg-surface-alt border-border/60'
              )
            }
          >
            <div className="relative shrink-0">
              <div
                className={clsx(
                  'w-9 h-9 rounded-xl bg-gradient-to-br text-white flex items-center justify-center text-xs font-bold shadow-sm',
                  avatarGradient
                )}
              >
                {getInitials(displayName)}
              </div>
              <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-surface" />
            </div>

            <div className={clsx('flex-1 min-w-0', isCollapsed && 'lg:hidden')}>
              <p className="text-xs font-semibold text-text-primary truncate leading-tight">
                {displayName}
              </p>
              <p className="text-[10.5px] text-text-muted truncate mt-0.5">
                {roleLabel}
              </p>
            </div>

            <div className={clsx('flex items-center gap-0.5 shrink-0', isCollapsed && 'lg:hidden')}>
              <button
                type="button"
                onClick={handleLogout}
                title="Đăng xuất"
                aria-label="Đăng xuất"
                className="p-1.5 rounded-lg text-text-muted hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
              <ChevronRight className="w-3.5 h-3.5 text-text-muted/60 group-hover/profile:translate-x-0.5 transition-transform" />
            </div>
          </NavLink>
        </div>
      </aside>
    </>
  );
}
