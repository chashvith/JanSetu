import React from 'react';
import { BarChart3, Clock, CheckCircle, MapPin } from 'lucide-react';
import { Badge } from './ui/badge';
import { Card } from './ui/card';
import { motion } from 'motion/react';
import { Report, User } from '../App';
import { generateInsights } from '../utils/aiClassification';
import {
  translations,
  TranslationStrings,
  translateIssueType,
  translatePriority,
} from './translations';

interface AnalyticsScreenProps {
  reports: Report[];
  user: User;
}

function formatResolutionTime(hours: number | null, t: TranslationStrings): string {
  if (hours === null) return t.notAvailable;
  if (hours < 24) return `${hours.toFixed(1)} ${t.hours}`;
  const days = Math.floor(hours / 24);
  const remainingHours = Math.round(hours % 24);
  return remainingHours ? `${days} ${t.days} ${remainingHours} ${t.hours}` : `${days} ${t.days}`;
}

export function AnalyticsScreen({ reports, user }: AnalyticsScreenProps) {
  const t = translations[user.language];
  const insights = generateInsights(reports);
  const statsCards = [
    {
      title: t.reportsInView,
      value: insights.totalReports,
      icon: BarChart3,
      color: 'bg-blue-50 text-blue-700',
      iconColor: 'text-blue-600',
    },
    {
      title: t.resolvedReports,
      value: insights.resolvedCount,
      icon: CheckCircle,
      color: 'bg-green-50 text-green-700',
      iconColor: 'text-green-600',
    },
    {
      title: t.resolutionRate,
      value: insights.resolvedPercentage === null ? t.notAvailable : `${insights.resolvedPercentage}%`,
      icon: CheckCircle,
      color: 'bg-purple-50 text-purple-700',
      iconColor: 'text-purple-600',
    },
    {
      title: t.averageResolutionTime,
      value: formatResolutionTime(insights.averageResolutionHours, t),
      icon: Clock,
      color: 'bg-orange-50 text-orange-700',
      iconColor: 'text-orange-600',
    },
  ];

  const recentActivity = reports
    .filter(report => report.district === user.district)
    .slice()
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
    .slice(0, 5)
    .map(report => ({
      ...report,
      minutesAgo: Math.max(0, Math.floor((Date.now() - report.timestamp.getTime()) / 60_000)),
    }));

  return (
    <div className="min-h-screen bg-background">
      <div className="sticky top-0 z-40 border-b bg-white">
        <div className="p-4">
          <h1 className="mb-1 text-xl font-extrabold text-primary">{t.analyticsTitle}</h1>
          <p className="text-sm text-muted-foreground">{user.area}, {user.district === 'Bengaluru' ? t.cityName : user.district}</p>
        </div>
      </div>

      <div className="space-y-6 p-4">
        <div className="grid grid-cols-2 gap-4">
          {statsCards.map((stat, index) => (
            <motion.div
              key={stat.title}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.1 }}
            >
              <Card className={`p-4 ${stat.color}`}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium opacity-70">{stat.title}</p>
                    <p className="text-xl font-bold">{stat.value}</p>
                  </div>
                  <stat.icon className={`h-6 w-6 flex-shrink-0 ${stat.iconColor}`} />
                </div>
              </Card>
            </motion.div>
          ))}
        </div>

        <Card className="p-4">
          <h3 className="mb-4 flex items-center gap-2 font-medium">
            <BarChart3 className="h-4 w-4" />
            {t.topIssueTypes}
          </h3>
          {insights.topIssueTypes.length ? (
            <div className="space-y-3">
              {insights.topIssueTypes.map((issue, index) => (
                <div key={issue.type} className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                      {index + 1}
                    </div>
                    <div>
                      <p className="text-sm font-medium capitalize">{translateIssueType(issue.type, t)}</p>
                      <p className="text-xs text-muted-foreground">{issue.count} {t.reportsCount}</p>
                    </div>
                  </div>
                  <Badge variant="secondary" className="text-xs">
                    {Math.round((issue.count / insights.totalReports) * 100)}%
                  </Badge>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t.noReportsForView}</p>
          )}
        </Card>

        <Card className="p-4">
          <h3 className="mb-2 flex items-center gap-2 font-medium">
            <MapPin className="h-4 w-4" />
            {t.hotspotAnalysis}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t.hotspotsUnavailable}
          </p>
        </Card>

        <Card className="p-4">
          <h3 className="mb-4 flex items-center gap-2 font-medium">
            <Clock className="h-4 w-4" />
            {t.recentActivity}
          </h3>
          {recentActivity.length ? (
            <div className="space-y-3">
              {recentActivity.map(activity => (
                <div key={activity.id} className="flex items-start gap-3 border-b border-gray-100 pb-3 last:border-0">
                  <div className={`mt-2 h-2 w-2 rounded-full ${
                    activity.status === 'resolved' ? 'bg-green-500' :
                    activity.status === 'in_progress' ? 'bg-yellow-500' : 'bg-red-500'
                  }`} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{activity.title}</p>
                    <p className="text-xs text-muted-foreground">{activity.ward}</p>
                    <div className="mt-1 flex items-center gap-2">
                      <Badge className={`text-xs ${
                        activity.priority === 'high' ? 'bg-red-100 text-red-800' :
                        activity.priority === 'medium' ? 'bg-yellow-100 text-yellow-800' :
                        'bg-green-100 text-green-800'
                      }`}>
                        {translatePriority(activity.priority, t)}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {activity.minutesAgo < 60
                          ? `${activity.minutesAgo} ${t.minutesAgo}`
                          : activity.minutesAgo < 24 * 60
                            ? `${Math.floor(activity.minutesAgo / 60)} ${t.hoursAgo}`
                            : `${Math.floor(activity.minutesAgo / (24 * 60))} ${t.daysAgo}`}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t.noRecentReports}</p>
          )}
        </Card>

        <p className="px-1 text-xs text-muted-foreground">
          {t.analyticsDisclaimer} ({insights.timedResolutionCount} {t.reportsCount} {t.measured}).
        </p>
      </div>
    </div>
  );
}
