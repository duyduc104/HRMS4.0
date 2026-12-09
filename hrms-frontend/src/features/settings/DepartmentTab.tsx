import { useState, useEffect } from 'react';
import { Card, CardHeader, CardTitle, CardBody } from '../../components/ui/Card/Card';
import { Button } from '../../components/ui/Button/Button';
import { Input } from '../../components/ui/Input/Input';
import { Modal } from '../../components/ui/Modal/Modal';
import { Table, type ColumnDef } from '../../components/ui/Table/Table';
import { toast } from '../../stores/useToastStore';
import { Plus, Edit2, Trash2, Building2 } from 'lucide-react';
import api from '../../services/api';

export function DepartmentTab() {
  const [departments, setDepartments] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [editItem, setEditItem] = useState<any>(null);

  const [formData, setFormData] = useState({ name: '', description: '' });

  const fetchDepartments = async () => {
    setIsLoading(true);
    try {
      const res = await api.get('/departments');
      setDepartments(Array.isArray(res.data) ? res.data : res.data?.data || []);
    } catch {
      toast.error('Lỗi khi tải danh sách phòng ban');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchDepartments();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editItem) {
        await api.put(`/departments/${editItem.id}`, formData);
        toast.success('Cập nhật phòng ban thành công');
      } else {
        await api.post('/departments', formData);
        toast.success('Thêm phòng ban thành công');
      }
      setShowModal(false);
      fetchDepartments();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Có lỗi xảy ra');
    }
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm('Bạn có chắc muốn xóa phòng ban này? (Dữ liệu sẽ được xóa mềm)')) return;
    try {
      await api.delete(`/departments/${id}`);
      toast.success('Xóa phòng ban thành công');
      fetchDepartments();
    } catch {
      toast.error('Lỗi khi xóa phòng ban');
    }
  };

  const columns: ColumnDef<any>[] = [
    { accessor: 'id', label: 'ID' },
    { accessor: 'name', label: 'Tên phòng ban', render: (item) => <span className="font-semibold">{item.name}</span> },
    { accessor: 'description', label: 'Mô tả' },
    {
      accessor: 'actions',
      label: 'Hành động',
      render: (item) => (
        <div className="flex gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setEditItem(item);
              setFormData({ name: item.name, description: item.description || '' });
              setShowModal(true);
            }}
            title="Chỉnh sửa"
          >
            <Edit2 className="w-4 h-4 text-blue-500" />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => handleDelete(item.id)} title="Xóa">
            <Trash2 className="w-4 h-4 text-red-500" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <Card className="animate-fade-in rounded-2xl overflow-hidden border-border shadow-sm">
      <CardHeader className="flex flex-row justify-between items-center bg-surface-alt/35 border-b border-border/80">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-400 flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4" />
          </div>
          <div>
            <CardTitle className="text-sm font-bold">Quản lý Phòng ban</CardTitle>
            <p className="text-xs text-text-muted mt-0.5">{departments.length} phòng ban đang hoạt động</p>
          </div>
        </div>
        <Button
          size="sm"
          className="h-9 rounded-xl text-xs font-semibold"
          onClick={() => {
            setEditItem(null);
            setFormData({ name: '', description: '' });
            setShowModal(true);
          }}
        >
          <Plus className="w-3.5 h-3.5 mr-1.5" /> Thêm phòng ban
        </Button>
      </CardHeader>
      <CardBody className="p-0">
        <Table columns={columns} data={departments} isLoading={isLoading} pagination pageSize={10} />
      </CardBody>

      <Modal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        title={editItem ? 'Sửa Phòng ban' : 'Thêm Phòng ban'}
        size="sm"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Tên phòng ban"
            required
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
          />
          <Input
            label="Mô tả"
            value={formData.description}
            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
          />
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="outline" type="button" onClick={() => setShowModal(false)}>
              Hủy
            </Button>
            <Button variant="primary" type="submit">
              Lưu
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}
