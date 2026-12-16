import React from 'react';
import { Home, Plus, Map, User, BarChart3 } from 'lucide-react';
import { motion } from 'motion/react';
import { Screen } from '../App';
import { translations, Language } from './translations';

interface BottomNavigationProps {
  currentScreen: Screen;
  onScreenChange: (screen: Screen) => void;
  language: Language;
}

export function BottomNavigation({ currentScreen, onScreenChange, language }: BottomNavigationProps) {
  const t = translations[language];

  const items = [
    { id: 'home' as Screen, icon: Home, label: t.home },
    { id: 'analytics' as Screen, icon: BarChart3, label: t.insights },
    { id: 'report' as Screen, icon: Plus, label: t.report, isCenter: true },
    { id: 'map' as Screen, icon: Map, label: t.map },
    { id: 'profile' as Screen, icon: User, label: t.profile },
  ];

  return (
    <div className="fixed bottom-3 md:bottom-9 left-0 right-0 mx-auto w-[calc(100%-1.5rem)] max-w-[366px] z-[9999] pointer-events-none">
      <nav className="glass pointer-events-auto flex items-end justify-between rounded-[28px] border border-white/70 px-2 pt-2 pb-2 shadow-[0_12px_40px_-8px_rgba(59,31,168,0.35)]">
        {items.map((item) => {
          const Icon = item.icon;
          const active = currentScreen === item.id;
          if (item.isCenter) {
            return (
              <motion.button
                key={item.id}
                aria-label={item.label}
                whileTap={{ scale: 0.92 }}
                onClick={() => onScreenChange(item.id)}
                className="-mt-7 mx-1 grid h-14 w-14 place-items-center rounded-full bg-gradient-to-br from-[#ff8a4c] to-[#ff5a36] text-white shadow-[0_10px_24px_-4px_rgba(255,90,54,0.6)] ring-4 ring-white"
              >
                <Icon className="h-7 w-7" strokeWidth={2.5} />
              </motion.button>
            );
          }
          return (
            <button
              key={item.id}
              onClick={() => onScreenChange(item.id)}
              className={`relative flex w-14 flex-col items-center gap-0.5 rounded-2xl py-1.5 text-[11px] font-semibold transition-colors ${
                active ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {active && (
                <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-2xl bg-primary/10" transition={{ type: 'spring', stiffness: 420, damping: 32 }} />
              )}
              <Icon className="relative h-5 w-5" strokeWidth={active ? 2.5 : 2} />
              <span className="relative max-w-full truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
