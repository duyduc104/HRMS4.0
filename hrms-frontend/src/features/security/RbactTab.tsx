import { useState, useEffect } from 'react';
import { Shield, Users, UserPlus, Check, Search, ShieldCheck } from 'lucide-react';
import { Card } from '../../components/ui/Card/Card';
import { Button } from '../../components/ui/Button/Button';
import { Badge } from '../../components/ui/Badge/Badge';
import { Modal } from '../../components/ui/Modal/Modal';
import { toast } from '../../stores/useToastStore';
import api from '../../services/api';

export function RbactTab() {
  const [roles, setRoles] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Modal 1: View employees in role
  const [isViewRoleModalOpen, setIsViewRoleModalOpen] = useState(false);
  const [selectedRole, setSelectedRole] = useState<any>(null);

  // Modal 2: Assign roles to an employee
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [selectedEmpId, setSelectedEmpId] = useState<string>('');
  const [selectedRoleNames, setSelectedRoleNames] = useState<string[]>(['employee']);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSavingAssign, setIsSavingAssign] = useState(false);

  useEffect(() => {
    fetchInitialData();
  }, []);

  const fetchInitialData = async () => {
    try {
      setLoading(true);
      const [rolesRes, empRes] = await Promise.all([
        api.get('/roles').catch(() => ({ data: [] })),
        api.get('/employees').catch(() => ({ data: [] }))
      ]);

      setRoles(rolesRes.data || []);
      const empList = empRes.data.data || empRes.data || [];
      setEmployees(empList);

      if (empList.length > 0) {
        setSelectedEmpId(empList[0].id.toString());
        const empRoles = (empList[0].roles || []).map((r: any) => r.name);
        setSelectedRoleNames(empRoles.length > 0 ? empRoles : ['employee']);
      }
    } catch (error) {
      console.error('Lỗi khi tải dữ liệu phân quyền:', error);
      toast.error('Lỗi', 'Không thể tải dữ liệu vai trò');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenAssignModal = (emp?: any) => {
    const targetEmp = emp || employees[0];
    if (targetEmp) {
      setSelectedEmpId(targetEmp.id.toString());
      const currentRoles = (targetEmp.roles || []).map((r: any) => r.name);
      setSelectedRoleNames(currentRoles.length > 0 ? currentRoles : ['employee']);
    }
    setIsAssignModalOpen(true);
  };

  const handleSelectEmployeeForAssign = (empId: string) => {
    setSelectedEmpId(empId);
    const emp = employees.find(e => e.id.toString() === empId);
    if (emp) {
      const currentRoles = (emp.roles || []).map((r: any) => r.name);
      setSelectedRoleNames(currentRoles.length > 0 ? currentRoles : ['employee']);
    }
  };

  const toggleRoleSelection = (roleName: string) => {
    if (roleName === 'employee') return; // Always keep baseline employee role
    setSelectedRoleNames(prev => 
      prev.includes(roleName)
        ? prev.filter(r => r !== roleName)
        : [...prev, roleName]
    );
  };

  const handleSaveAssignRoles = async () => {
    if (!selectedEmpId) return;
    setIsSavingAssign(true);
    try {
      await api.put('/roles/assign', {
        employeeId: selectedEmpId,
        roleNames: selectedRoleNames
      });
      toast.success('Thành công', 'Đã cập nhật vai trò nhân viên!');
      setIsAssignModalOpen(false);
      fetchInitialData();
    } catch (error: any) {
      toast.error('Lỗi', error.response?.data?.message || 'Không thể gán vai trò nhân viên');
    } finally {
      setIsSavingAssign(false);
    }
  };

  const handleQuickChangeRole = async (emp: any, newRoleName: string) => {
    try {
      const existingRoleNames = (emp.roles || []).map((r: any) => r.name);
      // Thay thế vai trò đang xem bằng vai trò mới nhưng giữ lại các vai trò khác đang có
      const keptRoles = existingRoleNames.filter((name: string) => name !== selectedRole?.name);
      const nextRoles = Array.from(new Set([newRoleName, ...keptRoles, 'employee']));
      await api.put('/roles/assign', {
        employeeId: emp.id.toString(),
        roleNames: nextRoles
      });
      toast.success('Thành công', 'Đã cập nhật vai trò nhân viên!');
      fetchInitialData();
    } catch (err: any) {
      toast.error('Lỗi', err.response?.data?.message || 'Không thể đổi vai trò');
    }
  };

  const filteredEmployees = employees.filter(e => 
    e.fullName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    e.code?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    e.department?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const selectedEmp = employees.find(e => e.id.toString() === selectedEmpId);

  return (
    <div className="space-y-6">
      
      {/* Top Action Bar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-surface p-4 rounded-2xl border border-border shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-sm text-text-primary">
              Quản lý Vai trò Hệ thống (RBAC)
            </h3>
            <p className="text-xs text-text-muted mt-0.5">
              Phân quyền vai trò truy cập cho từng nhân sự trong tổ chức.
            </p>
          </div>
        </div>

        <Button size="sm" className="h-9 rounded-xl text-xs font-semibold shrink-0" onClick={() => handleOpenAssignModal()}>
          <UserPlus className="w-3.5 h-3.5 mr-1.5" /> Phân vai trò
        </Button>
      </div>

      {loading ? (
        <div className="p-12 text-center text-sm text-text-muted animate-pulse">Đang tải vai trò hệ thống...</div>
      ) : (
        /* Role Cards Grid */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {roles.map((role) => {
            const roleEmps = employees.filter(e => (e.roles || []).some((r: any) => r.name === role.name));
            return (
              <Card key={role.id} className="p-5 rounded-2xl flex flex-col justify-between hover:shadow-md hover:border-brand-500/30 transition-all border border-border">
                <div>
                  <div className="flex justify-between items-start mb-3.5">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                      role.name === 'admin'
                        ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                        : role.name === 'hr_manager'
                        ? 'bg-violet-500/12 text-violet-600 dark:text-violet-400'
                        : role.name === 'department_manager'
                        ? 'bg-amber-500/12 text-amber-600 dark:text-amber-400'
                        : role.name === 'team_lead'
                        ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                        : 'bg-brand-500/12 text-brand-600 dark:text-brand-400'
                    }`}>
                      <Shield className="w-5 h-5" />
                    </div>
                    <Badge variant={role.name === 'admin' ? 'danger' : 'info'}>
                      {roleEmps.length} nhân viên
                    </Badge>
                  </div>

                  <h3 className="font-bold text-base text-text-primary mb-1">{role.displayName || role.name}</h3>
                  <p className="text-xs text-text-sec leading-relaxed min-h-[36px]">{role.description || 'Vai trò hệ thống'}</p>
                </div>

                <div className="mt-4 pt-3.5 border-t border-border/70">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full rounded-xl text-xs text-brand-600 dark:text-brand-400 hover:bg-brand-500/10 font-semibold"
                    onClick={() => { setSelectedRole(role); setIsViewRoleModalOpen(true); }}
                  >
                    <Users className="w-3.5 h-3.5 mr-1.5" /> Xem nhân viên ({roleEmps.length})
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Modal 1: View Employees in Selected Role */}
      {isViewRoleModalOpen && selectedRole && (
        <Modal 
          isOpen={isViewRoleModalOpen} 
          onClose={() => setIsViewRoleModalOpen(false)} 
          title={`Danh sách nhân viên vai trò: ${selectedRole.displayName || selectedRole.name}`}
        >
          <div className="space-y-4">
            <p className="text-xs text-text-sec">{selectedRole.description}</p>
            <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
              {employees
                .filter(e => (e.roles || []).some((r: any) => r.name === selectedRole.name))
                .map(emp => (
                  <div key={emp.id} className="p-3 bg-surface-alt rounded-xl flex items-center justify-between gap-4 text-sm border border-border">
                    <div>
                      <p className="font-semibold text-text-primary">{emp.fullName || emp.name}</p>
                      <p className="text-xs text-text-sec">{emp.email} &middot; {emp.department || 'Nhân sự'}</p>
                    </div>

                    <div className="flex items-center gap-2">
                      <select 
                        className="text-xs h-8 pl-2.5 pr-8 rounded-lg border border-border bg-surface text-text-primary font-medium"
                        value={selectedRole.name}
                        onChange={(e) => handleQuickChangeRole(emp, e.target.value)}
                      >
                        <option value="admin">Admin</option>
                        <option value="hr_manager">HR Manager</option>
                        <option value="department_manager">Department Manager (Trưởng phòng)</option>
                        <option value="team_lead">Team Lead (Trưởng nhóm)</option>
                        <option value="accountant">Accountant (Kế toán)</option>
                        <option value="employee">Employee</option>
                      </select>
                    </div>
                  </div>
                ))}

              {employees.filter(e => (e.roles || []).some((r: any) => r.name === selectedRole.name)).length === 0 && (
                <div className="p-8 text-center text-xs text-text-muted">Chưa có nhân viên nào thuộc vai trò này.</div>
              )}
            </div>
          </div>
        </Modal>
      )}

      {/* Modal 2: Assign Roles to Employee */}
      {isAssignModalOpen && (
        <Modal 
          isOpen={isAssignModalOpen} 
          onClose={() => setIsAssignModalOpen(false)} 
          title="Phân vai trò cho nhân viên"
        >
          <div className="space-y-5">
            {/* Employee Selector */}
            <div>
              <label className="block text-xs font-bold text-text-sec uppercase mb-1.5">Chọn nhân viên:</label>
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
                  <input
                    type="text"
                    placeholder="Tìm theo tên, mã hoặc phòng ban..."
                    className="w-full h-9 pl-9 pr-3 rounded-lg border border-border bg-surface text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

                <select
                  className="w-full h-10 px-3 rounded-xl border border-border bg-surface text-sm font-semibold text-brand-600 focus:ring-2 focus:ring-brand-500"
                  value={selectedEmpId}
                  onChange={(e) => handleSelectEmployeeForAssign(e.target.value)}
                >
                  {filteredEmployees.map(emp => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName || emp.name} ({emp.department || 'Nhân sự'})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Role Checkboxes */}
            {selectedEmp && (
              <div className="space-y-3 pt-2 border-t border-border">
                <label className="block text-xs font-bold text-text-sec uppercase">
                  Chọn vai trò gán cho [{selectedEmp.fullName || selectedEmp.name}]:
                </label>

                <div className="space-y-2">
                  {[
                    { name: 'admin', label: 'Admin (Ban Giám Đốc)', desc: 'Toàn quyền quản trị hệ thống, theo dõi đơn từ toàn cục' },
                    { name: 'hr_manager', label: 'HR Manager', desc: 'Quản lý nhân sự, lương & báo cáo' },
                    { name: 'department_manager', label: 'Department Manager (Trưởng phòng)', desc: 'Phê duyệt hoàn tất đơn từ Cấp 2 & quản lý phòng ban' },
                    { name: 'team_lead', label: 'Team Lead (Trưởng nhóm)', desc: 'Xét duyệt bước đầu đơn nghỉ phép & giải trình Cấp 1' },
                    { name: 'accountant', label: 'Accountant (Kế toán)', desc: 'Quản lý bảng lương, ứng lương & xuất báo cáo' },
                    { name: 'employee', label: 'Employee', desc: 'Quyền nhân viên cơ bản (Mặc định)' }
                  ].map(r => {
                    const isChecked = selectedRoleNames.includes(r.name);
                    const isDefault = r.name === 'employee';
                    return (
                      <label 
                        key={r.name}
                        onClick={() => toggleRoleSelection(r.name)}
                        className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                          isChecked 
                            ? 'bg-brand-50 dark:bg-brand-900/20 border-brand-300 dark:border-brand-700' 
                            : 'bg-surface-alt border-border hover:border-brand-300'
                        }`}
                      >
                        <div className={`mt-0.5 w-5 h-5 rounded flex items-center justify-center border transition-colors ${
                          isChecked ? 'bg-brand-600 border-brand-600 text-white' : 'border-border bg-surface'
                        }`}>
                          {isChecked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </div>

                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-text-primary">{r.label}</span>
                            {isDefault && <Badge variant="info">Baseline</Badge>}
                          </div>
                          <p className="text-xs text-text-sec mt-0.5">{r.desc}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex justify-end gap-3 pt-4 border-t border-border">
              <Button variant="outline" onClick={() => setIsAssignModalOpen(false)}>Hủy</Button>
              <Button onClick={handleSaveAssignRoles} isLoading={isSavingAssign}>
                <Check className="w-4 h-4 mr-1.5" /> Lưu Phân Vai Trò
              </Button>
            </div>
          </div>
        </Modal>
      )}

    </div>
  );
}
