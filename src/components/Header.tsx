import React, { useState } from 'react';
import { Sparkles, History, ScanLine, ShieldCheck, Keyboard, LayoutTemplate, Menu, X, BookOpen, ChevronDown, Workflow, QrCode } from 'lucide-react';
import { useLanguage } from '../i18n';

interface HeaderProps {
  activeView: 'generator' | 'scanner' | 'history' | 'workflows' | 'checkin' | 'bulk-print' | 'assets' | 'inventory' | 'rooms' | 'payment' | 'equipment-maintenance' | 'workflow-config';
  setActiveView: (view: 'generator' | 'scanner' | 'history' | 'workflows' | 'checkin' | 'bulk-print' | 'assets' | 'inventory' | 'rooms' | 'payment' | 'equipment-maintenance' | 'workflow-config') => void;
  historyCount: number;
  isPro: boolean;
  onOpenPro: () => void;
  onOpenPrivacy: () => void;
  onOpenShortcuts: () => void;
  onOpenTemplates: () => void;
}

const guideLinks = [
  { label: 'Tổng quan QR Tools', href: '/guide.html' },
  { label: 'Tạo QR VietQR', href: '/tao-ma-qr-vietqr-online/' },
  { label: 'Tạo QR WiFi', href: '/tao-ma-qr-wifi/' },
  { label: 'Tạo QR từ Excel', href: '/tao-ma-qr-tu-excel/' },
  { label: 'Tạo QR hàng loạt', href: '/tao-ma-qr-hang-loat/' },
  { label: 'In nhiều mã QR từ Excel', href: '/in-nhieu-ma-qr-tu-excel/' },
];

export const Header: React.FC<HeaderProps> = (props) => {
  const { activeView, setActiveView, historyCount, isPro, onOpenPro, onOpenPrivacy, onOpenShortcuts, onOpenTemplates } = props;
  const { language, toggleLanguage, t } = useLanguage();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isGuideMenuOpen, setIsGuideMenuOpen] = useState(false);
  const workflowActive = !['generator', 'scanner', 'history'].includes(activeView);
  const workflowLabel = language === 'vi' ? 'Quy trình' : 'Workflows';

  const selectView = (view: HeaderProps['activeView']) => {
    setActiveView(view);
    setIsMobileMenuOpen(false);
    setIsGuideMenuOpen(false);
  };

  const openAction = (action: () => void) => {
    action();
    setIsMobileMenuOpen(false);
    setIsGuideMenuOpen(false);
  };

  const navClass = (active: boolean) =>
    `min-h-10 px-2.5 py-2 text-sm font-medium whitespace-nowrap rounded-lg transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-blue-600 ${active
      ? 'bg-blue-50 text-blue-800 font-semibold'
      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'}`;

  return (
    <header className="sticky top-0 z-30 w-full bg-white/95 backdrop-blur-sm border-b border-slate-200">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 h-13 lg:h-16 flex items-center justify-between gap-3">
        <button type="button" onClick={() => selectView('generator')} className="flex min-h-11 items-center gap-2 text-left group cursor-pointer min-w-0" aria-label="QR Tools">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-blue-700 text-white" aria-hidden="true"><QrCode className="h-5 w-5" /></span>
          <span className="font-bold text-base tracking-tight text-slate-900 group-hover:text-blue-700 transition-colors shrink-0">QR Tools</span>
        </button>

        <nav className="hidden lg:flex items-center gap-0.5 whitespace-nowrap">
          <button data-testid="nav-generator" onClick={() => selectView('generator')} className={navClass(activeView === 'generator')}>{t('generator')}</button>
          <button data-testid="nav-workflows" onClick={() => selectView('workflows')} className={`${navClass(workflowActive)} flex items-center gap-1.5`}><Workflow className="w-3.5 h-3.5 text-neutral-400" /><span>{workflowLabel}</span></button>
          <button data-testid="nav-scanner" onClick={() => selectView('scanner')} className={`${navClass(activeView === 'scanner')} flex items-center gap-1.5`}><ScanLine className="w-4 h-4" /><span>{t('scanner')}</span></button>
          <button data-testid="nav-history" onClick={() => selectView('history')} className={`${navClass(activeView === 'history')} flex items-center gap-1.5`}><History className="w-3.5 h-3.5 text-neutral-400" /><span>{t('history')}</span>{historyCount > 0 && <span className="text-xs text-neutral-500 font-mono">· {historyCount}</span>}</button>
          <div className="relative">
            <button type="button" onClick={() => setIsGuideMenuOpen(v => !v)} className="px-2.5 py-1.5 text-sm font-medium rounded-lg transition-colors text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50 flex items-center gap-1.5 cursor-pointer" aria-expanded={isGuideMenuOpen} aria-haspopup="menu">
              <BookOpen className="w-3.5 h-3.5 text-neutral-400" /><span>{language === 'vi' ? 'Hướng dẫn' : 'Guides'}</span><ChevronDown className={`w-3.5 h-3.5 transition-transform ${isGuideMenuOpen ? 'rotate-180' : ''}`} />
            </button>
            {isGuideMenuOpen && <div className="absolute left-0 top-full mt-1 w-64 rounded-lg border border-neutral-200 bg-white p-1.5 shadow-lg z-50" role="menu">
              {guideLinks.map((link) => <a key={link.href} href={link.href} onClick={() => setIsGuideMenuOpen(false)} className="block rounded-md px-3 py-2 text-sm text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900" role="menuitem">{link.label}</a>)}
            </div>}
          </div>
        </nav>

        <div className="hidden lg:flex items-center gap-1 shrink-0">
          <button data-testid="nav-templates" type="button" onClick={onOpenTemplates} className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-700 hover:text-neutral-900 bg-neutral-100 hover:bg-neutral-200/80 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer"><LayoutTemplate className="w-3.5 h-3.5 text-neutral-500" /><span>{t('templates')}</span></button>
          <button type="button" onClick={onOpenPrivacy} className="hidden xl:inline-flex items-center gap-1 text-[11px] text-neutral-500 hover:text-emerald-700 px-1.5 py-1 rounded transition-colors cursor-pointer"><ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /><span>{t('private')}</span></button>
          <button type="button" onClick={onOpenShortcuts} className="p-1.5 text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 rounded transition-colors cursor-pointer" title={t('shortcuts')}><Keyboard className="w-4 h-4" /></button>
          <button type="button" onClick={toggleLanguage} className="inline-flex items-center h-7 px-2 text-[10px] font-semibold rounded-md border border-neutral-200 bg-white hover:bg-neutral-50 text-neutral-600 transition-colors cursor-pointer">{language === 'vi' ? 'EN' : 'VI'}</button>
          <button onClick={onOpenPro} className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 border cursor-pointer ${isPro ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-neutral-50 hover:bg-neutral-100 border-neutral-200 text-neutral-700'}`}><Sparkles className={`w-3.5 h-3.5 ${isPro ? 'text-emerald-600' : 'text-blue-600'}`} /><span>{isPro ? t('proActive') : t('pro')}</span></button>
        </div>

        <div className="flex lg:hidden items-center gap-1.5 shrink-0">
          <button type="button" onClick={onOpenPro} className={`inline-flex items-center gap-1.5 min-h-10 px-3 py-2 text-sm font-medium rounded-lg border cursor-pointer ${isPro ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-neutral-50 border-neutral-200 text-neutral-700'}`}><Sparkles className={`w-3.5 h-3.5 ${isPro ? 'text-emerald-600' : 'text-blue-600'}`} /><span>{isPro ? t('proActive') : t('pro')}</span></button>
          <button type="button" onClick={() => setIsMobileMenuOpen(v => !v)} className="grid h-11 w-11 place-items-center text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-blue-600" data-testid="mobile-menu" aria-label={language === 'vi' ? (isMobileMenuOpen ? 'Đóng menu' : 'Mở menu') : (isMobileMenuOpen ? 'Close menu' : 'Open menu')} aria-expanded={isMobileMenuOpen}>{isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}</button>
        </div>
      </div>

      <nav className="lg:hidden grid grid-cols-4 gap-1 max-w-6xl mx-auto px-3 pb-2" aria-label={language === 'vi' ? 'Điều hướng chính' : 'Main navigation'}>
        {([
          { view: 'generator', label: t('generator'), icon: QrCode, active: activeView === 'generator' },
          { view: 'scanner', label: t('scanner'), icon: ScanLine, active: activeView === 'scanner' },
          { view: 'workflows', label: workflowLabel, icon: Workflow, active: workflowActive },
          { view: 'history', label: t('history'), icon: History, active: activeView === 'history' },
        ] as const).map(({ view, label, icon: Icon, active }) => (
          <button key={view} type="button" data-testid={`mobile-nav-${view}`} aria-current={active ? 'page' : undefined} onClick={() => selectView(view)}
            className={`min-w-0 min-h-12 rounded-xl flex flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-semibold leading-tight focus-visible:ring-2 focus-visible:ring-blue-600 cursor-pointer transition-colors ${active ? 'bg-blue-50 text-blue-800' : 'text-slate-600 hover:bg-slate-50'}`}>
            <Icon className="h-[18px] w-[18px]" aria-hidden="true" /><span className="truncate max-w-full">{label}</span>
          </button>
        ))}
      </nav>
      {isMobileMenuOpen && <div className="lg:hidden border-t border-slate-100 bg-white shadow-lg">
        <nav className="max-w-6xl mx-auto px-3 py-3 grid grid-cols-2 gap-1.5" aria-label={language === 'vi' ? 'Công cụ khác' : 'Other tools'}>
          <div className="col-span-2">
            <button type="button" onClick={() => setIsGuideMenuOpen(v => !v)} className="w-full min-h-11 px-3 py-2 text-sm font-medium text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50 rounded-lg text-left flex items-center justify-between gap-2 cursor-pointer" aria-expanded={isGuideMenuOpen}>
              <span className="flex items-center gap-2"><BookOpen className="w-4 h-4 text-neutral-400" />{language === 'vi' ? 'Hướng dẫn' : 'Guides'}</span><ChevronDown className={`w-4 h-4 transition-transform ${isGuideMenuOpen ? 'rotate-180' : ''}`} />
            </button>
            {isGuideMenuOpen && <div className="mt-1 rounded-lg border border-neutral-200 bg-neutral-50 p-1.5">
              {guideLinks.map((link) => <a key={link.href} href={link.href} onClick={() => { setIsGuideMenuOpen(false); setIsMobileMenuOpen(false); }} className="block rounded-md px-3 py-2 text-sm text-neutral-600 hover:bg-white hover:text-neutral-900">{link.label}</a>)}
            </div>}
          </div>
          <button onClick={() => openAction(onOpenTemplates)} className="min-h-11 px-3 py-2 text-sm font-medium text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50 rounded-lg text-left flex items-center gap-2 cursor-pointer"><LayoutTemplate className="w-4 h-4 text-neutral-400" />{t('templates')}</button>
          <button onClick={() => openAction(onOpenPrivacy)} className="min-h-11 px-3 py-2 text-sm font-medium text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50 rounded-lg text-left flex items-center gap-2 cursor-pointer"><ShieldCheck className="w-4 h-4 text-emerald-600" />{t('private')}</button>
          <button onClick={() => openAction(onOpenShortcuts)} className="min-h-11 px-3 py-2 text-sm font-medium text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50 rounded-lg text-left flex items-center gap-2 cursor-pointer"><Keyboard className="w-4 h-4 text-neutral-400" />{t('shortcuts')}</button>
          <button onClick={() => { toggleLanguage(); setIsMobileMenuOpen(false); }} className="min-h-11 px-3 py-2 text-sm font-medium text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50 rounded-lg text-left cursor-pointer">{language === 'vi' ? 'English (EN)' : 'Tiếng Việt (VI)'}</button>
        </nav>
      </div>}
    </header>
  );
};
