import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Check,
  ChevronDown,
  Download,
  GitBranch,
  Languages,
  Map as MapIcon,
  MessageSquarePlus,
  Moon,
  ShieldAlert,
  Sun,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWA.ts';
import { APP_LANGUAGES, useLanguage } from '../i18n.tsx';

export type WorkspaceTab = 'citizen' | 'chatbot' | 'officer' | 'gis' | 'policy';

interface NavbarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenTraceDrawer: () => void;
  traceCount: number;
  breachCount: number;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  onOpenTraceDrawer,
  traceCount,
  breachCount,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement | null>(null);

  const { language, setLanguage, t } = useLanguage();

  useEffect(() => {
    if (!langMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLangMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [langMenuOpen]);

  const navItems: { id: WorkspaceTab; label: string; shortLabel: string; icon: React.ReactNode }[] = [
    {
      id: 'citizen',
      label: t.nav.citizenPortal,
      shortLabel: t.nav.citizenShort,
      icon: <MessageSquarePlus className="w-4 h-4" strokeWidth={1.75} />,
    },
    {
      id: 'chatbot',
      label: t.nav.chatbotTab,
      shortLabel: t.nav.chatbotShort,
      icon: <Bot className="w-4 h-4" strokeWidth={1.75} />,
    },
    {
      id: 'officer',
      label: t.nav.officerCommand,
      shortLabel: t.nav.commandShort,
      icon: <ShieldAlert className="w-4 h-4" strokeWidth={1.75} />,
    },
    {
      id: 'gis',
      label: t.nav.gisAudit,
      shortLabel: t.nav.gisShort,
      icon: <MapIcon className="w-4 h-4" strokeWidth={1.75} />,
    },
    {
      id: 'policy',
      label: t.nav.policyLab,
      shortLabel: t.nav.policyShort,
      icon: <GitBranch className="w-4 h-4" strokeWidth={1.75} />,
    },
  ];

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-[#1E2229]/12 dark:border-white/[0.10] bg-[#FCF6DF]/92 dark:bg-[#000000]/92 backdrop-blur-xl">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 lg:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3 lg:gap-4">
          {/* Brand Zone */}
          <button
            type="button"
            onClick={() => onSelectTab('citizen')}
            className="flex items-center gap-2 sm:gap-2.5 whitespace-nowrap shrink-0 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E2229] dark:focus-visible:outline-[#FF9933] rounded-lg"
          >
            <img
              src="/logo-transparent.png"
              alt={t.nav.brandName}
              className="h-9 w-9 sm:h-10 sm:w-10 object-contain shrink-0 [filter:drop-shadow(1px_0_0_#000)_drop-shadow(-1px_0_0_#000)_drop-shadow(0_1px_0_#000)_drop-shadow(0_-1px_0_#000)] dark:[filter:none]"
            />
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-[#121417] dark:text-[#FAFAFA]">
              {t.nav.brandName}
            </span>
          </button>

          {/* Primary Navigation Links */}
          <nav
            aria-label="Primary workspaces"
            className="hidden md:flex flex-1 items-center justify-start lg:justify-center gap-2.5 lg:gap-4 xl:gap-5 h-full min-w-0 px-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`relative h-full inline-flex items-center gap-1.5 text-[11px] lg:text-xs xl:text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E2229] dark:focus-visible:outline-[#FF9933] ${
                    active
                      ? 'text-[#121417] dark:text-[#FF9933] font-semibold'
                      : 'text-[#1E2229]/68 dark:text-[#A1A1AA] hover:text-[#121417] dark:hover:text-[#FAFAFA]'
                  }`}
                >
                  {item.icon}
                  <span className="hidden min-[1380px]:inline">{item.label}</span>
                  <span className="min-[1380px]:hidden">{item.shortLabel}</span>
                  {item.id === 'officer' && breachCount > 0 && (
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-[#A63A24] dark:text-[#EF4444]">
                      ({breachCount})
                    </span>
                  )}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 left-0 right-0 h-[2.5px] rounded-full bg-[#121417] dark:bg-[#FF9933]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Actions Zone */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0 relative z-10">
            {/* Global Language Switcher */}
            <div ref={langMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setLangMenuOpen((prev) => !prev)}
                aria-haspopup="listbox"
                aria-expanded={langMenuOpen}
                aria-label={t.nav.languageLabel}
                className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.15] bg-[#FFFDF5] dark:bg-[#09090B] text-xs font-medium text-[#121417] dark:text-[#FAFAFA] hover:bg-white dark:hover:bg-[#111111] transition-colors whitespace-nowrap shrink-0"
              >
                <Languages
                  className="hidden min-[380px]:block w-3.5 h-3.5 text-[#1E5631] dark:text-[#FF9933] shrink-0"
                  strokeWidth={1.75}
                />
                <span>{language}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 opacity-60 transition-transform duration-150 ${
                    langMenuOpen ? 'rotate-180' : ''
                  }`}
                  strokeWidth={1.75}
                />
              </button>

              {langMenuOpen && (
                <div
                  role="listbox"
                  aria-label={t.nav.languageLabel}
                  className="animate-fade-lift absolute right-0 mt-2 w-44 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-[#FFFDF5] dark:bg-[#09090B] shadow-xl py-1.5 z-50"
                >
                  {APP_LANGUAGES.map((item) => {
                    const selected = language === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          setLanguage(item.id);
                          setLangMenuOpen(false);
                        }}
                        className={`w-full px-3.5 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                          selected
                            ? 'bg-[#FAF4E0] dark:bg-[#18181B] text-[#121417] dark:text-[#FF9933] font-semibold'
                            : 'text-[#1E2229] dark:text-[#D4D4D8] hover:bg-[#1E2229]/5 dark:hover:bg-white/[0.05]'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span>{item.nativeLabel}</span>
                          {item.label !== item.nativeLabel && (
                            <span className="text-[11px] opacity-60">({item.label})</span>
                          )}
                        </span>
                        {selected && <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                aria-label={t.nav.installApp}
                title={t.nav.installApp}
                className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium bg-[#FFFDF5] text-[#1E5631] hover:bg-white dark:bg-[#09090B] dark:text-[#FF9933] dark:hover:bg-[#111111] border border-[#1E5631]/25 dark:border-white/[0.15] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span className="hidden min-[1440px]:inline">{t.nav.installApp}</span>
              </button>
            )}

            {!isInstalled && !isInstallable && isIOS && (
              <button
                type="button"
                onClick={() => setShowIOSGuide(true)}
                aria-label={t.nav.installIos}
                title={t.nav.installIos}
                className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium border border-[#1E2229]/15 dark:border-white/[0.15] bg-[#FFFDF5] dark:bg-[#09090B] text-[#1E2229] dark:text-[#FAFAFA] hover:bg-white dark:hover:bg-[#111111] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                <span className="hidden min-[1440px]:inline">{t.nav.installIos}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? t.nav.switchToLight : t.nav.switchToDark}
              className="dark-btn-glow inline-flex items-center justify-center min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] rounded-lg border border-[#1E2229]/15 dark:border-white/[0.15] bg-[#FFFDF5] dark:bg-[#09090B] text-[#1E2229] dark:text-[#FAFAFA] hover:bg-white dark:hover:bg-[#111111] transition-colors shrink-0"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-[#FF9933]" strokeWidth={1.85} />
              ) : (
                <Moon className="w-4 h-4" strokeWidth={1.75} />
              )}
            </button>

            <button
              type="button"
              onClick={onOpenTraceDrawer}
              aria-label={t.nav.traceButton}
              className="dark-btn-glow inline-flex items-center gap-1.5 sm:gap-2 min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#121417] text-[#FCF6DF] hover:bg-[#1E2229] dark:bg-[#111111] dark:text-[#FAFAFA] dark:border dark:border-white/[0.16] dark:hover:bg-[#18181B] transition-colors whitespace-nowrap shrink-0"
            >
              <Activity className="w-4 h-4 shrink-0 text-[#34D399] dark:text-[#FF9933]" strokeWidth={1.75} />
              <span className="hidden 2xl:inline">{t.nav.traceButton}</span>
              <span className="hidden lg:inline 2xl:hidden">{t.nav.traceShort}</span>
              <span className="font-mono tabular-nums opacity-90">· {traceCount}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Tab Bar (under 15% mobile viewport height) */}
      <nav
        aria-label="Mobile workspace tabs"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FCF6DF]/95 dark:bg-[#000000]/95 backdrop-blur-xl"
      >
        <div className="grid grid-cols-5 h-14">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                  active
                    ? 'text-[#121417] dark:text-[#FF9933] font-semibold'
                    : 'text-[#1E2229]/60 dark:text-[#A1A1AA]'
                }`}
              >
                {item.icon}
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* iOS Safari Install Guide Modal */}
      {showIOSGuide && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#121417]/55 dark:bg-black/80 backdrop-blur-sm"
        >
          <div className="animate-fade-lift w-full max-w-sm rounded-2xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-[#FFFDF5] dark:bg-[#09090B] p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <img
                  src="/apple-touch-icon.png"
                  alt={t.nav.brandName}
                  className="w-10 h-10 rounded-lg object-cover bg-[#000000]"
                />
                <h3 className="font-display text-lg font-semibold text-[#121417] dark:text-[#FAFAFA]">
                  {t.nav.iosInstallTitle}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label="Close modal"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[#1E2229]/5 dark:hover:bg-white/[0.06]"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>
            <p className="mt-4 text-sm leading-relaxed text-[#1E2229]/80 dark:text-[#D4D4D8]">
              {t.nav.iosStep1Prefix}
              <strong>{t.nav.iosStep1Bold}</strong>
              {t.nav.iosStep1Suffix}
              <br />
              {t.nav.iosStep2Prefix}
              <strong>{t.nav.iosStep2Bold}</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="dark-btn-glow mt-5 w-full min-h-[44px] rounded-xl bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-sm font-semibold"
            >
              {t.nav.iosGotIt}
            </button>
          </div>
        </div>
      )}
    </>
  );
};
