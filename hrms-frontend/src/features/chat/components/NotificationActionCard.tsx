import { ArrowRight, CheckCircle2, ExternalLink, FileEdit } from 'lucide-react';

export interface ExecuteNotificationPayload {
  type: 'execute_notification';
  autoNavigate?: boolean;
  executed?: boolean;
  notificationId?: string;
  actionType:
    | 'prefill_explanation'
    | 'prefill_leave'
    | 'review_explanation'
    | 'review_leave'
    | 'open_meeting'
    | 'navigate';
  targetPath: string;
  externalUrl?: string;
  title?: string;
  prefill?: {
    employeeName?: string;
    department?: string;
    date?: string;
    recordedTime?: string;
    proposedCheckIn?: string;
    proposedCheckOut?: string;
    explanationType?: 'Late' | 'Missing_Punch' | 'Leave_Early';
    leaveType?: string;
    startDate?: string;
    endDate?: string;
    reason?: string;
    notificationTitle?: string;
  };
}

const EXPLANATION_TYPE_LABELS: Record<string, string> = {
  Late: 'Đi muộn',
  Missing_Punch: 'Quên chấm công (Check-in/Check-out)',
  Leave_Early: 'Về sớm',
};

export function NotificationActionCard({
  data,
  onExecute,
}: {
  data: ExecuteNotificationPayload;
  onExecute: (payload: ExecuteNotificationPayload) => void;
}) {
  const prefill = data.prefill || {};
  const isExplanation = data.actionType === 'prefill_explanation';
  const isLeave = data.actionType === 'prefill_leave';

  return (
    <div className="bg-surface border border-brand-200 dark:border-brand-800 p-3.5 rounded-xl mt-2 shadow-sm w-full">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <h4 className="font-bold text-xs sm:text-sm flex items-center gap-1.5 text-brand-700 dark:text-brand-300">
          <FileEdit className="w-4 h-4 shrink-0" />
          <span>{data.title || 'Thực hiện nội dung thông báo'}</span>
        </h4>
        {data.executed && (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-full shrink-0">
            <CheckCircle2 className="w-3 h-3" />
            Đã mở
          </span>
        )}
      </div>

      {(isExplanation || isLeave) && (
        <div className="space-y-1.5 text-xs mb-3 bg-surface-alt/70 p-2.5 rounded-lg border border-border/70">
          {prefill.employeeName && (
            <div className="flex justify-between gap-2">
              <span className="text-text-muted">Nhân viên:</span>
              <span className="font-semibold text-text-primary text-right">
                {prefill.employeeName}
                {prefill.department ? ` (${prefill.department})` : ''}
              </span>
            </div>
          )}
          {isExplanation && prefill.date && (
            <div className="flex justify-between gap-2">
              <span className="text-text-muted">Ngày giải trình:</span>
              <span className="font-semibold text-text-primary">{prefill.date}</span>
            </div>
          )}
          {isExplanation && (prefill.recordedTime || prefill.proposedCheckIn) && (
            <div className="flex justify-between gap-2">
              <span className="text-text-muted">Thời gian:</span>
              <span className="font-medium text-text-primary text-right">
                {prefill.recordedTime ||
                  `${prefill.proposedCheckIn || '08:00'} - ${prefill.proposedCheckOut || '17:00'}`}
              </span>
            </div>
          )}
          {isExplanation && prefill.explanationType && (
            <div className="flex justify-between gap-2">
              <span className="text-text-muted">Loại vi phạm:</span>
              <span className="font-semibold text-amber-600 dark:text-amber-400 text-right">
                {EXPLANATION_TYPE_LABELS[prefill.explanationType] || prefill.explanationType}
              </span>
            </div>
          )}
          {isLeave && (prefill.startDate || prefill.endDate) && (
            <div className="flex justify-between gap-2">
              <span className="text-text-muted">Thời gian nghỉ:</span>
              <span className="font-medium text-text-primary text-right">
                {prefill.startDate ? new Date(prefill.startDate).toLocaleDateString('vi-VN') : ''}
                {prefill.endDate ? ` → ${new Date(prefill.endDate).toLocaleDateString('vi-VN')}` : ''}
              </span>
            </div>
          )}
          <div className="flex justify-between gap-2 pt-1 border-t border-border/60">
            <span className="text-text-muted">Lý do:</span>
            <span className="italic text-brand-600 dark:text-brand-400 font-medium">
              Để trống (Nhân viên tự điền)
            </span>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <button
          type="button"
          onClick={() => onExecute(data)}
          className="w-full bg-brand-600 hover:bg-brand-700 text-white py-2 px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 shadow-sm"
        >
          <span>
            {isExplanation
              ? data.executed
                ? 'Mở lại biểu mẫu Giải trình'
                : 'Vào Giải trình & điền sẵn thông tin'
              : isLeave
                ? data.executed
                  ? 'Mở lại biểu mẫu Nghỉ phép'
                  : 'Vào Nghỉ phép & điền sẵn thông tin'
                : data.executed
                  ? 'Mở lại trang chức năng'
                  : 'Thực hiện ngay'}
          </span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>

        {data.externalUrl && (
          <a
            href={data.externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full bg-surface-alt hover:bg-border/40 text-brand-600 dark:text-brand-300 border border-border py-1.5 px-3 rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5"
          >
            <span>Tham gia liên kết ngoài (Meet)</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </div>
    </div>
  );
}
