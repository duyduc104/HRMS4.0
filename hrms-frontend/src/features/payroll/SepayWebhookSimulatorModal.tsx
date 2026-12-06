import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import {
  X,
  Send,
  RotateCcw,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Terminal,
  Landmark,
  Code2,
} from 'lucide-react';
import api from '../../services/api';
import { Button } from '../../components/ui/Button/Button';
import { formatCurrency } from '../../utils/format';
import { toast } from '../../stores/useToastStore';

interface SepayWebhookSimulatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  payrolls: any[];
  selectedPeriod: string;
  onRefreshPayrolls: () => void;
}

interface SimulationLogEntry {
  id: string;
  time: string;
  httpStatus: number;
  success: boolean;
  code?: string;
  message: string;
  transactionRef?: string;
  processedItems: any[];
  skippedItems: any[];
  requestPayload: any;
}

export const SepayWebhookSimulatorModal: React.FC<SepayWebhookSimulatorModalProps> = ({
  isOpen,
  onClose,
  payrolls,
  selectedPeriod,
  onRefreshPayrolls,
}) => {
  const [gateway, setGateway] = useState('MBBank');
  const [transferType, setTransferType] = useState<'out' | 'in'>('out');
  const [transferAmount, setTransferAmount] = useState<string>('0');
  const [content, setContent] = useState<string>('');
  const [referenceCode, setReferenceCode] = useState<string>('');
  const [pickedIds, setPickedIds] = useState<number[]>([]);

  const [simulateAuthCheck, setSimulateAuthCheck] = useState(false);
  const [webhookToken, setWebhookToken] = useState('SEPAY_SANDBOX_DEMO_TOKEN');
  const [tokenDescription, setTokenDescription] = useState('');
  const [showRawJson, setShowRawJson] = useState(false);

  const [isSending, setIsSending] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [logs, setLogs] = useState<SimulationLogEntry[]>([]);

  const approvedPayrolls = useMemo(
    () => payrolls.filter((p) => p.status === 'Approved'),
    [payrolls]
  );
  const paidPayrolls = useMemo(
    () => payrolls.filter((p) => p.status === 'Paid'),
    [payrolls]
  );

  // Tải thông tin cấu hình Sandbox từ server
  useEffect(() => {
    if (!isOpen) return;
    setReferenceCode(`FT${Date.now().toString().slice(-8)}`);
    api
      .get('/sepay/sandbox/config')
      .then((res) => {
        if (res.data?.tokenDescription) {
          setTokenDescription(res.data.tokenDescription);
        }
        if (res.data?.demoToken) {
          setWebhookToken(res.data.demoToken);
        }
      })
      .catch(() => {});
  }, [isOpen]);

  // Tự động chọn sẵn phiếu Approved đầu tiên khi mở modal nếu chưa chọn
  useEffect(() => {
    if (!isOpen) return;
    if (approvedPayrolls.length > 0) {
      const first = approvedPayrolls[0];
      setPickedIds([first.id]);
      setTransferAmount(String(Math.round(Number(first.netSalary || 0))));
      setContent(`Chuyen luong thang ${selectedPeriod} L${first.id}`);
      setTransferType('out');
      setSimulateAuthCheck(false);
    } else if (payrolls.length > 0) {
      setPickedIds([]);
      setTransferAmount('0');
      setContent(`Chuyen luong thang ${selectedPeriod}`);
    }
  }, [isOpen, approvedPayrolls.length, selectedPeriod]);

  if (!isOpen) return null;

  const syncFromPickedIds = (nextIds: number[]) => {
    setPickedIds(nextIds);
    const chosen = payrolls.filter((p) => nextIds.includes(p.id));
    const sum = chosen.reduce((acc, p) => acc + Math.round(Number(p.netSalary || 0)), 0);
    setTransferAmount(String(sum));
    const codePart = chosen.map((p) => `L${p.id}`).join(' ');
    setContent(
      codePart
        ? `Chuyen luong T${selectedPeriod.replace('/', '-')} ${codePart}`
        : `Chuyen luong T${selectedPeriod.replace('/', '-')}`
    );
  };

  const togglePickPayroll = (id: number) => {
    if (pickedIds.includes(id)) {
      syncFromPickedIds(pickedIds.filter((x) => x !== id));
    } else {
      syncFromPickedIds([...pickedIds, id]);
    }
  };

  // Các kịch bản mẫu 1-click
  const applyScenario = (
    scenario: 'single_ok' | 'batch_ok' | 'underpay' | 'wrong_code' | 'invalid_token'
  ) => {
    setReferenceCode(`FT${Date.now().toString().slice(-8)}`);
    setTransferType('out');

    if (scenario === 'single_ok') {
      if (approvedPayrolls.length === 0) {
        toast.warning('Chưa có phiếu Đã duyệt', 'Hãy bấm Duyệt & Gửi hoặc Reset các phiếu Đã thanh toán để test.');
        return;
      }
      const p = approvedPayrolls[0];
      setSimulateAuthCheck(false);
      syncFromPickedIds([p.id]);
      return;
    }

    if (scenario === 'batch_ok') {
      if (approvedPayrolls.length === 0) {
        toast.warning('Chưa có phiếu Đã duyệt', 'Hãy bấm Duyệt & Gửi hoặc Reset các phiếu Đã thanh toán để test.');
        return;
      }
      const batch = approvedPayrolls.slice(0, 5).map((p) => p.id);
      setSimulateAuthCheck(false);
      syncFromPickedIds(batch);
      return;
    }

    if (scenario === 'underpay') {
      const target = approvedPayrolls[0] || payrolls[0];
      if (!target) return;
      setPickedIds([target.id]);
      const half = Math.max(1000, Math.floor(Number(target.netSalary || 1000000) / 2));
      setTransferAmount(String(half));
      setContent(`Chuyen thieu luong L${target.id}`);
      setSimulateAuthCheck(false);
      return;
    }

    if (scenario === 'wrong_code') {
      setPickedIds([]);
      setTransferAmount('10000000');
      setContent('Chuyen luong nham ma L999999');
      setSimulateAuthCheck(false);
      return;
    }

    if (scenario === 'invalid_token') {
      const target = approvedPayrolls[0] || payrolls[0];
      if (target) {
        setPickedIds([target.id]);
        setTransferAmount(String(Math.round(Number(target.netSalary || 5000000))));
        setContent(`Chuyen luong L${target.id}`);
      }
      setSimulateAuthCheck(true);
      setWebhookToken('WRONG_FAKE_TOKEN_999');
    }
  };

  const webhookPayload = {
    isSimulation: true,
    simulateAuthCheck,
    gateway,
    transactionDate: new Date().toISOString(),
    transferType,
    transferAmount: Number(transferAmount || 0),
    content,
    referenceCode: referenceCode || `FT${Date.now().toString().slice(-8)}`,
  };

  const handleFireWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSending(true);
    const baseUrl = api.defaults.baseURL || '/api';

    try {
      // Dùng axios độc lập để không bị interceptor JWT của user ghi đè header hoặc tự logout khi test lỗi 401
      const res = await axios.post(`${baseUrl}/sepay/webhook`, webhookPayload, {
        headers: {
          'Content-Type': 'application/json',
          ...(simulateAuthCheck && webhookToken
            ? { Authorization: `Bearer ${webhookToken}` }
            : {}),
        },
        validateStatus: () => true,
      });

      const data = res.data || {};
      const isOk = res.status === 200 && data.success === true;

      const entry: SimulationLogEntry = {
        id: `${Date.now()}`,
        time: new Date().toLocaleTimeString('vi-VN'),
        httpStatus: res.status,
        success: isOk,
        code: data.code,
        message: data.message || 'Đã nhận phản hồi từ Webhook',
        transactionRef: data.transactionRef,
        processedItems: data.processedItems || [],
        skippedItems: data.skippedItems || [],
        requestPayload: webhookPayload,
      };

      setLogs((prev) => [entry, ...prev].slice(0, 15));
      setReferenceCode(`FT${Date.now().toString().slice(-8)}`);

      if (isOk && entry.processedItems.length > 0) {
        toast.success('Giải ngân thành công', entry.message);
        onRefreshPayrolls();
      } else if (res.status === 401) {
        toast.error('401 Unauthorized', entry.message);
      } else {
        toast.warning('Không gạch nợ', entry.message);
      }
    } catch (err: any) {
      toast.error('Lỗi kết nối Webhook', err.message || 'Không gọi được /api/sepay/webhook');
    } finally {
      setIsSending(false);
    }
  };

  const handleResetPaid = async () => {
    if (paidPayrolls.length === 0) return;
    try {
      setIsResetting(true);
      const [month, year] = selectedPeriod.split('/');
      const res = await api.post('/sepay/sandbox/reset', {
        month: Number(month),
        year: Number(year),
      });
      toast.success('Đã khôi phục Sandbox', res.data?.message || 'Đã chuyển lại về trạng thái Đã duyệt');
      onRefreshPayrolls();
    } catch (err: any) {
      toast.error('Lỗi reset', err?.response?.data?.message || 'Không thể reset trạng thái');
    } finally {
      setIsResetting(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 md:p-6 bg-black/55 backdrop-blur-sm animate-fade-in">
      <div className="bg-surface w-full max-w-6xl h-[88vh] rounded-2xl shadow-2xl border border-border flex flex-col overflow-hidden">
        {/* Header chuẩn với nút X góc phải */}
        <div className="px-5 py-4 border-b border-border bg-surface flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <Landmark className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-bold text-text-primary">
                  Giả lập Ngân hàng & SePay Webhook Sandbox
                </h2>
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  Kỳ {selectedPeriod}
                </span>
              </div>
              <p className="text-xs text-text-muted truncate">
                Mô phỏng giao dịch chuyển lương ngân hàng bắn biến động số dư về POST /api/sepay/webhook theo thời gian thực.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 ml-auto">
            {paidPayrolls.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleResetPaid}
                disabled={isResetting}
                className="text-amber-600 border-amber-300 hover:bg-amber-50 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                {isResetting
                  ? 'Đang reset...'
                  : `Reset ${paidPayrolls.length} phiếu đã trả để test lại`}
              </Button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-surface-alt transition-colors"
              title="Đóng cửa sổ"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body 2 cột */}
        <div className="flex-1 flex flex-col lg:flex-row overflow-hidden min-h-0">
          {/* Cột trái: Form giả lập chuyển khoản ngân hàng */}
          <div className="w-full lg:w-[54%] p-5 overflow-y-auto border-b lg:border-b-0 lg:border-r border-border space-y-4">
            {/* Kịch bản nhanh 1-click */}
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-text-muted mb-2">
                Kịch bản kiểm thử nhanh (1-Click):
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => applyScenario('single_ok')}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800 transition-colors"
                >
                  ✅ Chuyển chuẩn 1 người
                </button>
                <button
                  type="button"
                  onClick={() => applyScenario('batch_ok')}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800 transition-colors"
                >
                  ✅ Chuyển gộp nhiều người
                </button>
                <button
                  type="button"
                  onClick={() => applyScenario('underpay')}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800 transition-colors"
                >
                  ⚠️ Chuyển thiếu tiền
                </button>
                <button
                  type="button"
                  onClick={() => applyScenario('wrong_code')}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-orange-50 text-orange-700 border border-orange-200 hover:bg-orange-100 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800 transition-colors"
                >
                  ❌ Sai mã nội dung CK
                </button>
                <button
                  type="button"
                  onClick={() => applyScenario('invalid_token')}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800 transition-colors"
                >
                  🔒 Sai API Token (401)
                </button>
              </div>
            </div>

            {/* Danh sách chọn phiếu lương để tự điền mã L<id> */}
            <div className="border border-border rounded-xl overflow-hidden bg-surface-alt/30">
              <div className="px-3.5 py-2.5 border-b border-border flex items-center justify-between bg-surface-alt/60">
                <span className="text-xs font-semibold text-text-primary">
                  Chọn phiếu lương để tự điền nội dung & số tiền ({pickedIds.length} đã chọn)
                </span>
                <span className="text-[11px] text-text-muted">
                  Đã duyệt: {approvedPayrolls.length} • Đã trả: {paidPayrolls.length}
                </span>
              </div>
              <div className="max-h-40 overflow-y-auto divide-y divide-border/60">
                {payrolls.length === 0 ? (
                  <div className="p-4 text-xs text-center text-text-muted">
                    Chưa có phiếu lương nào trong kỳ {selectedPeriod}.
                  </div>
                ) : (
                  payrolls.map((p) => {
                    const checked = pickedIds.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer hover:bg-surface transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePickPayroll(p.id)}
                            className="rounded border-border text-brand-600 focus:ring-brand-500 w-3.5 h-3.5"
                          />
                          <span className="font-mono font-bold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                            L{p.id}
                          </span>
                          <span className="font-medium text-text-primary truncate">
                            {p.employee?.fullName || 'Nhân viên'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono font-semibold text-text-primary">
                            {formatCurrency(p.netSalary)}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              p.status === 'Paid'
                                ? 'bg-green-100 text-green-700'
                                : p.status === 'Approved'
                                  ? 'bg-blue-100 text-blue-700'
                                  : 'bg-yellow-100 text-yellow-700'
                            }`}
                          >
                            {p.status === 'Paid'
                              ? 'Đã trả'
                              : p.status === 'Approved'
                                ? 'Đã duyệt'
                                : 'Chờ duyệt'}
                          </span>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            {/* Form chi tiết biến động số dư */}
            <form onSubmit={handleFireWebhook} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-text-sec mb-1">
                    Ngân hàng giải ngân
                  </label>
                  <select
                    value={gateway}
                    onChange={(e) => setGateway(e.target.value)}
                    className="w-full h-9 px-2.5 text-sm rounded-lg border border-border bg-surface text-text-primary"
                  >
                    <option value="MBBank">MBBank</option>
                    <option value="Vietcombank">Vietcombank</option>
                    <option value="Techcombank">Techcombank</option>
                    <option value="ACB">ACB</option>
                    <option value="BIDV">BIDV</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-text-sec mb-1">
                    Loại biến động
                  </label>
                  <select
                    value={transferType}
                    onChange={(e) => setTransferType(e.target.value as 'out' | 'in')}
                    className="w-full h-9 px-2.5 text-sm rounded-lg border border-border bg-surface text-text-primary"
                  >
                    <option value="out">Tiền ra (out - Giải ngân)</option>
                    <option value="in">Tiền vào (in - Bỏ qua)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-text-sec mb-1">
                    Mã giao dịch NH
                  </label>
                  <input
                    type="text"
                    value={referenceCode}
                    onChange={(e) => setReferenceCode(e.target.value)}
                    className="w-full h-9 px-2.5 text-sm font-mono rounded-lg border border-border bg-surface text-text-primary"
                    placeholder="FT26336..."
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-text-sec mb-1">
                    Số tiền chuyển khoản (VNĐ)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-mono font-bold rounded-lg border border-border bg-surface text-brand-600"
                    required
                  />
                  <p className="text-[11px] text-text-muted mt-0.5">
                    Hiển thị: {formatCurrency(Number(transferAmount || 0))}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-text-sec mb-1">
                    Nội dung chuyển khoản (chứa L&lt;id&gt; hoặc TU&lt;id&gt;)
                  </label>
                  <input
                    type="text"
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-mono rounded-lg border border-border bg-surface text-text-primary"
                    placeholder="VD: Chuyen luong L12 L15"
                    required
                  />
                  <p className="text-[11px] text-text-muted mt-0.5">
                    Có thể ghi gộp nhiều mã cách nhau bởi dấu cách (VD: L1 L2)
                  </p>
                </div>
              </div>

              {/* Tùy chọn test xác thực SEPAY_WEBHOOK_TOKEN */}
              <div className="p-3 rounded-xl border border-border bg-surface-alt/40 space-y-2">
                <label className="flex items-center gap-2 text-xs font-medium text-text-primary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={simulateAuthCheck}
                    onChange={(e) => setSimulateAuthCheck(e.target.checked)}
                    className="rounded border-border text-brand-600 focus:ring-brand-500"
                  />
                  <ShieldCheck className="w-4 h-4 text-brand-500" />
                  <span>Bật kiểm tra bảo mật Header Authorization: Bearer &lt;SEPAY_WEBHOOK_TOKEN&gt;</span>
                </label>

                {simulateAuthCheck && (
                  <div>
                    <input
                      type="text"
                      value={webhookToken}
                      onChange={(e) => setWebhookToken(e.target.value)}
                      placeholder="Nhập API Token SePay..."
                      className="w-full h-9 px-3 text-xs font-mono rounded-lg border border-border bg-surface text-text-primary"
                    />
                    {tokenDescription && (
                      <p className="text-[11px] text-text-muted mt-1">{tokenDescription}</p>
                    )}
                  </div>
                )}
              </div>

              {/* Xem trước JSON Payload */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowRawJson((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-600 hover:underline"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>{showRawJson ? 'Ẩn JSON Payload' : 'Xem JSON Webhook gửi đi'}</span>
                </button>
                {showRawJson && (
                  <pre className="mt-2 p-3 rounded-lg bg-gray-950 text-emerald-400 text-[11px] font-mono overflow-x-auto">
                    {JSON.stringify(webhookPayload, null, 2)}
                  </pre>
                )}
              </div>

              <div className="pt-1 flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  isLoading={isSending}
                  className="w-full sm:w-auto px-5 bg-blue-600 hover:bg-blue-700"
                >
                  <Send className="w-4 h-4 mr-2" />
                  Bắn Webhook Chuyển Khoản Ngay
                </Button>
              </div>
            </form>
          </div>

          {/* Cột phải: Nhật ký phản hồi trực tiếp từ Server */}
          <div className="w-full lg:w-[46%] flex flex-col bg-surface-alt/20 min-h-0">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between bg-surface-alt/50">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-text-sec">
                <Terminal className="w-4 h-4 text-brand-500" />
                <span>Nhật ký phản hồi Webhook ({logs.length})</span>
              </div>
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLogs([])}
                  className="text-xs text-text-muted hover:text-red-500"
                >
                  Xóa log
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {logs.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 text-text-muted">
                  <Terminal className="w-10 h-10 opacity-30 mb-2" />
                  <p className="text-sm font-medium text-text-sec">Chưa có giao dịch mô phỏng nào</p>
                  <p className="text-xs mt-1 max-w-xs">
                    Chọn một kịch bản ở bên trái rồi bấm <strong>"Bắn Webhook Chuyển Khoản Ngay"</strong> để xem kết quả đối soát chi tiết từ server.
                  </p>
                </div>
              ) : (
                logs.map((log) => (
                  <div
                    key={log.id}
                    className={`rounded-xl border p-3.5 text-xs space-y-2 bg-surface shadow-sm ${
                      log.success
                        ? 'border-emerald-300 dark:border-emerald-800'
                        : log.httpStatus === 401
                          ? 'border-red-300 dark:border-red-800'
                          : 'border-amber-300 dark:border-amber-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-bold">
                        {log.success ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        ) : (
                          <AlertTriangle
                            className={`w-4 h-4 ${
                              log.httpStatus === 401 ? 'text-red-600' : 'text-amber-600'
                            }`}
                          />
                        )}
                        <span
                          className={
                            log.success
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : log.httpStatus === 401
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }
                        >
                          HTTP {log.httpStatus} {log.code ? `• ${log.code}` : ''}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-text-muted">{log.time}</span>
                    </div>

                    <p className="text-text-primary font-medium leading-relaxed">{log.message}</p>

                    {log.processedItems.length > 0 && (
                      <div className="bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 rounded-lg p-2 space-y-1">
                        <p className="font-semibold text-emerald-800 dark:text-emerald-300">
                          Đã gạch nợ thành công ({log.processedItems.length}):
                        </p>
                        {log.processedItems.map((it, idx) => (
                          <div key={idx} className="flex justify-between font-mono text-[11px]">
                            <span>
                              [{it.code}] {it.employeeName}
                            </span>
                            <span className="font-bold">{formatCurrency(it.amount)}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {log.skippedItems.length > 0 && (
                      <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg p-2 space-y-1">
                        <p className="font-semibold text-amber-800 dark:text-amber-300">
                          Bỏ qua / Từ chối ({log.skippedItems.length}):
                        </p>
                        {log.skippedItems.map((it, idx) => (
                          <div key={idx} className="text-[11px]">
                            <span className="font-mono font-bold">[{it.code}]</span>{' '}
                            {it.employeeName ? `${it.employeeName}: ` : ''}
                            <span className="text-text-sec">{it.reason}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
