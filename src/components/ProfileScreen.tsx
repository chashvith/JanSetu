import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Settings, Globe, Wifi, WifiOff, User, Languages, Clock, Star, Download, RotateCcw, LogOut, Copy, Pencil, Trash2 } from 'lucide-react';
import { Button } from './ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Switch } from './ui/switch';
import { Badge } from './ui/badge';
import { Separator } from './ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { Report, User as UserType } from '../App';
import { BRAND } from '../brand';
import { AuthUser } from '../utils/api';
import { translations, languageOptions, Language } from './translations';
import { TechShowcase } from './TechShowcase';
import { ImageWithFallback } from './figma/ImageWithFallback';
import { MyReportEditor } from './MyReportEditor';
import type { ReportUpdateInput } from '../utils/api';

interface ProfileScreenProps {
  reports: Report[];
  user: UserType;
  authUser: AuthUser;
  onLanguageChange: (language: Language) => void;
  onToggleOnline: () => void;
  onReportAgain: () => void;
  onSignOut: () => void;
  onUpdateReport: (reportId: string, update: ReportUpdateInput) => Promise<Report>;
  onDeleteReport: (reportId: string) => Promise<void>;
}

async function downloadResolutionAcknowledgment(report: Report): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF();
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 18;
  const contentWidth = pageWidth - margin * 2;
  const center = pageWidth / 2;

  pdf.setProperties({
    title: `JanSetu resolution acknowledgment - ${report.id}`,
    subject: report.title,
    author: BRAND.name,
  });
  pdf.setFillColor(248, 250, 252);
  pdf.rect(0, 0, pageWidth, pageHeight, 'F');
  pdf.setDrawColor(28, 83, 75);
  pdf.setLineWidth(1);
  pdf.roundedRect(12, 12, pageWidth - 24, pageHeight - 24, 4, 4, 'S');

  pdf.setFillColor(28, 83, 75);
  pdf.roundedRect(12, 12, pageWidth - 24, 42, 4, 4, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(22);
  pdf.text(BRAND.name, center, 31, { align: 'center' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.text(`${BRAND.city} civic reporting`, center, 42, { align: 'center' });

  pdf.setTextColor(28, 83, 75);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(16);
  pdf.text('RESOLUTION ACKNOWLEDGMENT', center, 72, { align: 'center' });
  pdf.setTextColor(91, 103, 113);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.text('A record of your civic report in JanSetu', center, 80, { align: 'center' });

  const location = [report.street, report.ward, report.district]
    .filter(Boolean)
    .join(', ');
  const fields = [
    ['REPORT ID', report.id],
    ['ISSUE', report.title],
    ['CATEGORY', report.type],
    ['LOCATION', location || BRAND.city],
    ['STATUS', 'Marked resolved in JanSetu'],
    ['GENERATED ON', new Date().toLocaleDateString()],
  ];
  let y = 101;
  const labelWidth = 34;
  const valueWidth = contentWidth - labelWidth;

  fields.forEach(([label, value]) => {
    pdf.setTextColor(91, 103, 113);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.text(label, margin, y);

    pdf.setTextColor(32, 41, 52);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(11);
    const lines = pdf.splitTextToSize(value, valueWidth);
    pdf.text(lines, margin + labelWidth, y);

    const rowHeight = Math.max(12, lines.length * 6);
    y += rowHeight + 8;
    pdf.setDrawColor(225, 231, 236);
    pdf.setLineWidth(0.3);
    pdf.line(margin, y - 4, pageWidth - margin, y - 4);
  });

  pdf.setTextColor(91, 103, 113);
  pdf.setFontSize(9);
  pdf.text(
    pdf.splitTextToSize(
      'This acknowledgment confirms that the report is marked resolved in JanSetu. It is an app-generated record, not an official municipal certificate.',
      contentWidth,
    ),
    margin,
    Math.min(y + 5, pageHeight - 42),
  );
  pdf.setTextColor(28, 83, 75);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text('Thank you for contributing to your community.', center, pageHeight - 25, {
    align: 'center',
  });

  const safeReportId = report.id.replace(/[^a-zA-Z0-9_-]/g, '-');
  pdf.save(`jansetu-resolution-acknowledgment-${safeReportId}.pdf`);
}


export function ProfileScreen({ 
  reports, 
  user, 
  authUser,
  onLanguageChange, 
  onToggleOnline,
  onReportAgain,
  onSignOut,
  onUpdateReport,
  onDeleteReport,
}: ProfileScreenProps) {
  const [editingReportId, setEditingReportId] = useState<string | null>(null);
  const t = translations[user.language];

  const getStatusColor = (status: Report['status']) => {
    switch (status) {
      case 'pending': return 'bg-red-100 text-red-800';
      case 'acknowledged': return 'bg-blue-100 text-blue-800';
      case 'in_progress': return 'bg-yellow-100 text-yellow-800';
      case 'resolved': return 'bg-green-100 text-green-800';
      default: return 'bg-gray-100 text-gray-800';
    }
  };

  const getStatusText = (status: Report['status']) => {
    switch (status) {
      case 'pending': return t.statusPending;
      case 'acknowledged': return 'Acknowledged';
      case 'in_progress': return t.statusInProgress;
      case 'resolved': return t.statusResolved;
      default: return status;
    }
  };

  const formatTimeAgo = (timestamp: Date) => {
    const now = new Date();
    const diffMs = now.getTime() - timestamp.getTime();
    const diffMins = Math.floor(diffMs / (1000 * 60));
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (diffMins < 60) {
      return `${diffMins} ${t.minutesAgo}`;
    } else if (diffHours < 24) {
      return `${diffHours} ${t.hoursAgo}`;
    } else {
      return `${diffDays} ${t.daysAgo}`;
    }
  };

  const handleDownloadCertificate = (report: Report) => {
    void downloadResolutionAcknowledgment(report).catch((error: unknown) => {
      toast.error('Could not generate the acknowledgment PDF.', {
        description: error instanceof Error ? error.message : 'Please try again.',
      });
    });
  };

  const handleReportAgain = (originalReport: Report) => {
    // This would typically pre-fill the report form with similar details
    onReportAgain();
  };

  const handleCopyReportId = async (reportId: string) => {
    try {
      await navigator.clipboard.writeText(reportId);
      toast.success('Report ID copied.');
    } catch (error) {
      toast.error('Could not copy the report ID.', {
        description: error instanceof Error ? error.message : 'Please try again.',
      });
    }
  };

  const handleDeleteReport = async (report: Report) => {
    if (!window.confirm(`Delete report ${report.id}? This cannot be undone.`)) return;
    try {
      await onDeleteReport(report.id);
      toast.success('Report deleted.');
    } catch (error) {
      toast.error('Could not delete report.', {
        description: error instanceof Error ? error.message : 'Please try again.',
      });
    }
  };

  const userReports = reports;

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <div className="bg-white border-b sticky top-0 z-40">
        <div className="p-4">
          <h1 className="text-xl text-primary">{t.profile}</h1>
        </div>
      </div>

      <div className="p-4 space-y-6">
        {/* User Info */}
        <div className="bg-white rounded-lg border p-4">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-12 h-12 bg-primary rounded-full flex items-center justify-center">
              <User className="w-6 h-6 text-white" />
            </div>
            <div>
              <h2 className="font-medium">{authUser.displayName}</h2>
              <p className="text-xs text-muted-foreground">{authUser.email}</p>
              <p className="text-sm text-muted-foreground">📍 {user.area}, {user.district}</p>
            </div>
          </div>
          
          <div className="grid grid-cols-3 gap-4 text-center">
            <div>
              <p className="text-lg font-medium">{userReports.length}</p>
              <p className="text-xs text-muted-foreground">Reports</p>
            </div>
            <div>
              <p className="text-lg font-medium">{userReports.reduce((sum, report) => sum + report.upvotes, 0)}</p>
              <p className="text-xs text-muted-foreground">Upvotes</p>
            </div>
            <div>
              <p className="text-lg font-medium">{userReports.filter(r => r.status === 'resolved').length}</p>
              <p className="text-xs text-muted-foreground">Resolved</p>
            </div>
          </div>
          <Button variant="outline" size="sm" className="mt-4 w-full" onClick={onSignOut}>
            <LogOut className="h-4 w-4" />
            Sign out
          </Button>
          {(authUser.role === 'staff' || authUser.role === 'admin') && (
            <Link
              to="/admin"
              className="mt-2 flex w-full items-center justify-center rounded-md border border-primary/20 px-3 py-2 text-sm font-semibold text-primary hover:bg-primary/5"
            >
              Open staff dashboard
            </Link>
          )}
        </div>

        {/* Tabs */}
        <Tabs defaultValue="settings" className="w-full">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="settings">Settings</TabsTrigger>
            <TabsTrigger value="reports">My Reports</TabsTrigger>
            <TabsTrigger value="tech">Tech Features</TabsTrigger>
          </TabsList>
          
          <TabsContent value="settings" className="space-y-4 mt-4">
            {/* Settings */}
            <div className="bg-white rounded-lg border p-4">
              <h3 className="font-medium mb-4 flex items-center gap-2">
                <Settings className="w-4 h-4" />
                {t.settings}
              </h3>
              
              <div className="space-y-4">
                {/* Language Selection */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Languages className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm">{t.language}</span>
                  </div>
                  <Select value={user.language} onValueChange={(value: string) => onLanguageChange(value as Language)}>
                    <SelectTrigger className="w-auto">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {languageOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <Separator />

                {/* Online/Offline Toggle */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {user.isOnline ? (
                      <Wifi className="w-4 h-4 text-green-500" />
                    ) : (
                      <WifiOff className="w-4 h-4 text-red-500" />
                    )}
                    <span className="text-sm">
                      {user.isOnline ? t.onlineMode : t.offlineMode} (Select Automatically)
                    </span>
                  </div>
                  <Switch 
                    checked={user.isOnline} 
                    onCheckedChange={onToggleOnline}
                  />
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="reports" className="space-y-4 mt-4">
            {/* My Reports */}
            <div className="bg-white rounded-lg border p-4">
              <h3 className="font-medium mb-4">{t.myReports}</h3>
              
              <div className="space-y-3">
                {userReports.map((report) => (
                  <motion.div
                    key={report.id}
                    className="border rounded-lg p-3 hover:bg-gray-50 cursor-pointer"
                    whileHover={{ y: -1 }}
                    whileTap={{ scale: 0.98 }}
                  >
                    <div className="flex gap-3">
                      <div className="w-16 h-16 rounded-lg overflow-hidden flex-shrink-0">
                        <ImageWithFallback
                          src={report.imageUrl}
                          alt={report.title}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between mb-1">
                          <h4 className="text-sm font-medium truncate">{report.title}</h4>
                          <Badge className={`text-xs ${getStatusColor(report.status)}`}>
                            {getStatusText(report.status)}
                          </Badge>
                        </div>
                        
                        <p className="text-xs text-muted-foreground mb-2">
                          {report.ward} • {formatTimeAgo(report.timestamp)}
                        </p>
                        <div className="mb-2 flex items-center gap-1 text-xs text-muted-foreground">
                          <span>Report ID:</span>
                          <code className="break-all font-mono">{report.id}</code>
                          <button
                            type="button"
                            aria-label="Copy report ID"
                            className="rounded p-1 hover:bg-gray-200"
                            onClick={() => void handleCopyReportId(report.id)}
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                        </div>

                        {report.status === 'resolved' && (report.resolutionNote || report.resolutionImageUrl) && (
                          <div className="mb-2 flex items-center gap-2 rounded-lg bg-emerald-50 p-2">
                            {report.resolutionImageUrl && (
                              <img src={report.resolutionImageUrl} alt="Completed repair" className="h-12 w-12 rounded-md object-cover" />
                            )}
                            <div>
                              <p className="text-xs font-semibold text-emerald-800">Resolved</p>
                              {report.resolutionNote && <p className="line-clamp-2 text-xs text-emerald-900">{report.resolutionNote}</p>}
                            </div>
                          </div>
                        )}
                        
                        {report.status === 'in_progress' && (
                          <div className="flex items-center gap-1 text-xs text-orange-600 mb-2">
                            <Clock className="w-3 h-3" />
                            {t.slaCountdown}
                          </div>
                        )}
                        
                        <div className="flex items-center gap-2 flex-wrap">
                          {report.status === 'resolved' && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                className="text-xs h-auto py-1 px-2 flex items-center gap-1"
                                onClick={() => handleDownloadCertificate(report)}
                              >
                                <Download className="w-3 h-3" />
                                Download Acknowledgment
                              </Button>
                              
                              {/* Report Again Button */}
                              <Button
                                variant="outline"
                                size="sm"
                                className="text-xs h-auto py-1 px-2 flex items-center gap-1"
                                onClick={() => handleReportAgain(report)}
                              >
                                <RotateCcw className="w-3 h-3" />
                                Report Again
                              </Button>
                              
                              {/* Rating Section */}
                              <div className="flex items-center gap-1 ml-auto">
                                <span className="text-xs text-muted-foreground">Rate:</span>
                                <div className="flex">
                                  {[1, 2, 3, 4, 5].map((star) => (
                                    <Star
                                      key={star}
                                      className="w-3 h-3 text-yellow-400 fill-current cursor-pointer hover:text-yellow-500"
                                    />
                                  ))}
                                </div>
                              </div>
                            </>
                          )}
                          
                          {report.status === 'acknowledged' && (
                            <div className="flex items-center gap-2 text-xs text-blue-600">
                              <Clock className="w-3 h-3" />
                              <span>Issue acknowledged by government</span>
                            </div>
                          )}
                          
                          {report.status === 'pending' && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="text-xs h-auto py-1 px-2"
                              onClick={() => handleReportAgain(report)}
                            >
                              Report Again
                            </Button>
                          )}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          {Date.now() - report.timestamp.getTime() <= 24 * 60 * 60 * 1000 ? (
                            <>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-auto py-1 px-2 text-xs"
                                onClick={() => setEditingReportId(report.id)}
                              >
                                <Pencil className="mr-1 h-3 w-3" />
                                Edit
                              </Button>
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                className="h-auto py-1 px-2 text-xs"
                                onClick={() => void handleDeleteReport(report)}
                              >
                                <Trash2 className="mr-1 h-3 w-3" />
                                Delete
                              </Button>
                              <span className="text-xs text-muted-foreground">
                                Available for the first 24 hours
                              </span>
                            </>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              Edit and delete are available only during the first 24 hours.
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    {editingReportId === report.id && (
                      <MyReportEditor
                        report={report}
                        onSave={update => onUpdateReport(report.id, update)}
                        onCancel={() => setEditingReportId(null)}
                      />
                    )}
                  </motion.div>
                ))}
              </div>
              
              {userReports.length === 0 && (
                <div className="text-center py-8 text-muted-foreground">
                  <p className="text-sm">No reports yet</p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    onClick={onReportAgain}
                  >
                    {t.report}
                  </Button>
                </div>
              )}
            </div>
          </TabsContent>

          <TabsContent value="tech" className="mt-4">
            <TechShowcase language={user.language} />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}