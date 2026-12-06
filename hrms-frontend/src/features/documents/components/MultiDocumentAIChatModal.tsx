import React, { useState, useEffect, useRef, useMemo } from 'react';
import type { Document, MultiDocChatMessage } from '../api/documentApi';
import {
  X,
  Send,
  Bot,
  User,
  Trash2,
  ArrowUp,
  ArrowDown,
  Eye,
  Plus,
  FileText,
  Sparkles,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface MultiDocumentAIChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedDocs: Document[];
  availableDocs: Document[];
  messages: MultiDocChatMessage[];
  onChangeSelectedDocs: (nextDocs: Document[]) => void;
  onSendQuestion: (question: string) => void;
  isSending: boolean;
  onClearSession: (keepSelection: boolean) => void;
  isClearingSession: boolean;
  onPreviewDocument?: (doc: Document) => void;
}

const MAX_DOCS = 4;

export const MultiDocumentAIChatModal: React.FC<MultiDocumentAIChatModalProps> = ({
  isOpen,
  onClose,
  selectedDocs,
  availableDocs,
  messages,
  onChangeSelectedDocs,
  onSendQuestion,
  isSending,
  onClearSession,
  isClearingSession,
  onPreviewDocument,
}) => {
  const [input, setInput] = useState('');
  const [quickAddDocId, setQuickAddDocId] = useState('');
  const [confirmClearMode, setConfirmClearMode] = useState<'none' | 'chat' | 'all'>('none');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen, isSending]);

  const unselectedDocs = useMemo(() => {
    const selectedIds = new Set(selectedDocs.map((d) => d.id));
    return availableDocs.filter((d) => !selectedIds.has(d.id));
  }, [availableDocs, selectedDocs]);

  const quickSuggestions = useMemo(() => {
    if (selectedDocs.length === 0) return [];
    if (selectedDocs.length === 1) {
      return [
        'Tóm tắt các nội dung trọng tâm của Văn bản #1',
        'Liệt kê các mốc thời gian, con số hoặc quy định bắt buộc trong Văn bản #1',
      ];
    }
    return [
      `Tóm tắt lần lượt từng văn bản theo đúng thứ tự từ #1 đến #${selectedDocs.length}`,
      'So sánh điểm giống và khác nhau giữa Văn bản #1 và Văn bản #2',
      'Kiểm tra xem giữa các văn bản đã chọn có quy định nào bổ sung hoặc mâu thuẫn nhau không',
      'Tổng hợp các quyền lợi, nghĩa vụ hoặc mốc thời gian quan trọng xuyên suốt các văn bản',
    ];
  }, [selectedDocs.length]);

  if (!isOpen) return null;

  const moveDoc = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= selectedDocs.length) return;
    const next = [...selectedDocs];
    const [item] = next.splice(index, 1);
    next.splice(targetIdx, 0, item);
    onChangeSelectedDocs(next);
  };

  const removeDoc = (docId: string) => {
    onChangeSelectedDocs(selectedDocs.filter((d) => d.id !== docId));
  };

  const handleQuickAdd = () => {
    if (!quickAddDocId || selectedDocs.length >= MAX_DOCS) return;
    const found = unselectedDocs.find((d) => d.id === quickAddDocId);
    if (found) {
      onChangeSelectedDocs([...selectedDocs, found]);
      setQuickAddDocId('');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isSending || selectedDocs.length === 0) return;
    onSendQuestion(input.trim());
    setInput('');
  };

  const handleSuggestionClick = (prompt: string) => {
    if (isSending || selectedDocs.length === 0) return;
    onSendQuestion(prompt);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6 bg-black/55 backdrop-blur-sm">
      <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-6xl h-[88vh] flex flex-col md:flex-row overflow-hidden border border-gray-200 dark:border-gray-800">
        {/* Cột trái: Danh sách & Thứ tự 1-4 văn bản */}
        <div className="w-full md:w-[360px] lg:w-[400px] flex-shrink-0 flex flex-col border-b md:border-b-0 md:border-r border-gray-200 dark:border-gray-800 bg-gray-50/80 dark:bg-gray-950/60 max-h-[38vh] md:max-h-full">
          <div className="p-4 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-indigo-600" />
                Văn bản tham chiếu ({selectedDocs.length}/{MAX_DOCS})
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Sắp xếp thứ tự #1 → #{MAX_DOCS} để đối chiếu với AI
              </p>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 md:hidden"
              title="Đóng"
            >
              <X className="w-5 h-5 text-gray-500" />
            </button>
          </div>

          {/* Danh sách có thứ tự */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
            {selectedDocs.length === 0 ? (
              <div className="text-center py-8 px-4 border border-dashed border-gray-300 dark:border-gray-700 rounded-xl bg-white/60 dark:bg-gray-900/40">
                <FileText className="w-8 h-8 text-gray-400 mx-auto mb-2" />
                <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  Chưa chọn văn bản nào
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  Hãy chọn từ 1 đến 4 văn bản ở bên dưới hoặc ngoài danh sách để bắt đầu trao đổi với AI.
                </p>
              </div>
            ) : (
              selectedDocs.map((doc, idx) => (
                <div
                  key={doc.id}
                  className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-3 shadow-sm flex items-start gap-2.5 group hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors"
                >
                  <div className="flex-shrink-0 w-7 h-7 rounded-lg bg-indigo-600 text-white font-bold text-xs flex items-center justify-center shadow-sm mt-0.5">
                    #{idx + 1}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p
                      className="text-sm font-semibold text-gray-900 dark:text-gray-100 line-clamp-2 leading-snug"
                      title={doc.title}
                    >
                      {doc.title}
                    </p>
                    <p className="text-xs text-gray-500 truncate mt-0.5" title={doc.fileName}>
                      {doc.fileName}
                    </p>
                  </div>
                  <div className="flex items-center gap-0.5 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => moveDoc(idx, -1)}
                      disabled={idx === 0}
                      className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Đưa lên thứ tự trước"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveDoc(idx, 1)}
                      disabled={idx === selectedDocs.length - 1}
                      className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Đưa xuống thứ tự sau"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    {onPreviewDocument && (
                      <button
                        type="button"
                        onClick={() => onPreviewDocument(doc)}
                        className="p-1 rounded hover:bg-blue-50 dark:hover:bg-blue-900/30 text-blue-600 dark:text-blue-400"
                        title="Xem chi tiết văn bản này"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeDoc(doc.id)}
                      className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/30 text-gray-400 hover:text-red-500"
                      title="Gỡ khỏi danh sách hỏi AI"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Ô thêm nhanh văn bản ngay trong modal (nếu chưa đủ 4) */}
          <div className="p-3.5 border-t border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 space-y-2.5">
            {selectedDocs.length < MAX_DOCS && unselectedDocs.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  value={quickAddDocId}
                  onChange={(e) => setQuickAddDocId(e.target.value)}
                  className="flex-1 min-w-0 text-xs px-2.5 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="">+ Chọn thêm văn bản (#{selectedDocs.length + 1})...</option>
                  {unselectedDocs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleQuickAdd}
                  disabled={!quickAddDocId}
                  className="px-2.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-lg text-xs font-medium flex items-center gap-1 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Thêm
                </button>
              </div>
            )}
            <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-relaxed">
              💡 Bạn có thể gọi trực tiếp <strong>"Văn bản #1"</strong>, <strong>"Văn bản #2"</strong>... trong câu hỏi để yêu cầu AI đối chiếu theo thứ tự đã xếp.
            </p>
          </div>
        </div>

        {/* Cột phải: Khung chat theo Session đăng nhập */}
        <div className="flex-1 flex flex-col bg-white dark:bg-gray-900 min-h-0">
          {/* Header khung chat */}
          <div className="px-4 py-3.5 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="w-9 h-9 shrink-0 rounded-xl bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <Bot className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2 flex-wrap">
                  <span>Trợ lý AI Đa Văn Bản</span>
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                    Lưu theo phiên đăng nhập
                  </span>
                </h2>
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                  Cuộc trò chuyện tự động giữ trong suốt phiên đăng nhập của bạn và tự hủy khi đăng xuất.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 ml-auto">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setConfirmClearMode((prev) => (prev === 'none' ? 'chat' : 'none'))}
                  disabled={isClearingSession || (messages.length === 0 && selectedDocs.length === 0)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 bg-red-50 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-400 dark:hover:bg-red-900/50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  title="Xóa phiên trò chuyện hiện tại"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa phiên chat</span>
                </button>

                {confirmClearMode !== 'none' && (
                  <div className="absolute right-0 top-full mt-2 w-72 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 shadow-xl p-3.5 z-30">
                    <div className="flex items-start justify-between gap-2 mb-2.5">
                      <div>
                        <p className="text-xs font-bold text-gray-900 dark:text-white">
                          Xóa phiên trò chuyện AI?
                        </p>
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                          Chọn phạm vi bạn muốn làm mới:
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setConfirmClearMode('none')}
                        className="p-1 -mr-1 -mt-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 dark:hover:text-gray-200 dark:hover:bg-gray-800 transition-colors shrink-0"
                        title="Hủy / Đóng"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <button
                        type="button"
                        disabled={isClearingSession}
                        onClick={() => {
                          onClearSession(true);
                          setConfirmClearMode('none');
                        }}
                        className="w-full px-3 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white text-left transition-colors"
                      >
                        Chỉ xóa lịch sử tin nhắn (giữ văn bản)
                      </button>
                      <button
                        type="button"
                        disabled={isClearingSession}
                        onClick={() => {
                          onClearSession(false);
                          setConfirmClearMode('none');
                        }}
                        className="w-full px-3 py-2 text-xs font-semibold rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 dark:bg-gray-800 dark:hover:bg-gray-700 dark:text-gray-200 text-left transition-colors"
                      >
                        Xóa toàn bộ phiên & bỏ chọn văn bản
                      </button>
                    </div>

                    <div className="mt-2.5 pt-2 border-t border-gray-100 dark:border-gray-800 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setConfirmClearMode('none')}
                        className="px-2.5 py-1 text-xs font-medium rounded-md text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                      >
                        Hủy
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                className="hidden md:inline-flex items-center justify-center w-8 h-8 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white transition-colors shrink-0"
                title="Đóng cửa sổ"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Nội dung hội thoại */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-xl mx-auto px-4 py-6">
                <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mb-3">
                  <Sparkles className="w-6 h-6" />
                </div>
                <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                  Hỏi đáp & đối chiếu đồng thời 1–4 văn bản
                </h3>
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-1 mb-5">
                  {selectedDocs.length > 0
                    ? `Đang sẵn sàng phân tích trên ${selectedDocs.length} văn bản đã chọn theo thứ tự từ #1 đến #${selectedDocs.length}.`
                    : 'Vui lòng chọn ít nhất 1 văn bản ở cột bên trái để bắt đầu đặt câu hỏi.'}
                </p>

                {quickSuggestions.length > 0 && (
                  <div className="w-full grid grid-cols-1 gap-2 text-left">
                    {quickSuggestions.map((s, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleSuggestionClick(s)}
                        disabled={isSending}
                        className="text-xs px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-gray-800 hover:border-indigo-400 dark:hover:border-indigo-600 hover:bg-indigo-50/50 dark:hover:bg-indigo-950/30 text-gray-700 dark:text-gray-300 transition-all flex items-center justify-between gap-2"
                      >
                        <span>{s}</span>
                        <Send className="w-3.5 h-3.5 text-indigo-500 flex-shrink-0" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`flex max-w-[85%] ${
                      msg.sender === 'user' ? 'flex-row-reverse' : 'flex-row'
                    }`}
                  >
                    <div
                      className={`flex-shrink-0 h-8 w-8 rounded-full flex items-center justify-center ${
                        msg.sender === 'user'
                          ? 'bg-indigo-100 text-indigo-600 ml-2.5'
                          : 'bg-gray-100 dark:bg-gray-800 text-indigo-600 dark:text-indigo-400 mr-2.5'
                      }`}
                    >
                      {msg.sender === 'user' ? (
                        <User className="w-4 h-4" />
                      ) : (
                        <Bot className="w-4 h-4" />
                      )}
                    </div>
                    <div
                      className={`p-3.5 rounded-2xl text-sm ${
                        msg.sender === 'user'
                          ? 'bg-indigo-600 text-white rounded-tr-none'
                          : 'bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-200 rounded-tl-none leading-relaxed prose dark:prose-invert max-w-none prose-sm'
                      }`}
                    >
                      {msg.sender === 'user' ? (
                        <span className="whitespace-pre-wrap">{msg.text}</span>
                      ) : (
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.text}</ReactMarkdown>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}

            {isSending && (
              <div className="flex justify-start">
                <div className="flex max-w-[80%] flex-row">
                  <div className="flex-shrink-0 h-8 w-8 rounded-full bg-gray-100 dark:bg-gray-800 text-indigo-600 mr-2.5 flex items-center justify-center">
                    <Bot className="w-4 h-4" />
                  </div>
                  <div className="p-3.5 rounded-2xl text-sm bg-gray-100 dark:bg-gray-800 text-gray-500 rounded-tl-none flex space-x-1.5 items-center">
                    <div className="w-2 h-2 bg-indigo-400 rounded-full animate-bounce" />
                    <div
                      className="w-2 h-2 bg-indigo-400 rounded-full animate-bounce"
                      style={{ animationDelay: '0.2s' }}
                    />
                    <div
                      className="w-2 h-2 bg-indigo-400 rounded-full animate-bounce"
                      style={{ animationDelay: '0.4s' }}
                    />
                  </div>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Ô nhập câu hỏi */}
          <div className="p-4 border-t border-gray-200 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-900">
            <form onSubmit={handleSubmit} className="flex items-center gap-2.5">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  selectedDocs.length > 0
                    ? `Nhập câu hỏi về ${selectedDocs.length} văn bản đang chọn (#1 → #${selectedDocs.length})...`
                    : 'Hãy chọn ít nhất 1 văn bản để đặt câu hỏi...'
                }
                disabled={isSending || selectedDocs.length === 0}
                className="flex-1 px-4 py-2.5 text-sm border border-gray-300 dark:border-gray-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-800 dark:text-white disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={!input.trim() || isSending || selectedDocs.length === 0}
                className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-medium text-sm flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">Gửi</span>
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
