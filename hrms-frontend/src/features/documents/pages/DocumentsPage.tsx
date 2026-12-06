import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  useDocuments,
  useDeleteDocument,
  useMultiDocAISession,
  useSaveMultiDocAISelection,
  useAskAIMultiDocuments,
  useClearMultiDocAISession,
} from '../hooks/useDocuments';
import { DocumentList } from '../components/DocumentList';
import { UploadDocumentModal } from '../components/UploadDocumentModal';
import { DocumentViewerModal } from '../components/DocumentViewerModal';
import { MultiDocumentAIChatModal } from '../components/MultiDocumentAIChatModal';
import { CategoryTree } from '../components/CategoryTree';
import type { Document, MultiDocChatMessage } from '../api/documentApi';
import { documentCategoryApi } from '../api/documentCategoryApi';
import { useDocumentCategories } from '../hooks/useDocumentCategories';
import { Search, Plus, FileText, Bot, ArrowLeft, ArrowRight, X, Trash2 } from 'lucide-react';
import { toast } from '../../../stores/useToastStore';
import { useAuthStore } from '../../../stores/useAuthStore';

const MAX_MULTI_AI_DOCS = 4;

function extractLoginSessionKey(userId?: string, token?: string | null): string {
  if (!userId || !token) return '';
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    const loginId = payload.loginTime || payload.iat || 'default';
    return `${userId}_${loginId}`;
  } catch {
    return `${userId}_default`;
  }
}

export const DocumentsPage: React.FC = () => {
  const { user, token } = useAuthStore();
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [selectedDocument, setSelectedDocument] = useState<Document | null>(null);
  const [documentToDelete, setDocumentToDelete] = useState<Document | null>(null);
  const [isMultiAIModalOpen, setIsMultiAIModalOpen] = useState(false);

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);

  // Khóa phiên đăng nhập duy nhất (đổi ngay khi đăng xuất / đăng nhập lại)
  const sessionScopeKey = useMemo(
    () => extractLoginSessionKey(user?.id, token),
    [user?.id, token]
  );
  const storageKey = sessionScopeKey ? `hrms_doc_ai_${sessionScopeKey}` : '';

  const [selectedAIDocs, setSelectedAIDocs] = useState<Document[]>([]);
  const [multiDocMessages, setMultiDocMessages] = useState<MultiDocChatMessage[]>([]);
  const hydratedScopeRef = useRef<string>('');

  // Kiểm tra quyền quản lý danh mục (Admin, HR Manager, Department Manager)
  const canManageCategories = React.useMemo(() => {
    if (!user) return false;
    const userRole = (user.role || '').toLowerCase().replace(/\s+/g, '_');
    const userRoles = (user.roles || []).map((r: any) =>
      (typeof r === 'string' ? r : r.name || r.code || '').toLowerCase().replace(/\s+/g, '_')
    );
    const allRoles = [userRole, ...userRoles];
    return allRoles.some((r) => ['admin', 'hr_manager', 'department_manager'].includes(r));
  }, [user]);

  // Category Creation / Edit State
  const { categories, refetch: refetchCategories } = useDocumentCategories();
  const [isCreateCategoryOpen, setIsCreateCategoryOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<{ id: string; name: string; parentId?: string | null } | null>(null);
  const [categoryParentId, setCategoryParentId] = useState<string | null>(null);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [isCreatingCategory, setIsCreatingCategory] = useState(false);

  // Debounce search input
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(searchTerm);
    }, 500);
    return () => clearTimeout(handler);
  }, [searchTerm]);

  const { data: documents = [], isLoading, refetch: refetchDocuments } = useDocuments(
    debouncedSearch,
    selectedCategoryId
  );
  const deleteDocumentMutation = useDeleteDocument();

  // Multi-document AI Session hooks
  const { data: remoteSession } = useMultiDocAISession(sessionScopeKey);
  const saveSelectionMutation = useSaveMultiDocAISelection();
  const askMultiAIMutation = useAskAIMultiDocuments();
  const clearSessionMutation = useClearMultiDocAISession();

  // Khôi phục tạm từ sessionStorage của phiên đăng nhập hiện tại để hiển thị tức thì
  useEffect(() => {
    if (!storageKey) {
      setSelectedAIDocs([]);
      setMultiDocMessages([]);
      hydratedScopeRef.current = '';
      return;
    }
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.selectedDocs)) {
          setSelectedAIDocs(parsed.selectedDocs.slice(0, MAX_MULTI_AI_DOCS));
        }
        if (Array.isArray(parsed.messages)) {
          setMultiDocMessages(parsed.messages);
        }
      } else {
        setSelectedAIDocs([]);
        setMultiDocMessages([]);
      }
    } catch {
      setSelectedAIDocs([]);
      setMultiDocMessages([]);
    }
  }, [storageKey]);

  // Đồng bộ từ Redis session trên server khi tải xong lần đầu của phiên đăng nhập
  useEffect(() => {
    if (!remoteSession || !sessionScopeKey) return;
    if (hydratedScopeRef.current === sessionScopeKey) return;
    hydratedScopeRef.current = sessionScopeKey;

    if (
      (Array.isArray(remoteSession.documents) && remoteSession.documents.length > 0) ||
      (Array.isArray(remoteSession.messages) && remoteSession.messages.length > 0)
    ) {
      setSelectedAIDocs(remoteSession.documents.slice(0, MAX_MULTI_AI_DOCS));
      setMultiDocMessages(remoteSession.messages);
    }
  }, [remoteSession, sessionScopeKey]);

  // Lưu bản sao nhẹ vào sessionStorage của tab hiện tại theo đúng khóa phiên đăng nhập
  useEffect(() => {
    if (!storageKey) return;
    try {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({
          selectedDocs: selectedAIDocs,
          messages: multiDocMessages,
        })
      );
    } catch {}
  }, [storageKey, selectedAIDocs, multiDocMessages]);

  const updateSelectedAIDocs = useCallback(
    (nextDocs: Document[]) => {
      const trimmed = nextDocs.slice(0, MAX_MULTI_AI_DOCS);
      setSelectedAIDocs(trimmed);
      saveSelectionMutation.mutate(trimmed.map((d) => d.id));
    },
    [saveSelectionMutation]
  );

  const handleToggleSelectAI = useCallback(
    (doc: Document) => {
      const exists = selectedAIDocs.some((d) => d.id === doc.id);
      if (exists) {
        updateSelectedAIDocs(selectedAIDocs.filter((d) => d.id !== doc.id));
        return;
      }
      if (selectedAIDocs.length >= MAX_MULTI_AI_DOCS) {
        toast.warning(`Bạn chỉ có thể chọn tối đa ${MAX_MULTI_AI_DOCS} văn bản cùng lúc để hỏi AI.`);
        return;
      }
      updateSelectedAIDocs([...selectedAIDocs, doc]);
    },
    [selectedAIDocs, updateSelectedAIDocs]
  );

  const handleMoveSelectedDoc = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= selectedAIDocs.length) return;
    const next = [...selectedAIDocs];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    updateSelectedAIDocs(next);
  };

  const handleSendMultiAIQuestion = (question: string) => {
    if (selectedAIDocs.length === 0 || askMultiAIMutation.isPending) return;

    const optimisticUserMsg: MultiDocChatMessage = {
      id: `local-u-${Date.now()}`,
      sender: 'user',
      text: question,
      createdAt: new Date().toISOString(),
    };
    const previousHistory = multiDocMessages;
    setMultiDocMessages((prev) => [...prev, optimisticUserMsg]);

    askMultiAIMutation.mutate(
      {
        documentIds: selectedAIDocs.map((d) => d.id),
        question,
        history: previousHistory,
      },
      {
        onSuccess: (data) => {
          if (Array.isArray(data.messages) && data.messages.length > 0) {
            setMultiDocMessages(data.messages);
          } else {
            setMultiDocMessages((prev) => [
              ...prev,
              {
                id: `local-a-${Date.now()}`,
                sender: 'ai',
                text: data.answer,
                createdAt: new Date().toISOString(),
              },
            ]);
          }
        },
        onError: (err: any) => {
          const errMsg =
            err?.response?.data?.message || 'Xin lỗi, đã có lỗi xảy ra khi hỏi AI. Vui lòng thử lại.';
          setMultiDocMessages((prev) => [
            ...prev,
            {
              id: `local-err-${Date.now()}`,
              sender: 'ai',
              text: `❌ ${errMsg}`,
              createdAt: new Date().toISOString(),
            },
          ]);
        },
      }
    );
  };

  const handleClearMultiAISession = (keepSelection: boolean) => {
    clearSessionMutation.mutate(keepSelection, {
      onSuccess: () => {
        setMultiDocMessages([]);
        if (!keepSelection) {
          setSelectedAIDocs([]);
          if (storageKey) {
            sessionStorage.removeItem(storageKey);
          }
        }
        toast.success(
          keepSelection
            ? 'Đã xóa lịch sử trò chuyện AI của phiên này'
            : 'Đã xóa toàn bộ phiên trò chuyện & bỏ chọn văn bản'
        );
      },
      onError: () => {
        // Kể cả khi mạng lỗi vẫn cho phép dọn trên client để người dùng dùng mới ngay
        setMultiDocMessages([]);
        if (!keepSelection) {
          setSelectedAIDocs([]);
          if (storageKey) {
            sessionStorage.removeItem(storageKey);
          }
        }
        toast.info('Đã làm mới phiên trò chuyện trên trình duyệt');
      },
    });
  };

  const handleDeleteDocumentClick = (doc: Document) => {
    setDocumentToDelete(doc);
  };

  const confirmDeleteDocument = () => {
    if (!documentToDelete) return;
    const deletedId = documentToDelete.id;
    deleteDocumentMutation.mutate(deletedId, {
      onSuccess: () => {
        toast.success('Đã xóa tài liệu thành công');
        if (selectedAIDocs.some((d) => d.id === deletedId)) {
          updateSelectedAIDocs(selectedAIDocs.filter((d) => d.id !== deletedId));
        }
        setDocumentToDelete(null);
      },
      onError: (error: any) => {
        toast.error(error?.response?.data?.message || 'Lỗi khi xóa tài liệu');
        setDocumentToDelete(null);
      },
    });
  };

  const handleCreateCategoryClick = (parentId: string | null) => {
    if (!canManageCategories) {
      toast.error('Bạn không có quyền quản lý danh mục tài liệu');
      return;
    }
    setEditingCategory(null);
    setCategoryParentId(parentId);
    setNewCategoryName('');
    setIsCreateCategoryOpen(true);
  };

  const handleEditCategoryClick = (cat: { id: string; name: string; parentId?: string | null }) => {
    if (!canManageCategories) return;
    setEditingCategory(cat);
    setCategoryParentId(cat.parentId || null);
    setNewCategoryName(cat.name);
    setIsCreateCategoryOpen(true);
  };

  const handleDeleteCategoryClick = async (cat: { id: string; name: string }) => {
    if (!canManageCategories) return;
    if (!window.confirm(`Bạn có chắc muốn xóa danh mục "${cat.name}" không?`)) return;
    try {
      await documentCategoryApi.deleteCategory(cat.id);
      if (selectedCategoryId === cat.id) {
        setSelectedCategoryId(null);
      }
      refetchCategories();
      refetchDocuments();
      toast.success('Đã xóa danh mục thành công');
    } catch (error: any) {
      toast.error(error?.response?.data?.message || 'Không thể xóa danh mục này');
    }
  };

  const submitCreateCategory = async () => {
    if (!newCategoryName.trim()) return;
    if (!canManageCategories) {
      toast.error('Bạn không có quyền quản lý danh mục tài liệu');
      return;
    }
    try {
      setIsCreatingCategory(true);
      if (editingCategory) {
        await documentCategoryApi.updateCategory(editingCategory.id, {
          name: newCategoryName.trim(),
          parentId: editingCategory.parentId ?? null,
        });
        toast.success('Đổi tên danh mục thành công');
      } else {
        await documentCategoryApi.createCategory({
          name: newCategoryName.trim(),
          parentId: categoryParentId,
        });
        toast.success('Tạo danh mục thành công');
      }
      setIsCreateCategoryOpen(false);
      setEditingCategory(null);
      refetchCategories();
    } catch (error) {
      console.error('Lỗi lưu danh mục', error);
      toast.error(editingCategory ? 'Cập nhật danh mục thất bại' : 'Tạo danh mục thất bại');
    } finally {
      setIsCreatingCategory(false);
    }
  };

  const selectedAIDocIds = useMemo(() => selectedAIDocs.map((d) => d.id), [selectedAIDocs]);

  return (
    <div className="p-6 max-w-7xl mx-auto h-full flex flex-col">
      {/* Header section */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center">
            <FileText className="w-7 h-7 mr-2 text-blue-600" />
            Kho Tài Liệu AI
          </h1>
          <p className="text-gray-500 text-sm mt-1">
            Quản lý, tìm kiếm thông minh và chọn từ 1–4 văn bản theo thứ tự để hỏi đáp AI cùng lúc.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full md:w-auto">
          <div className="relative w-full sm:w-72">
            <input
              type="text"
              placeholder="Tìm kiếm tài liệu thông minh..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-white transition-all"
            />
            <Search className="w-5 h-5 text-gray-400 absolute left-3 top-2.5" />
          </div>

          <button
            type="button"
            onClick={() => setIsMultiAIModalOpen(true)}
            className="flex items-center justify-center px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg shadow-sm transition-colors gap-2"
          >
            <Bot className="w-5 h-5" />
            <span>Hỏi AI Đa Văn Bản</span>
            {(selectedAIDocs.length > 0 || multiDocMessages.length > 0) && (
              <span className="px-1.5 py-0.5 text-xs font-bold bg-white/20 rounded-full">
                {selectedAIDocs.length}/{MAX_MULTI_AI_DOCS}
              </span>
            )}
          </button>

          {canManageCategories && (
            <button
              onClick={() => setIsUploadModalOpen(true)}
              className="flex items-center justify-center px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg shadow-sm transition-colors"
            >
              <Plus className="w-5 h-5 mr-1" />
              Tải lên
            </button>
          )}
        </div>
      </div>

      {/* Khay hiển thị thứ tự 1-4 văn bản đã chọn & trạng thái phiên chat */}
      {(selectedAIDocs.length > 0 || multiDocMessages.length > 0) && (
        <div className="mb-5 bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/70 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center flex-wrap gap-2 mb-2">
              <span className="text-xs font-bold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
                Thứ tự văn bản hỏi AI ({selectedAIDocs.length}/{MAX_MULTI_AI_DOCS}):
              </span>
              {multiDocMessages.length > 0 && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 font-medium">
                  Đang có {Math.ceil(multiDocMessages.length / 2)} lượt trao đổi trong phiên đăng nhập này
                </span>
              )}
            </div>

            {selectedAIDocs.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {selectedAIDocs.map((doc, idx) => (
                  <div
                    key={doc.id}
                    className="inline-flex items-center gap-1.5 bg-white dark:bg-gray-900 border border-indigo-200 dark:border-indigo-800 rounded-lg px-2.5 py-1.5 shadow-sm max-w-full sm:max-w-[260px]"
                  >
                    <span className="flex-shrink-0 px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[11px] font-bold">
                      #{idx + 1}
                    </span>
                    <span
                      className="text-xs font-medium text-gray-800 dark:text-gray-200 truncate"
                      title={doc.title}
                    >
                      {doc.title}
                    </span>
                    <div className="flex items-center gap-0.5 flex-shrink-0 ml-1">
                      <button
                        type="button"
                        onClick={() => handleMoveSelectedDoc(idx, -1)}
                        disabled={idx === 0}
                        className="p-0.5 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 disabled:opacity-30"
                        title="Đẩy lên trước"
                      >
                        <ArrowLeft className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveSelectedDoc(idx, 1)}
                        disabled={idx === selectedAIDocs.length - 1}
                        className="p-0.5 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 disabled:opacity-30"
                        title="Đẩy ra sau"
                      >
                        <ArrowRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleSelectAI(doc)}
                        className="p-0.5 rounded hover:bg-red-50 dark:hover:bg-red-900/30 text-gray-400 hover:text-red-500"
                        title="Bỏ chọn văn bản này"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-gray-600 dark:text-gray-400">
                Chưa chọn văn bản nào — hãy bấm <strong>"+ Chọn hỏi AI"</strong> trên các thẻ tài liệu bên dưới (tối đa 4 văn bản).
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => handleClearMultiAISession(false)}
              disabled={clearSessionMutation.isPending}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-red-600 bg-white dark:bg-gray-900 border border-red-200 dark:border-red-900/60 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
              title="Xóa toàn bộ phiên trò chuyện & bỏ chọn các văn bản"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Xóa phiên</span>
            </button>

            <button
              type="button"
              onClick={() => setIsMultiAIModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 shadow-sm transition-colors"
            >
              <Bot className="w-4 h-4" />
              <span>
                {multiDocMessages.length > 0
                  ? `Tiếp tục trò chuyện (${selectedAIDocs.length}/4)`
                  : `Bắt đầu hỏi AI (${selectedAIDocs.length}/4)`}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Split View */}
      <div className="flex-1 flex flex-col md:flex-row gap-6 overflow-hidden">
        {/* Left Sidebar - Category Tree */}
        <div className="w-full md:w-64 lg:w-72 flex-shrink-0 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl shadow-sm p-4 h-64 md:h-full overflow-hidden">
          <CategoryTree
            categories={categories}
            selectedCategoryId={selectedCategoryId}
            onSelectCategory={setSelectedCategoryId}
            onCreateCategory={canManageCategories ? handleCreateCategoryClick : undefined}
            onEditCategory={canManageCategories ? handleEditCategoryClick : undefined}
            onDeleteCategory={canManageCategories ? handleDeleteCategoryClick : undefined}
          />
        </div>

        {/* Right Content - Document List */}
        <div className="flex-1 overflow-y-auto pr-2 pb-10">
          <DocumentList
            documents={documents}
            isLoading={isLoading}
            onDocumentClick={setSelectedDocument}
            onDelete={handleDeleteDocumentClick}
            selectedAIDocIds={selectedAIDocIds}
            onToggleSelectAI={handleToggleSelectAI}
          />
        </div>
      </div>

      {/* Modals */}
      <UploadDocumentModal
        isOpen={isUploadModalOpen}
        onClose={() => {
          setIsUploadModalOpen(false);
          refetchDocuments();
        }}
      />

      <MultiDocumentAIChatModal
        isOpen={isMultiAIModalOpen}
        onClose={() => setIsMultiAIModalOpen(false)}
        selectedDocs={selectedAIDocs}
        availableDocs={Array.isArray(documents) ? documents : []}
        messages={multiDocMessages}
        onChangeSelectedDocs={updateSelectedAIDocs}
        onSendQuestion={handleSendMultiAIQuestion}
        isSending={askMultiAIMutation.isPending}
        onClearSession={handleClearMultiAISession}
        isClearingSession={clearSessionMutation.isPending}
        onPreviewDocument={(doc) => setSelectedDocument(doc)}
      />

      {selectedDocument && (
        <DocumentViewerModal
          document={selectedDocument}
          onClose={() => setSelectedDocument(null)}
        />
      )}

      {/* Delete Confirmation Modal */}
      {documentToDelete && (
        <div className="fixed inset-0 z-50 p-4 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-white dark:bg-gray-900 w-full max-w-sm rounded-xl shadow-2xl p-6 border border-gray-200 dark:border-gray-700">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white">Xác nhận xóa</h2>
              <button
                type="button"
                onClick={() => setDocumentToDelete(null)}
                className="p-1 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
                title="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-6">
              Bạn có chắc chắn muốn xóa tài liệu{' '}
              <span className="font-semibold text-gray-900 dark:text-white">
                "{documentToDelete.title}"
              </span>{' '}
              không? Hành động này không thể hoàn tác.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setDocumentToDelete(null)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                disabled={deleteDocumentMutation.isPending}
              >
                Hủy
              </button>
              <button
                onClick={confirmDeleteDocument}
                className="px-4 py-2 rounded-lg text-sm font-medium text-white bg-red-600 hover:bg-red-700 transition-colors flex items-center"
                disabled={deleteDocumentMutation.isPending}
              >
                {deleteDocumentMutation.isPending ? 'Đang xóa...' : 'Xóa tài liệu'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Tạo / Sửa Danh Mục */}
      {isCreateCategoryOpen && (
        <div className="fixed inset-0 z-[100] p-4 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-white dark:bg-gray-900 w-full max-w-sm rounded-2xl shadow-xl p-6 border border-gray-200 dark:border-gray-700">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                {editingCategory
                  ? 'Đổi tên thư mục'
                  : `Thêm thư mục ${categoryParentId ? 'con' : 'mới'}`}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsCreateCategoryOpen(false);
                  setEditingCategory(null);
                }}
                className="p-1 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
                title="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="mb-6">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Tên thư mục
              </label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white dark:bg-gray-800 dark:text-white"
                placeholder="Nhập tên..."
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submitCreateCategory()}
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  setIsCreateCategoryOpen(false);
                  setEditingCategory(null);
                }}
                className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={submitCreateCategory}
                disabled={!newCategoryName.trim() || isCreatingCategory}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50"
              >
                {isCreatingCategory ? 'Đang lưu...' : 'Lưu lại'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
