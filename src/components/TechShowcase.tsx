import React from 'react';
import { Brain, MapPin, Building2, BarChart3, CopyCheck } from 'lucide-react';
import { motion } from 'motion/react';
import { Card } from './ui/card';
import { Badge } from './ui/badge';
import { Language, translations } from './translations';

interface TechShowcaseProps {
  language: Language;
}

export function TechShowcase({ language }: TechShowcaseProps) {
  const t = translations[language];
  const features = [
    {
      icon: CopyCheck,
      title: t.techDupTitle,
      description: t.techDupDesc,
      color: 'bg-blue-50 text-blue-700',
      iconColor: 'text-blue-600'
    },
    {
      icon: Brain,
      title: t.techTriageTitle,
      description: t.techTriageDesc,
      color: 'bg-purple-50 text-purple-700',
      iconColor: 'text-purple-600'
    },
    {
      icon: Building2,
      title: t.techAgencyTitle,
      description: t.techAgencyDesc,
      color: 'bg-orange-50 text-orange-700',
      iconColor: 'text-orange-600'
    },
    {
      icon: MapPin,
      title: t.techLocTitle,
      description: t.techLocDesc,
      color: 'bg-green-50 text-green-700',
      iconColor: 'text-green-600'
    },
    {
      icon: BarChart3,
      title: t.techInsightsTitle,
      description: t.techInsightsDesc,
      color: 'bg-cyan-50 text-cyan-700',
      iconColor: 'text-cyan-600'
    }
  ];

  return (
    <div className="p-4 space-y-4">
      <div className="text-center mb-6">
        <h2 className="text-xl font-bold text-primary mb-2">{t.techTitle}</h2>
        <p className="text-sm text-muted-foreground">
          {t.techSubtitle}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4">
        {features.map((feature, index) => (
          <motion.div
            key={feature.title}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.1 }}
          >
            <Card className={`p-4 ${feature.color}`}>
              <div className="flex items-start gap-3">
                <feature.icon className={`w-6 h-6 ${feature.iconColor} flex-shrink-0 mt-1`} />
                <div className="flex-1 min-w-0">
                  <h3 className="font-medium text-sm mb-1">{feature.title}</h3>
                  <p className="text-xs opacity-80 leading-relaxed">
                    {feature.description}
                  </p>
                </div>
              </div>
            </Card>
          </motion.div>
        ))}
      </div>

      <div className="text-center pt-4">
        <Badge variant="outline" className="bg-gradient-to-r from-blue-50 to-purple-50">
          {t.poweredByTeam}
        </Badge>
      </div>
    </div>
  );
}