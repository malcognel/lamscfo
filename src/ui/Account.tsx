// Tab Tài khoản, bố cục danh sách nhóm như màn "Mở rộng" của Money Lover: mỗi mục một dòng có biểu tượng và mũi tên.
import type { ReactNode } from 'react';
import { Briefcase, CalendarClock, ChevronRight, FileUp, Settings as Cog, ShieldCheck, SlidersHorizontal, Tags, Wallet } from 'lucide-react';
import { isConfigured } from '../app/api';
import { computeSaveState, saveLabel, saveTone } from '../app/saveStatus';
import { pendingCount } from '../app/mutations';
import { useApp } from './ctx';
import { useBillAlerts } from './Recurring';

export type AccountSub = 'main' | 'wallets' | 'cfo' | 'setup' | 'categories' | 'recurring' | 'settings' | 'import';

function Item({ icon, label, sub, badge, onClick, muted }: { icon: ReactNode; label: string; sub?: string; badge?: string; onClick?: () => void; muted?: boolean }) {
  return (
    <button className="row" style={{ minHeight: 60, opacity: muted ? 0.6 : 1 }} onClick={onClick} disabled={!onClick}>
      <div className="ico">{icon}</div>
      <div className="flex-1 min-w-0 text-left"><div style={{ fontWeight: 600 }}>{label}</div>{sub && <div className="t-cap c-muted truncate">{sub}</div>}</div>
      {badge && <span className="chip-status chip-warn" style={{ borderRadius: 999 }}>{badge}</span>}
      {onClick && <ChevronRight size={20} strokeWidth={1.75} className="c-muted" aria-hidden="true" />}
    </button>
  );
}

export function Account({ go }: { go: (s: AccountSub) => void }) {
  const { core, settings, syncStatus } = useApp();
  const bills = useBillAlerts();
  const st = computeSaveState({ configured: isConfigured(settings), syncStatus, pending: pendingCount(core.meta), lastSyncAt: core.meta.lastSyncAt });
  const tone = saveTone(st);
  const nBills = bills.overdue + bills.due + bills.soon;
  const ico = (I: typeof Wallet) => <I size={20} strokeWidth={1.75} aria-hidden="true" />;
  const nWallets = core.data.wallets.filter((w) => !w.isDeleted).length;
  return (
    <div className="flex flex-col gap-3 fade-in">
      <h1 className="t-h2 m-0 text-center" style={{ padding: '6px 0' }}>Tài khoản</h1>
      <section className="mlc pd flex items-center gap-3" aria-label="Trạng thái lưu trữ">
        <span className={`chip-status ${tone === 'ok' ? 'chip-ok' : tone === 'warn' ? 'chip-warn' : 'chip-red'}`} style={{ borderRadius: 999, width: 12, height: 12, padding: 0, flex: 'none' }} aria-hidden="true" />
        <div className="flex-1 min-w-0"><div className="t-small" style={{ fontWeight: 600 }}>{saveLabel(st)}</div><div className="t-cap c-muted flex items-center gap-1"><ShieldCheck size={14} strokeWidth={1.75} />Khóa PIN mỗi lần mở</div></div>
      </section>
      <section className="mlc hairline" aria-label="Dữ liệu chính">
        <Item icon={ico(Wallet)} label="Ví của tôi" sub={`${nWallets} ví`} onClick={() => go('wallets')} />
        <Item icon={ico(Tags)} label="Nhóm" sub="Thêm, sửa, ẩn nhóm thu chi" onClick={() => go('categories')} />
      </section>
      <section className="mlc hairline" aria-label="Kế hoạch">
        <Item icon={ico(CalendarClock)} label="Giao dịch định kỳ & Hóa đơn" badge={nBills > 0 ? `${nBills} cần chú ý` : undefined} onClick={() => go('recurring')} />
        <Item icon={ico(SlidersHorizontal)} label="Hũ, quỹ & mục tiêu" sub="Hạn mức hũ, quỹ vốn, quỹ du lịch, cấu hình" onClick={() => go('cfo')} />
        <Item icon={ico(Briefcase)} label="Kinh doanh gọn" sub="COGS, điểm hòa vốn, Business Plan: sắp có" muted />
      </section>
      <section className="mlc hairline" aria-label="Hệ thống">
        <Item icon={ico(FileUp)} label="Nhập CSV Money Lover" onClick={() => go('import')} />
        <Item icon={ico(Cog)} label="Cài đặt" sub="Giao diện, kết nối Google, backup, đổi PIN" onClick={() => go('settings')} />
      </section>
    </div>
  );
}
