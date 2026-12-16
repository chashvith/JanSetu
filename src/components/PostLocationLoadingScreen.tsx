import React from 'react';
import { motion } from 'motion/react';
import { MapPin, CheckCircle2 } from 'lucide-react';
import { Language, translations } from './translations';

interface Props {
  detectedLocation: string;
  language?: Language;
}

export function PostLocationLoadingScreen({ detectedLocation, language = 'english' }: Props) {
  const t = translations[language];
  const locationLabel = detectedLocation === 'Bengaluru' ? t.cityName : detectedLocation;
  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0ecff] to-white flex flex-col items-center justify-center p-8 text-center">
      <motion.div
        className="grid h-20 w-20 place-items-center rounded-full bg-primary text-white shadow-xl"
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', delay: 0.1 }}
      >
        <CheckCircle2 className="h-10 w-10" />
      </motion.div>
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
        <h2 className="mt-6 text-2xl font-extrabold text-foreground">{t.yourAllSet}</h2>
        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1.5 text-sm font-semibold text-primary">
          <MapPin className="h-4 w-4" /> {locationLabel}, {t.cityName}
        </div>
        <p className="mt-6 text-muted-foreground">{t.loadingIssues}</p>
        <p className="mt-1 text-xs text-muted-foreground/70">{t.connectingAuthority} {t.authorityName}</p>
      </motion.div>
      <div className="mt-8 h-1.5 w-40 overflow-hidden rounded-full bg-primary/15">
        <motion.div className="h-full rounded-full bg-primary" initial={{ width: '0%' }} animate={{ width: '100%' }} transition={{ delay: 0.5, duration: 2.3, ease: 'easeInOut' }} />
      </div>
    </div>
  );
}
