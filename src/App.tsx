import { useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, LayoutGrid, MessagesSquare, PiggyBank, Plus, UserRound } from 'lucide-react';
import { pendingCount, softDeleteMany } from './app/mutations';
import { runner, store, UiProvider, useApp, useTheme, useUi } from './ui/ctx';
import { Empty, ToastHost } from './ui/kit';
import { PinGate } from './ui/PinGate';
import type { Transaction } from './types/finance';
import { Overview } from './ui/Overview';
import { Account } from './ui/Account';
import type { AccountSub } from './ui/Account';
import { Ledger } from './ui/Ledger';
import { EntrySheet } from './ui/EntrySheet';
import { Compare } from './ui/Compare';
import { Report } from './ui/Report';
import { Setup } from './ui/Setup';
import { Settings } from './ui/Settings';
import { ImportScreen } from './ui/ImportScreen';
import { Categories } from './ui/Categories';
import { Recurring, runRecurring } from './ui/Recurring';
import { PairPrompt } from './ui/Pairing';

type Tab = 'overview' | 'ledger' | 'budget' | 'cfo' | 'account';
type Sub = AccountSub;
const NAV: Array<[Tab, string, typeof BookOpen]> = [['overview', 'Tổng quan', LayoutGrid], ['ledger', 'Sổ', BookOpen], ['budget', 'Ngân sách', PiggyBank], ['cfo', 'CFO', MessagesSquare], ['account', 'Tài khoản', UserRound]];

const SYNC_POLL_MS = 60_000;

function useSyncTriggers(): void {
  useEffect(() => {
    runner.requestSoon(300);
    const unsub = store.subscribe(() => {
      const s = store.getState();
      if (s.syncStatus === 'IDLE' && pendingCount(s.core.meta) > 0) runner.requestSoon(2000);
    });
    const vis = () => { if (document.visibilityState === 'visible') runner.requestSoon(300); };
    const on = () => { store.setSync('IDLE'); runner.requestSoon(300); };
    const off = () => store.setSync('OFFLINE', 'Đang offline. Dữ liệu vẫn lưu trên máy.');
    document.addEventListener('visibilitychange', vis); window.addEventListener('online', on); window.addEventListener('offline', off);
    // Đang mở app thì cứ mỗi phút hỏi Google một lần: sổ ghi ở máy khác tự hiện ra, không cần bấm Đồng bộ.
    const poll = setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine !== false) runner.requestSoon(300); }, SYNC_POLL_MS);
    return () => { clearInterval(poll); unsub(); document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
}

/** Mở app và quay lại tab: tự sinh giao dịch định kỳ đến hạn (chống trùng bằng id tất định), báo kèm Hoàn tác. */
function useRecurringRun(): void {
  const { toast } = useUi();
  useEffect(() => {
    const run = () => {
      const g = runRecurring();
      if (g.created.length) toast(`Đã tự ghi ${g.created.length} giao dịch định kỳ${g.capped ? ' (còn nữa, mở lại để tiếp tục)' : ''}`, () => { store.update((c) => softDeleteMany(c, g.created, store.nowIso()).core); runner.requestSoon(); });
    };
    run();
    const vis = () => { if (document.visibilityState === 'visible') run(); };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, [toast]);
}

/** Nút + mở rộng ("Thêm giao dịch") khi ở đầu trang, thu thành tròn khi cuộn xuống như Money Lover. */
function useFabExtended(): boolean {
  const [ext, setExt] = useState(true);
  useEffect(() => {
    const on = () => setExt(window.scrollY < 48);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return ext;
}

function Shell() {
  useTheme(); useSyncTriggers(); useRecurringRun();
  const { syncStatus } = useApp();
  const [tab, setTab] = useState<Tab>('overview');
  const [sub, setSub] = useState<Sub>('main');
  const [sheet, setSheet] = useState<{ editing?: Transaction } | null>(null);
  const [over, setOver] = useState<null | 'report' | 'compare'>(null);
  const [ledgerWallet, setLedgerWallet] = useState('');
  const [ledgerKey, setLedgerKey] = useState(0);
  const [ledgerSearch, setLedgerSearch] = useState(false);
  const fabExt = useFabExtended();
  const go = (t: Tab, s: Sub = 'main') => { setTab(t); setSub(s); setOver(null); window.scrollTo({ top: 0 }); };
  const openLedger = (walletId = '', search = false) => { setLedgerWallet(walletId); setLedgerSearch(search); setLedgerKey((k) => k + 1); go('ledger'); };
  const showFab = (tab === 'overview' || tab === 'ledger') && !over;
  return (
    <>
      <main className="shell">
        {syncStatus === 'OFFLINE' && <div className="t-cap c-sec text-center mb-2" role="status">Offline · dữ liệu lưu trên máy, sẽ đồng bộ khi có mạng</div>}
        {over === 'report' && <Report onBack={() => setOver(null)} onCompare={() => setOver('compare')} />}
        {over === 'compare' && <Compare onBack={() => setOver('report')} />}
        {!over && tab === 'overview' && <Overview goto={(t) => go('account', t)} onEdit={(t) => setSheet({ editing: t })} goLedger={openLedger} onReport={() => setOver('report')} />}
        {!over && tab === 'ledger' && <Ledger key={ledgerKey} initialWalletId={ledgerWallet} initialSearch={ledgerSearch} onEdit={(t) => setSheet({ editing: t })} onReport={() => setOver('report')} />}
        {tab === 'budget' && <Empty icon={<PiggyBank size={24} strokeWidth={1.75} />} title="Ngân sách, Hũ & Quỹ" hint="Hũ, Quỹ và Du lịch của CFO, cùng Ngân sách kiểu Money Lover, ra mắt ở các gói kế tiếp." />}
        {tab === 'cfo' && <Empty icon={<MessagesSquare size={24} strokeWidth={1.75} />} title="Phòng họp CFO AI" hint="Ra mắt ở Bước 6, cùng đồng bộ hai chiều đầy đủ." />}
        {tab === 'account' && (
          <div className="flex flex-col gap-3">
            {sub !== 'main' && sub !== 'import' && <button className="btn btn-glass btn-sm self-start" onClick={() => setSub('main')}><ArrowLeft size={16} />Tài khoản</button>}
            {sub === 'main' && <Account go={setSub} />}
            {sub === 'wallets' && <Setup part="wallets" />}
            {sub === 'cfo' && <Setup part="cfo" />}
            {sub === 'setup' && <Setup />}
            {sub === 'categories' && <Categories />}
            {sub === 'recurring' && <Recurring />}
            {sub === 'settings' && <><h1 className="t-h2 m-0">Cài đặt</h1><Settings goImport={() => setSub('import')} /></>}
            {sub === 'import' && <ImportScreen onBack={() => setSub('main')} />}
          </div>
        )}
      </main>
      {showFab && <button className={`fab${fabExt ? ' ext' : ''}`} aria-label="Ghi giao dịch mới" onClick={() => setSheet({})}><Plus size={28} strokeWidth={2} />{fabExt && <span>Thêm giao dịch</span>}</button>}
      {sheet && <EntrySheet editing={sheet.editing} onClose={() => setSheet(null)} />}
      <nav className="nav glass-3" aria-label="Điều hướng chính">
        {NAV.map(([t, label, Icon]) => <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => (t === 'ledger' ? openLedger() : go(t))}><Icon size={22} strokeWidth={1.75} />{label}</button>)}
      </nav>
      <PairPrompt />
      <ToastHost />
    </>
  );
}

export default function App() {
  return (
    <UiProvider>
      <PinGate><Shell /></PinGate>
    </UiProvider>
  );
}
