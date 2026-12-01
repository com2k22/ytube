import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { useToast } from '@/components/common/Toast';

interface IssueRow {
  id: string;
  kind: 'crash' | 'error' | 'video';
  message: string;
  detail: string | null;
  device_label: string | null;
  device_id: string | null;
  app_version: string | null;
  created_at: string;
}

/** Nhiều lần gặp CÙNG 1 lỗi → gộp thành 1 dòng ("3 lần, gần nhất 5 phút trước"). */
interface IssueGroup {
  key: string;
  kind: IssueRow['kind'];
  message: string;
  count: number;
  lastAt: string;
  devices: string[];
  sample: IssueRow;
}

const COLLAPSE_LIMIT = 4;

const KIND_LABEL: Record<IssueRow['kind'], string> = {
  crash: 'App tự mở lại',
  video: 'Không phát được',
  error: 'Lỗi trong app',
};

function agoLabel(iso: string): string {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ trước`;
  return `${Math.floor(hours / 24)} ngày trước`;
}

/**
 * RecentIssuesCard — "Sự cố gần đây" (v1.3.0): lỗi mà các thiết bị trong nhà (TV, iPad, điện
 * thoại của bé) đã gặp trong 30 ngày qua — app tự mở lại vì lỗi, video không phát được (bị xoá,
 * chủ kênh tắt cho nhúng, link Drive hỏng...). Nhờ vậy bố mẹ biết nội dung nào nên gỡ/sửa mà
 * không phải chờ bé kêu. Dữ liệu do errorReporter.ts ghi; chỉ bố mẹ đã đăng nhập mới xem được.
 */
export function RecentIssuesCard() {
  const { showToast } = useToast();
  const [groups, setGroups] = useState<IssueGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('client_errors')
      .select('id, kind, message, detail, device_label, device_id, app_version, created_at')
      .order('created_at', { ascending: false })
      .limit(200);
    setLoading(false);
    if (error) {
      // Bảng chưa có (chưa chạy supabase/023_...sql) → coi như chưa có sự cố nào.
      setGroups([]);
      return;
    }
    const map = new Map<string, IssueGroup>();
    for (const row of (data ?? []) as IssueRow[]) {
      const key = `${row.kind}|${row.message}`;
      const g = map.get(key);
      const device = row.device_label ?? 'Thiết bị không rõ';
      if (g) {
        g.count += 1;
        if (g.devices.indexOf(device) < 0) g.devices.push(device);
      } else {
        map.set(key, { key, kind: row.kind, message: row.message, count: 1, lastAt: row.created_at, devices: [device], sample: row });
      }
    }
    setGroups(Array.from(map.values()));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const clearAll = async () => {
    if (!window.confirm('Xoá hết danh sách sự cố? (Chỉ xoá nhật ký, không ảnh hưởng gì tới app.)')) return;
    // RLS chỉ cho xoá lỗi của đúng gia đình mình — điều kiện "id khác rỗng" chỉ để thoả yêu cầu
    // phải có bộ lọc của thư viện Supabase khi xoá.
    const { error } = await supabase.from('client_errors').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    if (error) showToast('Có lỗi khi xoá — thử lại nhé.');
    else {
      showToast('Đã xoá danh sách sự cố');
      setGroups([]);
    }
  };

  const shown = expanded ? groups : groups.slice(0, COLLAPSE_LIMIT);

  return (
    <div className="settings-card" style={{ marginTop: 20 }}>
      <h4>
        <AlertTriangle className="icon icon-lead" aria-hidden="true" /> Sự cố gần đây
      </h4>
      <p style={{ opacity: 0.65, margin: '-6px 0 16px', fontSize: 12.5 }}>
        Lỗi các thiết bị trong nhà đã gặp (30 ngày gần nhất). Bấm vào 1 dòng để xem chi tiết.
      </p>

      {loading ? (
        <p style={{ opacity: 0.6 }}>Đang tải...</p>
      ) : groups.length === 0 ? (
        <p style={{ opacity: 0.6 }}>Không có sự cố nào. 👍</p>
      ) : (
        <>
          {shown.map((g) => (
            <div key={g.key} className="added-item" style={{ marginBottom: 8, display: 'block' }}>
              <button
                className="issue-row-btn"
                data-region="pissues"
                tabIndex={0}
                onClick={() => setOpenKey(openKey === g.key ? null : g.key)}
              >
                <div style={{ fontWeight: 700 }}>
                  {KIND_LABEL[g.kind]}: <span style={{ fontWeight: 500 }}>{g.message}</span>
                </div>
                <div style={{ opacity: 0.6, fontSize: 12, marginTop: 2 }}>
                  {g.count > 1 ? `${g.count} lần · ` : ''}gần nhất {agoLabel(g.lastAt)} · {g.devices.join(', ')}
                </div>
              </button>
              {openKey === g.key && g.sample.detail && (
                <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 11, opacity: 0.75, margin: '8px 0 0' }}>
                  {g.sample.detail}
                  {g.sample.app_version ? `\nPhiên bản app: ${g.sample.app_version}` : ''}
                </pre>
              )}
            </div>
          ))}
          {groups.length > COLLAPSE_LIMIT && (
            <button className="add-window-btn" data-region="pissues" tabIndex={0} onClick={() => setExpanded((e) => !e)}>
              {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />} {expanded ? 'Thu gọn' : `Xem thêm ${groups.length - COLLAPSE_LIMIT}`}
            </button>
          )}
        </>
      )}

      <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
        <button className="add-window-btn" data-region="pissues" tabIndex={0} onClick={load}>
          <RefreshCw size={16} /> Tải lại
        </button>
        {groups.length > 0 && (
          <button className="add-window-btn" data-region="pissues" tabIndex={0} onClick={clearAll}>
            Xoá hết
          </button>
        )}
      </div>
    </div>
  );
}
