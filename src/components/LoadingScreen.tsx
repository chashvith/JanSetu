import React from 'react';
import { motion } from 'motion/react';
import { BRAND } from '../brand';
import { Language, translations } from './translations';

interface LoadingScreenProps {
  language?: Language;
}

export function LoadingScreen({ language = 'english' }: LoadingScreenProps) {
  const t = translations[language];
  return (
    <div className="relative min-h-screen overflow-hidden brand-gradient flex flex-col items-center justify-center p-8 text-white">
      <div className="pointer-events-none absolute -top-24 -right-16 h-72 w-72 rounded-full bg-[#ff6a3d]/30 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-white/10 blur-3xl" />
      <motion.img
        src={BRAND.logo}
        alt={`${BRAND.name} logo`}
        className="h-28 w-28 rounded-[28px] shadow-2xl"
        initial={{ scale: 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 160, damping: 14 }}
      />
      <motion.h1 className="mt-6 text-4xl font-extrabold tracking-tight" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
        {BRAND.name}
      </motion.h1>
      <motion.p className="mt-2 text-white/80" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.6 }}>
        {t.authTagline}
      </motion.p>
      <motion.div className="mt-10 h-1 w-32 overflow-hidden rounded-full bg-white/20" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.8 }}>
        <motion.div className="h-full rounded-full bg-white" initial={{ width: '0%' }} animate={{ width: '100%' }} transition={{ delay: 0.9, duration: 1.8, ease: 'easeInOut' }} />
      </motion.div>
      <p className="absolute bottom-8 text-xs text-white/60">{t.madeForCity}</p>
    </div>
  );
}
