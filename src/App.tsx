import { useEffect, useState } from 'react';
import { ArrowLeft, BookOpen, Briefcase, MessagesSquare, PiggyBank, Settings as Cog } from 'lucide-react';
import { pendingCount } from './app/mutations';
import { runner, store, UiProvider, useApp, useTheme } from './ui/ctx';
import { Empty, ToastHost } from './ui/kit';
import { PinGate } from './ui/PinGate';
import { Tab1 } from './ui/Tab1';
import { Setup } from './ui/Setup';
import { Settings } from './ui/Settings';
import { ImportScreen } from './ui/ImportScreen';

type Tab = 'tab1' | 'tab2' | 'tab3' | 'tab4';
type Sub = 'main' | 'setup' | 'import';
const NAV: Array<[Tab, string, typeof BookOpen]> = [['tab1', 'Sổ', BookOpen], ['tab2', 'Hũ & Quỹ', PiggyBank], ['tab3', 'Kinh doanh', Briefcase], ['tab4', 'CFO', MessagesSquare]];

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
    return () => { unsub(); document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
}

function Shell() {
  useTheme(); useSyncTriggers();
  const { syncStatus } = useApp();
  const [tab, setTab] = useState<Tab>('tab1');
  const [sub, setSub] = useState<Sub>('main');
  const go = (t: Tab, s: Sub = 'main') => { setTab(t); setSub(s); window.scrollTo({ top: 0 }); };
  return (
    <>
      <main className="shell">
        {syncStatus === 'OFFLINE' && <div className="t-cap c-sec text-center mb-2" role="status">Offline · dữ liệu lưu trên máy, sẽ đồng bộ khi có mạng</div>}
        {tab === 'tab1' && <Tab1 goto={(t) => go('tab4', t === 'setup' ? 'setup' : 'main')} />}
        {tab === 'tab2' && <Empty icon={<PiggyBank size={24} strokeWidth={1.75} />} title="Hũ, Quỹ & Du lịch" hint="Ra mắt ở Bước 5, sau khi bạn dùng Tab 1 thật ít nhất 7 ngày." />}
        {tab === 'tab3' && <Empty icon={<Briefcase size={24} strokeWidth={1.75} />} title="Kinh doanh gọn" hint="COGS, điểm hòa vốn và Business Plan ra mắt ở Bước 5." />}
        {tab === 'tab4' && (
          <div className="flex flex-col gap-3">
            {sub !== 'main' && sub !== 'import' && <button className="btn btn-glass btn-sm self-start" onClick={() => setSub('main')}><ArrowLeft size={16} />Cài đặt</button>}
            {sub === 'main' && <>
              <section className="card glass-1 flex items-center gap-3"><div className="ico"><MessagesSquare size={20} strokeWidth={1.75} /></div><div><div className="t-h3">Phòng họp CFO AI</div><div className="t-small c-sec">Ra mắt ở Bước 6, cùng đồng bộ hai chiều đầy đủ.</div></div></section>
              <button className="btn btn-glass" onClick={() => setSub('setup')}><Cog size={18} strokeWidth={1.75} />Thiết lập ví, quỹ, hạn mức</button>
              <Settings goImport={() => setSub('import')} />
            </>}
            {sub === 'setup' && <Setup />}
            {sub === 'import' && <ImportScreen onBack={() => setSub('main')} />}
          </div>
        )}
      </main>
      <nav className="nav glass-3" aria-label="Điều hướng chính">
        {NAV.map(([t, label, Icon]) => <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => go(t)}><Icon size={22} strokeWidth={1.75} />{label}</button>)}
      </nav>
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
