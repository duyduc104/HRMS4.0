import { useState, useRef, useEffect, useMemo } from 'react';
import {
  MessageCircle,
  X,
  Send,
  Bot,
  Mic,
  Loader2,
  Maximize2,
  Minimize2,
  Trash2,
} from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import api from '../../services/api';
import { useAuthStore } from '../../stores/useAuthStore';
import { MiniLeaveForm } from './components/MiniLeaveForm';
import { ChatChart } from './components/ChatChart';

interface Message {
  senderId: string;
  content: string;
}

const WELCOME_MESSAGE: Message = {
  senderId: 'ai-bot',
  content: 'Chào bạn, tôi là trợ lý ảo HR. Tôi có thể giúp gì cho bạn hôm nay?',
};

export function ChatbotWidget() {
  const { isAuthenticated, user, token } = useAuthStore();
  const location = useLocation();

  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

  // Khóa lưu lịch sử theo đúng user + phiên đăng nhập (tránh lộ lịch sử khi đổi tài khoản trên cùng trình duyệt)
  const storageKey = useMemo(() => {
    if (!user?.id || !token) return '';
    try {
      const payload = JSON.parse(atob(token.split('.')[1]));
      return `hrms_chat_history_${user.id}_${payload.loginTime || payload.iat || 'default'}`;
    } catch {
      return `hrms_chat_history_${user.id}`;
    }
  }, [user?.id, token]);

  const [messages, setMessages] = useState<Message[]>([WELCOME_MESSAGE]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const loadingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Khôi phục lịch sử khi đổi phiên đăng nhập
  useEffect(() => {
    if (!storageKey) {
      setMessages([WELCOME_MESSAGE]);
      return;
    }
    const saved = sessionStorage.getItem(storageKey);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setMessages(parsed);
          return;
        }
      } catch (e) {
        console.error('Failed to parse chat history', e);
      }
    }
    setMessages([WELCOME_MESSAGE]);
  }, [storageKey]);

  // Lưu lịch sử vào sessionStorage theo phiên hiện tại
  useEffect(() => {
    if (!storageKey) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(messages));
    } catch {}
  }, [messages, storageKey]);

  const isManagerOrAdmin = useMemo(() => {
    const r = (user?.role || '').toLowerCase();
    const rs = (user?.roles || []).map((x: any) =>
      (typeof x === 'string' ? x : x.name || '').toLowerCase()
    );
    return [r, ...rs].some((role) =>
      ['admin', 'hr_manager', 'department_manager', 'team_lead', 'accountant'].includes(role)
    );
  }, [user]);

  const getSuggestions = (pathname: string) => {
    if (pathname === '/' || pathname.includes('/dashboard')) {
      return isManagerOrAdmin
        ? [
            'Vẽ biểu đồ đi muộn 6 tháng gần nhất',
            'Vẽ biểu đồ quỹ lương các tháng trước',
            'Hôm nay có ai nghỉ phép không?',
          ]
        : [
            'Vẽ biểu đồ chuyên cần 6 tháng gần đây của tôi',
            'Tôi còn bao nhiêu ngày phép?',
            'Thời tiết hôm nay thế nào?',
          ];
    }
    if (pathname.includes('/attendance')) {
      return isManagerOrAdmin
        ? [
            'Vẽ sơ đồ đi muộn các tháng trước',
            'Tuần này những ai đi muộn?',
            'Tháng này tôi đi muộn mấy lần?',
          ]
        : [
            'Vẽ sơ đồ đi muộn 6 tháng gần đây của tôi',
            'Tháng này tôi đi muộn mấy lần?',
            'Tạo đơn giải trình',
          ];
    }
    if (pathname.includes('/leave')) {
      return isManagerOrAdmin
        ? [
            'Vẽ biểu đồ nghỉ phép 6 tháng gần nhất',
            'Tôi còn bao nhiêu ngày phép?',
            'Xin nghỉ phép ngày mai',
          ]
        : ['Tôi còn bao nhiêu ngày phép?', 'Xin nghỉ phép ngày mai', 'Lịch sử nghỉ phép của tôi'];
    }
    if (pathname.includes('/payroll')) {
      return isManagerOrAdmin
        ? [
            'Vẽ sơ đồ quỹ lương 6 tháng gần nhất',
            'Lương tháng này của tôi',
          ]
        : ['Vẽ biểu đồ lương 6 tháng gần đây của tôi', 'Lương tháng này của tôi'];
    }
    if (pathname.includes('/events')) {
      return ['Tôi có cuộc họp nào sắp tới không?', 'Lên lịch họp vào 15:00 ngày mai'];
    }
    if (pathname.includes('/policies') || pathname.includes('/documents')) {
      return ['Tìm tài liệu quy định công ty', 'Chính sách nghỉ phép'];
    }
    return ['Thời tiết hôm nay thế nào?', 'Đọc tin tức mới nhất', 'Tôi còn bao nhiêu ngày phép?'];
  };

  const suggestions = getSuggestions(location.pathname);

  useEffect(() => {
    let timer: any;
    if (cooldown > 0) {
      timer = setInterval(() => setCooldown((prev) => prev - 1), 1000);
    }
    return () => clearInterval(timer);
  }, [cooldown]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen, isExpanded]);

  useEffect(() => {
    const clearPendingTimeout = () => {
      if (loadingTimeoutRef.current) {
        clearTimeout(loadingTimeoutRef.current);
        loadingTimeoutRef.current = null;
      }
    };

    const handleProactive = (e: any) => {
      setMessages((prev) => [...prev, { senderId: 'ai-bot', content: e.detail.content }]);
      setIsOpen(true);
    };

    const handleAIResponse = (e: any) => {
      clearPendingTimeout();
      const content = e.detail?.content || '';
      // Tự động mở rộng khung chat khi phản hồi có chứa biểu đồ để nhìn rõ ngay
      if (content.includes('"type": "chart"') || content.includes('"type":"chart"')) {
        setIsExpanded(true);
      }
      setMessages((prev) => [...prev, { senderId: 'ai-bot', content }]);
      setIsLoading(false);
    };

    window.addEventListener('ai_proactive_message', handleProactive);
    window.addEventListener('ai_response', handleAIResponse);
    return () => {
      clearPendingTimeout();
      window.removeEventListener('ai_proactive_message', handleProactive);
      window.removeEventListener('ai_response', handleAIResponse);
    };
  }, []);

  if (!isAuthenticated) return null;

  const handleClearChat = () => {
    setMessages([WELCOME_MESSAGE]);
    if (storageKey) {
      sessionStorage.removeItem(storageKey);
    }
  };

  const sendMessage = async (overrideText?: string) => {
    const textToSend = (overrideText ?? input).trim();
    if (!textToSend || isLoading) return;

    const historySnapshot = messages;
    setMessages((prev) => [...prev, { senderId: 'me', content: textToSend }]);
    if (overrideText === undefined) {
      setInput('');
    }
    setIsLoading(true);

    // Timeout an toàn 45 giây phòng trường hợp mất gói tin Socket
    if (loadingTimeoutRef.current) clearTimeout(loadingTimeoutRef.current);
    loadingTimeoutRef.current = setTimeout(() => {
      setIsLoading(false);
      setMessages((prev) => [
        ...prev,
        {
          senderId: 'ai-bot',
          content: '⏱️ Phản hồi mất nhiều thời gian hơn dự kiến. Vui lòng thử gửi lại yêu cầu.',
        },
      ]);
    }, 45000);

    try {
      await api.post('/chat/send', {
        receiverId: 'ai-bot',
        content: textToSend,
        history: historySnapshot,
        currentPath: location.pathname,
      });
    } catch (error: any) {
      if (loadingTimeoutRef.current) {
        clearTimeout(loadingTimeoutRef.current);
        loadingTimeoutRef.current = null;
      }
      setIsLoading(false);
      if (error.response?.status === 429) {
        const retryTime = error.response.data?.retryAfter || 36;
        setCooldown(retryTime);
        setMessages((prev) => [
          ...prev,
          {
            senderId: 'ai-bot',
            content: `Hệ thống AI đang quá tải (giới hạn miễn phí). Vui lòng đợi ${retryTime} giây trước khi gửi tiếp.`,
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          { senderId: 'ai-bot', content: 'Xin lỗi, hệ thống AI hiện không khả dụng.' },
        ]);
      }
    }
  };

  const startListening = () => {
    // @ts-ignore
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    const recognition = new SpeechRecognition();
    recognition.lang = 'vi-VN';
    recognition.interimResults = false;

    recognition.onstart = () => setIsListening(true);

    recognition.onresult = (event: any) => {
      const text = event.results[0][0].transcript;
      setIsListening(false);
      sendMessage(text);
    };

    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);

    recognition.start();
  };

  return (
    <div className="fixed bottom-6 right-6 z-50">
      {isOpen ? (
        <div
          className={`${
            isExpanded
              ? 'w-[92vw] sm:w-[520px] h-[620px] max-h-[85vh]'
              : 'w-80 sm:w-96 h-[480px] max-h-[80vh]'
          } bg-surface rounded-2xl shadow-2xl flex flex-col border border-border overflow-hidden animate-fade-in origin-bottom-right transition-all duration-200`}
        >
          {/* Header */}
          <div className="px-4 py-3.5 bg-brand-600 text-white flex justify-between items-center shadow-md z-10 shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 bg-white/20 rounded-full flex items-center justify-center">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm leading-tight">Trợ lý AI HRMS</h3>
                <p className="text-[10px] text-brand-100">Hỗ trợ tra cứu & vẽ biểu đồ đa tháng</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleClearChat}
                className="p-1.5 hover:bg-white/20 rounded-lg transition-colors"
                title="Làm mới đoạn chat"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsExpanded((v) => !v)}
                className="p-1.5 hover:bg-white/20 rounded-lg transition-colors"
                title={isExpanded ? 'Thu nhỏ khung chat' : 'Phóng to khung chat'}
              >
                {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 hover:bg-white/20 rounded-lg transition-colors"
                title="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 p-4 overflow-y-auto bg-surface-alt/30 flex flex-col gap-3">
            {messages.map((m, i) => {
              const isMe = m.senderId === 'me';
              const hasChart =
                !isMe &&
                (m.content.includes('"type": "chart"') || m.content.includes('"type":"chart"'));
              return (
                <div
                  key={i}
                  className={`flex flex-col ${
                    hasChart ? 'w-[95%]' : 'max-w-[88%]'
                  } ${isMe ? 'self-end' : 'self-start'}`}
                >
                  <div
                    className={`px-4 py-2.5 rounded-2xl text-sm shadow-sm prose prose-sm dark:prose-invert max-w-none min-w-0 break-words overflow-x-auto ${
                      isMe
                        ? 'bg-brand-500 text-white rounded-tr-sm'
                        : 'bg-surface border border-border text-text-primary rounded-tl-sm'
                    }`}
                  >
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        a({ href, children, ...props }) {
                          if (href && href.startsWith('/')) {
                            return (
                              <Link to={href} {...props} className="text-brand-600 hover:underline">
                                {children}
                              </Link>
                            );
                          }
                          return (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-brand-600 hover:underline"
                              {...props}
                            >
                              {children}
                            </a>
                          );
                        },
                        p({ children }) {
                          return <p className="m-0 leading-relaxed">{children}</p>;
                        },
                        pre({ node, children, ...props }: any) {
                          const codeNode = node?.children?.[0];
                          const className = codeNode?.properties?.className;
                          const isChatops = Array.isArray(className)
                            ? className.includes('language-chatops')
                            : className === 'language-chatops';

                          if (isChatops) {
                            return <div className="not-prose w-full">{children}</div>;
                          }
                          return <pre {...props}>{children}</pre>;
                        },
                        code({ className, children, ...props }: any) {
                          const match = /language-(\w+)/.exec(className || '');
                          if (match && match[1] === 'chatops') {
                            try {
                              const data = JSON.parse(String(children));
                              if (data.type === 'leave_request') return <MiniLeaveForm data={data} />;
                              if (data.type === 'chart') return <ChatChart chartData={data.chartData} />;
                            } catch (e) {
                              console.error('Lỗi parse ChatOps:', e);
                            }
                          }
                          return (
                            <code className={className} {...props}>
                              {children}
                            </code>
                          );
                        },
                      }}
                    >
                      {m.content}
                    </ReactMarkdown>
                  </div>
                </div>
              );
            })}

            {isLoading && (
              <div className="self-start px-4 py-2.5 rounded-2xl bg-surface border border-border text-text-muted text-sm flex items-center gap-2 rounded-tl-sm shadow-sm">
                <span className="w-2 h-2 bg-brand-500 rounded-full animate-bounce" />
                <span className="w-2 h-2 bg-brand-500 rounded-full animate-bounce delay-100" />
                <span className="w-2 h-2 bg-brand-500 rounded-full animate-bounce delay-200" />
              </div>
            )}

            {/* Contextual Suggestions */}
            {!isLoading && messages.length > 0 && messages[messages.length - 1].senderId === 'ai-bot' && (
              <div className="flex flex-wrap gap-2 mt-2 self-start animate-fade-in max-w-[95%]">
                <div className="w-full text-xs text-text-muted mb-0.5 ml-1 flex items-center gap-1">
                  ✨ Gợi ý nhanh:
                </div>
                {suggestions.map((sug, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => sendMessage(sug)}
                    className="text-xs bg-brand-50 hover:bg-brand-100 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 dark:hover:bg-brand-900/60 border border-brand-200 dark:border-brand-800 px-3 py-1.5 rounded-full transition-colors text-left"
                  >
                    {sug}
                  </button>
                ))}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Input */}
          <div className="p-3 bg-surface border-t border-border flex gap-2 shrink-0">
            {cooldown > 0 ? (
              <div className="flex-1 bg-red-50 text-red-500 border border-red-200 rounded-full px-4 py-2 text-sm flex items-center justify-center font-medium">
                Vui lòng đợi {cooldown}s để gửi tiếp...
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={startListening}
                  disabled={isLoading || isListening}
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                    isListening
                      ? 'bg-red-50 text-red-500 animate-pulse'
                      : 'bg-surface-alt text-text-muted hover:text-brand-500'
                  }`}
                  title="Nhập bằng giọng nói"
                >
                  {isListening ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
                </button>
                <input
                  className="flex-1 bg-surface-alt border border-border rounded-full px-4 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-brand-500 transition-shadow"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
                  placeholder="Hỏi dữ liệu hoặc yêu cầu vẽ biểu đồ..."
                  disabled={isLoading || isListening}
                />
                <button
                  id="chat-send-btn"
                  type="button"
                  onClick={() => sendMessage()}
                  disabled={!input.trim() || isLoading}
                  className="w-10 h-10 bg-brand-600 hover:bg-brand-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-white rounded-full flex items-center justify-center shrink-0 transition-colors shadow-sm"
                  title="Gửi"
                >
                  <Send className="w-4 h-4 ml-0.5" />
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="w-14 h-14 bg-brand-600 hover:bg-brand-700 text-white rounded-full shadow-lg flex items-center justify-center transition-transform hover:scale-110 active:scale-95 group relative"
          title="Mở Trợ lý AI"
        >
          <Bot className="w-7 h-7 group-hover:hidden" />
          <MessageCircle className="w-7 h-7 hidden group-hover:block" />
          <span className="absolute top-0 right-0 w-3.5 h-3.5 bg-green-500 border-2 border-white rounded-full" />
        </button>
      )}
    </div>
  );
}
