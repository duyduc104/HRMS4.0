import { useEffect, useState, useRef, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import {
  Send,
  MessageCircle,
  Search,
  Paperclip,
  X,
  Reply,
  Code,
  ArrowLeft,
  Smile,
  Copy,
  Check,
  Info,
  Building2,
  Mail,
  Briefcase,
  Image as ImageIcon,
  Download,
  Sparkles,
} from 'lucide-react';
import api from '../../services/api';
import { useAuthStore } from '../../stores/useAuthStore';
import { toast } from '../../stores/useToastStore';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { PrismLight as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import tsx from 'react-syntax-highlighter/dist/esm/languages/prism/tsx';
import typescript from 'react-syntax-highlighter/dist/esm/languages/prism/typescript';
import javascript from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import jsx from 'react-syntax-highlighter/dist/esm/languages/prism/jsx';
import css from 'react-syntax-highlighter/dist/esm/languages/prism/css';
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash';

SyntaxHighlighter.registerLanguage('tsx', tsx);
SyntaxHighlighter.registerLanguage('typescript', typescript);
SyntaxHighlighter.registerLanguage('javascript', javascript);
SyntaxHighlighter.registerLanguage('jsx', jsx);
SyntaxHighlighter.registerLanguage('css', css);
SyntaxHighlighter.registerLanguage('json', json);
SyntaxHighlighter.registerLanguage('bash', bash);

interface Message {
  id?: number;
  senderId: string;
  receiverId: string;
  content: string;
  type?: string;
  fileUrl?: string;
  replyTo?: Message | null;
  createdAt: string;
}

const AVATAR_GRADIENTS = [
  'from-indigo-500 to-purple-600',
  'from-emerald-500 to-teal-600',
  'from-amber-500 to-orange-600',
  'from-rose-500 to-pink-600',
  'from-sky-500 to-blue-600',
  'from-violet-500 to-fuchsia-600',
];

const QUICK_EMOJIS = ['👍', '❤️', '😂', '🎉', '🙏', '🔥', '✅', '👌', '👏', '😊', '🤔', '🚀'];

function getAvatarGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_GRADIENTS[Math.abs(hash) % AVATAR_GRADIENTS.length];
}

function getInitials(name?: string): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatDateDivider(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  if (sameDay(d, today)) return 'Hôm nay';
  if (sameDay(d, yesterday)) return 'Hôm qua';
  return d.toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function InternalChat() {
  const [, setSocket] = useState<Socket | null>(null);
  const [employees, setEmployees] = useState<any[]>([]);
  const [activeChatId, setActiveChatId] = useState<string>('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDept, setSelectedDept] = useState<string>('ALL');
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});

  // Reply, File, Emoji, Info Drawer & Lightbox states
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showInfoPanel, setShowInfoPanel] = useState(false);
  const [copiedId, setCopiedId] = useState<string | number | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const { user, token } = useAuthStore();
  const location = useLocation();

  const currentUserId = user?.id?.toString() || '';
  const activeChatIdRef = useRef(activeChatId);
  const currentUserIdRef = useRef(currentUserId);
  const backendUrl = import.meta.env.VITE_API_URL
    ? import.meta.env.VITE_API_URL.replace('/api', '')
    : window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
      ? 'http://127.0.0.1:5000'
      : window.location.origin;

  const resolveMediaUrl = (url?: string) => {
    if (!url) return '';
    return url.startsWith('http') || url.startsWith('/') ? url : `${backendUrl}${url}`;
  };

  useEffect(() => {
    const searchParams = new URLSearchParams(location.search);
    const userIdFromUrl = searchParams.get('userId');
    if (userIdFromUrl && userIdFromUrl !== activeChatId) {
      setActiveChatId(userIdFromUrl);
      window.history.replaceState({}, '', '/chat');
    }
  }, [location.search, activeChatId]);

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  useEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  // Initialize Socket and Fetch Employees
  useEffect(() => {
    if (!token || !user) return;

    const newSocket = io(backendUrl, {
      auth: { token },
      extraHeaders: { 'ngrok-skip-browser-warning': 'true' },
      transports: ['websocket', 'polling'],
    });

    newSocket.on('receive_message', (data: Message) => {
      setMessages((prev) => [...prev, data]);
      if (data.senderId !== activeChatIdRef.current && data.senderId !== currentUserIdRef.current) {
        setUnreadCounts((prev) => ({
          ...prev,
          [data.senderId]: (prev[data.senderId] || 0) + 1,
        }));
      }
    });

    setSocket(newSocket);
    api
      .get('/employees')
      .then((res) => setEmployees(Array.isArray(res.data) ? res.data : res.data?.data || []))
      .catch(console.error);

    return () => {
      newSocket.disconnect();
    };
  }, [user, token, backendUrl]);

  // Load chat history when switching active chat
  useEffect(() => {
    if (!activeChatId || !user) return;

    setMessages([]);
    setIsLoadingHistory(true);
    api
      .get(`/chat/history/${activeChatId}`)
      .then((res) => {
        setMessages(Array.isArray(res.data) ? res.data : []);
      })
      .catch(console.error)
      .finally(() => setIsLoadingHistory(false));
  }, [activeChatId, user]);

  // Auto scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, previewUrl, replyingTo]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [input]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const file = e.target.files[0];
      setSelectedFile(file);
      setPreviewUrl(URL.createObjectURL(file));
    }
  };

  const removeFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFormatCode = () => {
    if (!input.trim()) {
      setInput('```\n\n```');
    } else if (!input.startsWith('```')) {
      setInput('```\n' + input + '\n```');
    }
    textareaRef.current?.focus();
  };

  const handleInsertEmoji = (emoji: string) => {
    setInput((prev) => prev + emoji);
    setShowEmojiPicker(false);
    textareaRef.current?.focus();
  };

  const handleCopyMessage = (msg: Message, fallbackIdx: number) => {
    if (!msg.content) return;
    navigator.clipboard.writeText(msg.content);
    const key = msg.id ?? fallbackIdx;
    setCopiedId(key);
    toast.success('Đã sao chép nội dung tin nhắn');
    setTimeout(() => setCopiedId(null), 1500);
  };

  const sendMessage = async () => {
    if ((!input.trim() && !selectedFile) || !user || !activeChatId) return;

    setIsUploading(true);
    const currentInput = input;
    let uploadedUrl = '';
    let msgType = 'text';

    try {
      if (selectedFile) {
        const formData = new FormData();
        formData.append('image', selectedFile);
        const uploadRes = await api.post('/chat/upload', formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        uploadedUrl = uploadRes.data.url;
        msgType = 'image';
      }

      const msgData = {
        receiverId: activeChatId,
        content: currentInput,
        type: msgType,
        fileUrl: uploadedUrl,
        replyToId: replyingTo?.id || null,
      };

      const res = await api.post('/chat/send', msgData);
      setInput('');
      removeFile();
      setReplyingTo(null);
      setShowEmojiPicker(false);
      setMessages((prev) => [...prev, res.data.sentMessage]);
    } catch (error) {
      console.error('Lỗi khi gửi tin nhắn qua API:', error);
      toast.error('Không thể gửi tin nhắn. Vui lòng thử lại.');
    } finally {
      setIsUploading(false);
    }
  };

  const colleagues = useMemo(
    () => employees.filter((emp) => emp.id?.toString() !== currentUserId),
    [employees, currentUserId]
  );

  const departments = useMemo(() => {
    const set = new Set<string>();
    colleagues.forEach((emp) => {
      if (emp.department) set.add(emp.department);
    });
    return Array.from(set).sort();
  }, [colleagues]);

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return colleagues
      .filter((emp) => {
        if (selectedDept !== 'ALL' && emp.department !== selectedDept) return false;
        if (!q) return true;
        return (
          emp.fullName?.toLowerCase().includes(q) ||
          emp.code?.toLowerCase().includes(q) ||
          emp.username?.toLowerCase().includes(q) ||
          emp.department?.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const ua = unreadCounts[a.id.toString()] || 0;
        const ub = unreadCounts[b.id.toString()] || 0;
        return ub - ua;
      });
  }, [colleagues, searchQuery, selectedDept, unreadCounts]);

  const activeEmployee = useMemo(
    () => employees.find((e) => e.id?.toString() === activeChatId) || null,
    [employees, activeChatId]
  );

  const currentChatMessages = useMemo(
    () =>
      messages.filter(
        (m) =>
          (m.senderId === currentUserId && m.receiverId === activeChatId) ||
          (m.senderId === activeChatId && m.receiverId === currentUserId)
      ),
    [messages, currentUserId, activeChatId]
  );

  const sharedImages = useMemo(
    () => currentChatMessages.filter((m) => m.type === 'image' && m.fileUrl),
    [currentChatMessages]
  );

  const handleSelectChat = (id: string) => {
    setActiveChatId(id);
    setUnreadCounts((prev) => ({ ...prev, [id]: 0 }));
    setReplyingTo(null);
    setShowEmojiPicker(false);
  };

  const renderMessageContent = (msg: Message, isMe: boolean) => {
    return (
      <div className="w-full space-y-1.5">
        {msg.replyTo && (
          <div
            className={`text-xs px-2.5 py-1.5 rounded-lg border-l-2 max-w-[260px] sm:max-w-[340px] ${
              isMe
                ? 'bg-white/15 border-white/80 text-white/95'
                : 'bg-surface-alt border-brand-500 text-text-sec'
            }`}
          >
            <div className="flex items-center gap-1 font-semibold text-[11px] opacity-90 mb-0.5">
              <Reply className="w-3 h-3 shrink-0" />
              <span>{msg.replyTo.senderId === currentUserId ? 'Bạn' : activeEmployee?.fullName || 'Đồng nghiệp'}</span>
            </div>
            <p className="truncate opacity-85">
              {msg.replyTo.type === 'image' ? '📷 [Hình ảnh đính kèm]' : msg.replyTo.content}
            </p>
          </div>
        )}

        {msg.type === 'image' && msg.fileUrl && (
          <button
            type="button"
            onClick={() => setLightboxUrl(resolveMediaUrl(msg.fileUrl))}
            className="block rounded-xl overflow-hidden border border-black/10 dark:border-white/10 group/img relative"
          >
            <img
              src={resolveMediaUrl(msg.fileUrl)}
              alt="attachment"
              className="max-w-full h-auto max-h-[280px] object-cover transition-transform duration-200 group-hover/img:scale-[1.02]"
            />
          </button>
        )}

        {msg.content && (
          <div
            className={`prose prose-sm max-w-full w-full min-w-0 overflow-x-auto leading-relaxed ${
              isMe ? 'prose-invert text-white' : 'dark:prose-invert text-text-primary'
            }`}
          >
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                p: ({ children }) => <p className="m-0 whitespace-pre-wrap break-words">{children}</p>,
                code({ inline, className, children, ...props }: any) {
                  const match = /language-(\w+)/.exec(className || '');
                  if (!inline) {
                    return (
                      <SyntaxHighlighter
                        style={vscDarkPlus as any}
                        language={match ? match[1] : 'text'}
                        PreTag="div"
                        className="rounded-lg !my-2 text-[13px] max-w-full overflow-x-auto border border-white/10"
                        {...props}
                      >
                        {String(children).replace(/\n$/, '')}
                      </SyntaxHighlighter>
                    );
                  }
                  return (
                    <code
                      className={`px-1.5 py-0.5 rounded text-[12.5px] break-words font-mono ${
                        isMe
                          ? 'bg-white/20 text-white'
                          : 'bg-brand-50 dark:bg-white/10 text-brand-700 dark:text-brand-300'
                      }`}
                      {...props}
                    >
                      {children}
                    </code>
                  );
                },
              }}
            >
              {msg.content}
            </ReactMarkdown>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col md:flex-row h-[calc(100vh-116px)] bg-surface rounded-2xl shadow-sm border border-border overflow-hidden">
      {/* LEFT SIDEBAR: COLLEAGUES */}
      <aside
        className={`${
          activeChatId ? 'hidden md:flex' : 'flex'
        } w-full md:w-80 lg:w-[320px] shrink-0 border-r border-border flex-col bg-surface h-full`}
      >
        {/* Sidebar Header */}
        <div className="p-4 border-b border-border space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-brand-500 to-indigo-600 text-white flex items-center justify-center shadow-sm">
                <MessageCircle className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-bold text-base leading-tight text-text-primary">Mạng Nội Bộ</h2>
                <p className="text-[11px] text-text-muted">{colleagues.length} đồng nghiệp</p>
              </div>
            </div>
            {Object.values(unreadCounts).reduce((a, b) => a + b, 0) > 0 && (
              <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-rose-500 text-white">
                {Object.values(unreadCounts).reduce((a, b) => a + b, 0)} mới
              </span>
            )}
          </div>

          {/* Search input */}
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
            <input
              type="text"
              placeholder="Tìm tên, mã NV, phòng ban..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-9 pl-9 pr-8 rounded-xl bg-surface-alt border border-border/80 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Department filter chips */}
          {departments.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
              <button
                type="button"
                onClick={() => setSelectedDept('ALL')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors ${
                  selectedDept === 'ALL'
                    ? 'bg-brand-500 text-white shadow-xs'
                    : 'bg-surface-alt text-text-sec hover:text-text-primary border border-border/60'
                }`}
              >
                Tất cả
              </button>
              {departments.map((dept) => (
                <button
                  key={dept}
                  type="button"
                  onClick={() => setSelectedDept(dept)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors ${
                    selectedDept === dept
                      ? 'bg-brand-500 text-white shadow-xs'
                      : 'bg-surface-alt text-text-sec hover:text-text-primary border border-border/60'
                  }`}
                >
                  {dept}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Contact list */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {filteredEmployees.length === 0 ? (
            <div className="py-12 px-4 text-center text-sm text-text-muted">
              Không tìm thấy đồng nghiệp nào phù hợp.
            </div>
          ) : (
            filteredEmployees.map((emp) => {
              const empIdStr = emp.id.toString();
              const unread = unreadCounts[empIdStr] || 0;
              const isSelected = activeChatId === empIdStr;
              const grad = getAvatarGradient(emp.fullName || empIdStr);

              return (
                <button
                  key={emp.id}
                  type="button"
                  onClick={() => handleSelectChat(empIdStr)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 transition-all ${
                    isSelected
                      ? 'bg-brand-50 dark:bg-brand-500/15 ring-1 ring-brand-500/30 shadow-xs'
                      : 'hover:bg-surface-alt/80'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative shrink-0">
                      <div
                        className={`w-10 h-10 rounded-full bg-gradient-to-br ${grad} text-white font-bold text-xs flex items-center justify-center shadow-xs`}
                      >
                        {getInitials(emp.fullName)}
                      </div>
                      <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-surface" />
                    </div>
                    <div className="min-w-0">
                      <p
                        className={`text-sm truncate ${
                          isSelected
                            ? 'font-bold text-brand-700 dark:text-brand-300'
                            : unread > 0
                              ? 'font-bold text-text-primary'
                              : 'font-semibold text-text-primary'
                        }`}
                      >
                        {emp.fullName}
                      </p>
                      <p className="text-xs text-text-muted truncate">
                        {emp.department || 'Chưa phân phòng'}
                        {emp.position ? ` · ${emp.position}` : ''}
                      </p>
                    </div>
                  </div>
                  {unread > 0 && (
                    <span className="min-w-[20px] h-5 px-1.5 bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center rounded-full shrink-0 shadow-xs">
                      {unread > 9 ? '9+' : unread}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* CENTER: CHAT CONVERSATION */}
      <section
        className={`${
          activeChatId ? 'flex' : 'hidden md:flex'
        } flex-1 flex-col relative bg-surface-alt/35 dark:bg-surface-alt/20 h-full min-w-0`}
      >
        {activeChatId ? (
          <>
            {/* Chat Header */}
            <header className="px-4 py-3 border-b border-border bg-surface/95 backdrop-blur-sm z-10 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveChatId('')}
                  className="md:hidden p-1.5 -ml-1 rounded-lg hover:bg-surface-alt text-text-sec"
                  title="Quay lại danh sách"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div className="relative shrink-0">
                  <div
                    className={`w-10 h-10 rounded-full bg-gradient-to-br ${getAvatarGradient(
                      activeEmployee?.fullName || activeChatId
                    )} text-white font-bold text-xs flex items-center justify-center shadow-xs`}
                  >
                    {getInitials(activeEmployee?.fullName)}
                  </div>
                  <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-surface" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-sm sm:text-base text-text-primary truncate">
                    {activeEmployee?.fullName || 'Đồng nghiệp'}
                  </h3>
                  <p className="text-xs text-text-muted truncate flex items-center gap-1.5">
                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">Trực tuyến</span>
                    {activeEmployee?.department && (
                      <>
                        <span>·</span>
                        <span>{activeEmployee.department}</span>
                      </>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowInfoPanel((prev) => !prev)}
                  className={`p-2 rounded-xl border transition-colors ${
                    showInfoPanel
                      ? 'bg-brand-50 dark:bg-brand-500/15 text-brand-600 dark:text-brand-400 border-brand-200 dark:border-brand-700'
                      : 'bg-surface-alt/60 text-text-sec border-border/60 hover:text-text-primary hover:bg-surface-alt'
                  }`}
                  title="Thông tin đồng nghiệp & Ảnh đã gửi"
                >
                  <Info className="w-4 h-4" />
                </button>
              </div>
            </header>

            {/* Messages Area */}
            <div className="flex-1 px-4 sm:px-6 py-5 overflow-y-auto flex flex-col gap-1.5">
              {isLoadingHistory ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 text-text-muted">
                  <div className="w-7 h-7 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
                  <span className="text-xs">Đang tải lịch sử trò chuyện...</span>
                </div>
              ) : currentChatMessages.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center max-w-sm mx-auto gap-3">
                  <div
                    className={`w-16 h-16 rounded-2xl bg-gradient-to-br ${getAvatarGradient(
                      activeEmployee?.fullName || activeChatId
                    )} text-white font-bold text-xl flex items-center justify-center shadow-md`}
                  >
                    {getInitials(activeEmployee?.fullName)}
                  </div>
                  <div>
                    <p className="font-bold text-text-primary">
                      Bắt đầu trò chuyện với {activeEmployee?.fullName || 'đồng nghiệp'}
                    </p>
                    <p className="text-xs text-text-muted mt-1">
                      Hỗ trợ gửi ảnh, trả lời tin nhắn, Markdown và khối mã nguồn (Code block).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setInput('Xin chào! 👋');
                      textareaRef.current?.focus();
                    }}
                    className="mt-1 px-4 py-2 rounded-xl text-xs font-semibold bg-brand-50 dark:bg-brand-500/15 text-brand-600 dark:text-brand-400 hover:bg-brand-100 dark:hover:bg-brand-500/25 transition-colors"
                  >
                    Gửi lời chào 👋
                  </button>
                </div>
              ) : (
                currentChatMessages.map((m, i) => {
                  const isMe = m.senderId === currentUserId;
                  const prevMsg = i > 0 ? currentChatMessages[i - 1] : null;
                  const nextMsg = i < currentChatMessages.length - 1 ? currentChatMessages[i + 1] : null;

                  const currentDateLabel = formatDateDivider(m.createdAt);
                  const prevDateLabel = prevMsg ? formatDateDivider(prevMsg.createdAt) : '';
                  const showDateDivider = currentDateLabel !== prevDateLabel;

                  const isGroupedWithPrev =
                    !showDateDivider &&
                    prevMsg &&
                    prevMsg.senderId === m.senderId &&
                    Math.abs(new Date(m.createdAt).getTime() - new Date(prevMsg.createdAt).getTime()) < 3 * 60 * 1000;

                  const isLastInGroup =
                    !nextMsg ||
                    nextMsg.senderId !== m.senderId ||
                    formatDateDivider(nextMsg.createdAt) !== currentDateLabel ||
                    Math.abs(new Date(nextMsg.createdAt).getTime() - new Date(m.createdAt).getTime()) >= 3 * 60 * 1000;

                  const msgKey = m.id ?? i;

                  return (
                    <div key={msgKey} className="flex flex-col">
                      {showDateDivider && (
                        <div className="flex items-center justify-center my-4">
                          <span className="px-3 py-1 rounded-full text-[11px] font-medium bg-surface border border-border text-text-muted shadow-2xs">
                            {currentDateLabel}
                          </span>
                        </div>
                      )}

                      <div
                        className={`flex items-end gap-2 max-w-[88%] lg:max-w-[72%] group ${
                          isMe ? 'self-end flex-row-reverse' : 'self-start'
                        } ${isGroupedWithPrev ? 'mt-0.5' : 'mt-2.5'}`}
                      >
                        {/* Receiver mini avatar on last message of group */}
                        {!isMe && (
                          <div className="w-7 shrink-0">
                            {isLastInGroup && (
                              <div
                                className={`w-7 h-7 rounded-full bg-gradient-to-br ${getAvatarGradient(
                                  activeEmployee?.fullName || activeChatId
                                )} text-white text-[10px] font-bold flex items-center justify-center shadow-2xs`}
                              >
                                {getInitials(activeEmployee?.fullName)}
                              </div>
                            )}
                          </div>
                        )}

                        <div className={`flex flex-col min-w-0 ${isMe ? 'items-end' : 'items-start'}`}>
                          <div className={`flex items-center gap-1.5 max-w-full ${isMe ? 'flex-row-reverse' : ''}`}>
                            <div
                              className={`px-3.5 py-2.5 text-[14px] break-words min-w-0 max-w-full transition-shadow ${
                                isMe
                                  ? `bg-gradient-to-br from-brand-500 to-indigo-600 text-white shadow-sm ${
                                      isLastInGroup ? 'rounded-2xl rounded-br-sm' : 'rounded-2xl'
                                    }`
                                  : `bg-surface text-text-primary border border-border/80 shadow-2xs ${
                                      isLastInGroup ? 'rounded-2xl rounded-bl-sm' : 'rounded-2xl'
                                    }`
                              }`}
                            >
                              {renderMessageContent(m, isMe)}
                            </div>

                            {/* Hover quick actions */}
                            <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 transition-opacity shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyingTo(m);
                                  textareaRef.current?.focus();
                                }}
                                className="p-1.5 rounded-lg hover:bg-surface text-text-muted hover:text-brand-600 transition-colors"
                                title="Trả lời"
                              >
                                <Reply className="w-3.5 h-3.5" />
                              </button>
                              {m.content && (
                                <button
                                  type="button"
                                  onClick={() => handleCopyMessage(m, i)}
                                  className="p-1.5 rounded-lg hover:bg-surface text-text-muted hover:text-brand-600 transition-colors"
                                  title="Sao chép"
                                >
                                  {copiedId === msgKey ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>

                          {isLastInGroup && (
                            <span className="text-[10px] text-text-muted mt-1 px-1">
                              {new Date(m.createdAt).toLocaleTimeString('vi-VN', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Composer Area */}
            <div className="p-3 sm:p-4 bg-surface border-t border-border">
              {/* Reply Banner */}
              {replyingTo && (
                <div className="flex items-center justify-between px-3.5 py-2 bg-brand-50/80 dark:bg-brand-500/10 border-l-4 border-brand-500 rounded-r-xl text-xs mb-2.5">
                  <div className="min-w-0 pr-2">
                    <span className="font-bold text-brand-700 dark:text-brand-400 flex items-center gap-1">
                      <Reply className="w-3 h-3" /> Đang trả lời{' '}
                      {replyingTo.senderId === currentUserId ? 'chính bạn' : activeEmployee?.fullName || 'đồng nghiệp'}
                    </span>
                    <p className="text-text-sec truncate mt-0.5">
                      {replyingTo.type === 'image' ? '📷 [Hình ảnh đính kèm]' : replyingTo.content}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyingTo(null)}
                    className="p-1 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-text-muted shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Image Attachment Preview */}
              {previewUrl && (
                <div className="inline-flex items-center gap-2 p-2 bg-surface-alt rounded-xl border border-border mb-2.5 relative">
                  <img
                    src={previewUrl}
                    alt="Preview"
                    className="h-20 w-auto rounded-lg object-cover border border-border"
                  />
                  <button
                    type="button"
                    onClick={removeFile}
                    className="absolute -top-2 -right-2 p-1 bg-rose-500 hover:bg-rose-600 text-white rounded-full shadow-sm"
                    title="Gỡ ảnh"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Floating Pill Input Box */}
              <div className="relative flex items-end gap-1.5 sm:gap-2 p-1.5 rounded-2xl border border-border bg-surface-alt/60 focus-within:bg-surface focus-within:ring-2 focus-within:ring-brand-500/25 focus-within:border-brand-500/60 transition-all">
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileChange}
                  accept="image/*"
                  className="hidden"
                />

                <div className="flex items-center gap-0.5 pb-0.5 pl-0.5">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-9 h-9 rounded-xl hover:bg-surface text-text-muted hover:text-brand-600 flex items-center justify-center transition-colors"
                    title="Đính kèm hình ảnh"
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleFormatCode}
                    className="w-9 h-9 rounded-xl hover:bg-surface text-text-muted hover:text-brand-600 flex items-center justify-center transition-colors"
                    title="Chèn khối Code (Markdown)"
                  >
                    <Code className="w-4 h-4" />
                  </button>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowEmojiPicker((prev) => !prev)}
                      className={`w-9 h-9 rounded-xl hover:bg-surface flex items-center justify-center transition-colors ${
                        showEmojiPicker ? 'text-brand-600 bg-surface' : 'text-text-muted hover:text-brand-600'
                      }`}
                      title="Biểu tượng cảm xúc"
                    >
                      <Smile className="w-4 h-4" />
                    </button>
                    {showEmojiPicker && (
                      <div className="absolute bottom-12 left-0 bg-surface border border-border rounded-2xl shadow-xl p-2 grid grid-cols-6 gap-1 z-30 w-56 animate-fade-in">
                        {QUICK_EMOJIS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => handleInsertEmoji(emoji)}
                            className="w-8 h-8 rounded-lg hover:bg-surface-alt flex items-center justify-center text-base transition-transform hover:scale-110"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <textarea
                  ref={textareaRef}
                  className="flex-1 bg-transparent py-2 px-1 text-sm text-text-primary placeholder:text-text-muted focus:outline-none min-h-[38px] max-h-[128px] resize-none overflow-y-auto"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendMessage();
                    }
                  }}
                  placeholder={`Nhắn tin tới ${activeEmployee?.fullName || 'đồng nghiệp'}... (Enter gửi, Shift+Enter xuống dòng)`}
                  rows={1}
                  disabled={isUploading}
                />

                <button
                  type="button"
                  onClick={sendMessage}
                  disabled={(!input.trim() && !selectedFile) || isUploading}
                  className="w-9 h-9 mb-0.5 mr-0.5 bg-gradient-to-br from-brand-500 to-indigo-600 hover:from-brand-600 hover:to-indigo-700 disabled:from-gray-300 disabled:to-gray-300 disabled:dark:from-gray-700 disabled:dark:to-gray-700 disabled:text-gray-400 disabled:cursor-not-allowed text-white rounded-xl flex items-center justify-center transition-all shrink-0 shadow-sm"
                  title="Gửi tin nhắn"
                >
                  {isUploading ? (
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <Send className="w-4 h-4 ml-0.5" />
                  )}
                </button>
              </div>
            </div>
          </>
        ) : (
          /* Empty State when no conversation is selected */
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="w-16 h-16 rounded-2xl bg-brand-50 dark:bg-brand-500/15 text-brand-500 flex items-center justify-center mb-4 shadow-xs">
              <Sparkles className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-bold text-text-primary">Không gian trò chuyện nội bộ</h3>
            <p className="text-sm text-text-muted max-w-md mt-1">
              Chọn một đồng nghiệp ở danh sách bên trái để trao đổi công việc, gửi ảnh hoặc chia sẻ đoạn mã nguồn theo thời gian thực.
            </p>
            {colleagues.length > 0 && (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2 max-w-lg">
                {colleagues.slice(0, 5).map((emp) => (
                  <button
                    key={emp.id}
                    type="button"
                    onClick={() => handleSelectChat(emp.id.toString())}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface border border-border hover:border-brand-400 hover:bg-brand-50/50 dark:hover:bg-brand-500/10 transition-all text-xs font-medium text-text-primary shadow-2xs"
                  >
                    <span
                      className={`w-5 h-5 rounded-full bg-gradient-to-br ${getAvatarGradient(
                        emp.fullName || emp.id.toString()
                      )} text-white text-[9px] font-bold flex items-center justify-center`}
                    >
                      {getInitials(emp.fullName)}
                    </span>
                    {emp.fullName}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* RIGHT DRAWER: COLLEAGUE PROFILE & SHARED MEDIA */}
      {activeChatId && showInfoPanel && activeEmployee && (
        <aside className="hidden lg:flex w-72 shrink-0 border-l border-border bg-surface flex-col h-full overflow-y-auto animate-fade-in">
          <div className="p-4 border-b border-border flex items-center justify-between">
            <span className="font-bold text-sm text-text-primary">Thông tin cuộc trò chuyện</span>
            <button
              type="button"
              onClick={() => setShowInfoPanel(false)}
              className="p-1 rounded-lg hover:bg-surface-alt text-text-muted"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 flex flex-col items-center text-center border-b border-border">
            <div
              className={`w-16 h-16 rounded-2xl bg-gradient-to-br ${getAvatarGradient(
                activeEmployee.fullName || activeChatId
              )} text-white font-bold text-xl flex items-center justify-center shadow-md mb-3`}
            >
              {getInitials(activeEmployee.fullName)}
            </div>
            <h4 className="font-bold text-base text-text-primary">{activeEmployee.fullName}</h4>
            <p className="text-xs text-text-muted mt-0.5">{activeEmployee.code || activeEmployee.username}</p>
          </div>

          <div className="p-4 space-y-3 border-b border-border text-xs">
            <div className="flex items-center gap-2.5 text-text-sec">
              <Building2 className="w-4 h-4 text-text-muted shrink-0" />
              <span className="truncate">{activeEmployee.department || 'Chưa phân phòng'}</span>
            </div>
            {activeEmployee.position && (
              <div className="flex items-center gap-2.5 text-text-sec">
                <Briefcase className="w-4 h-4 text-text-muted shrink-0" />
                <span className="truncate">{activeEmployee.position}</span>
              </div>
            )}
            {activeEmployee.email && (
              <div className="flex items-center gap-2.5 text-text-sec">
                <Mail className="w-4 h-4 text-text-muted shrink-0" />
                <span className="truncate">{activeEmployee.email}</span>
              </div>
            )}
          </div>

          <div className="p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-text-sec">
              <span className="flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5" /> Ảnh đã chia sẻ
              </span>
              <span className="text-text-muted">{sharedImages.length}</span>
            </div>
            {sharedImages.length === 0 ? (
              <p className="text-xs text-text-muted italic py-4 text-center">Chưa có hình ảnh nào.</p>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                {sharedImages.map((imgMsg, idx) => (
                  <button
                    key={imgMsg.id ?? idx}
                    type="button"
                    onClick={() => setLightboxUrl(resolveMediaUrl(imgMsg.fileUrl))}
                    className="aspect-square rounded-lg overflow-hidden border border-border hover:opacity-90 transition-opacity"
                  >
                    <img
                      src={resolveMediaUrl(imgMsg.fileUrl)}
                      alt="shared"
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>
      )}

      {/* IMAGE LIGHTBOX MODAL */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setLightboxUrl(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh] flex flex-col items-end gap-2" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2">
              <a
                href={lightboxUrl}
                download
                target="_blank"
                rel="noopener noreferrer"
                className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors"
                title="Tải ảnh"
              >
                <Download className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors"
                title="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={lightboxUrl}
              alt="Full preview"
              className="max-w-full max-h-[82vh] rounded-xl object-contain shadow-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
}
