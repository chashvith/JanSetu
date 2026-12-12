import React, { useState } from 'react';
import { Search, ArrowUp, MessageCircle, Flag, X, Mic, Building2, Clock, MapPin, CheckCircle } from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Badge } from './ui/badge';
import { Textarea } from './ui/textarea';
import { motion, AnimatePresence } from 'motion/react';
import { Report, Comment, User } from '../App';
import { translations } from './translations';
import { ImageWithFallback } from './figma/ImageWithFallback';
import { MediaCarousel } from './MediaCarousel';
import { BRAND } from '../brand';
import { formatKm } from '../utils/geo';

interface HomeScreenProps {
  reports: Report[];
  user: User;
  onReportSelect: (report: Report) => void;
  onUpvote: (reportId: string) => void;
  onAddComment: (reportId: string, comment: string) => void;
  selectedReport: Report | null;
  onCloseModal: () => void;
  onReportAgain: () => void;
}

export function HomeScreen({
  reports,
  user,
  onReportSelect,
  onUpvote,
  onAddComment,
  selectedReport,
  onCloseModal,
  onReportAgain
}: HomeScreenProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [newComment, setNewComment] = useState('');
  const [showUpvotePopup, setShowUpvotePopup] = useState(false);
  const [showCommentPopup, setShowCommentPopup] = useState(false);
  const [upvotedReportId, setUpvotedReportId] = useState<string | null>(null);
  const [commentedReportId, setCommentedReportId] = useState<string | null>(null);
  const [tempComment, setTempComment] = useState('');

  const t = translations[user.language];

  const getDepartmentInfo = (issueType: string) => {
    const departments: Record<string, { name: string; fullName: string; color: string }> = {
      'road': { name: BRAND.authorityShort, fullName: `${BRAND.authority} — Roads & Infrastructure`, color: 'bg-blue-100 text-foreground' },
      'garbage': { name: 'BSWML', fullName: 'Bengaluru Solid Waste Management Ltd', color: 'bg-emerald-100 text-emerald-800' },
      'streetlight': { name: 'BESCOM', fullName: 'Bangalore Electricity Supply Company', color: 'bg-yellow-100 text-yellow-800' },
      'water': { name: 'BWSSB', fullName: 'Bangalore Water Supply & Sewerage Board', color: 'bg-cyan-100 text-cyan-800' },
      'drainage': { name: 'SWD', fullName: `${BRAND.authorityShort} — Storm Water Drains`, color: 'bg-purple-100 text-purple-800' },
      'other': { name: BRAND.authorityShort, fullName: BRAND.authority, color: 'bg-gray-100 text-gray-800' }
    };
    return departments[issueType.toLowerCase()] || departments.other;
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

  const getStatusColor = (status: Report['status']) => {
    switch (status) {
      case 'pending': return 'bg-red-100 text-red-800';
      case 'acknowledged': return 'bg-blue-100 text-foreground';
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

  const filteredReports = reports
    .filter(report => 
      report.district === user.district &&
      (searchTerm === '' || 
       report.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
       report.ward.toLowerCase().includes(searchTerm.toLowerCase()) ||
       report.street.toLowerCase().includes(searchTerm.toLowerCase()))
    )
    .sort((a, b) => {
      return a.distance - b.distance;
    });

  const handleUpvoteClick = (e: React.MouseEvent, reportId: string) => {
    e.stopPropagation();
    onUpvote(reportId);
    
    // Show upvote confirmation popup
    setUpvotedReportId(reportId);
    setShowUpvotePopup(true);
    
    // Auto-hide popup after 2 seconds
    setTimeout(() => {
      setShowUpvotePopup(false);
      setUpvotedReportId(null);
    }, 2000);
  };

  const handleAddComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (newComment.trim() && selectedReport) {
      onAddComment(selectedReport.id, newComment.trim());
      setTempComment(newComment.trim());
      setNewComment('');
      
      // Show comment confirmation popup
      setCommentedReportId(selectedReport.id);
      setShowCommentPopup(true);
      
      // Auto-hide popup after 2 seconds
      setTimeout(() => {
        setShowCommentPopup(false);
        setCommentedReportId(null);
        setTempComment('');
      }, 2000);
    }
  };

  const issueIcon: Record<string, string> = { road: '🛣️', garbage: '🗑️', streetlight: '💡', water: '💧', drainage: '🌧️' };
  const priorityDot: Record<string, string> = { high: 'bg-red-500', medium: 'bg-amber-400', low: 'bg-emerald-500' };
  const resolvedCount = filteredReports.filter(r => r.status === 'resolved').length;

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <div className="relative brand-gradient text-white px-5 pt-8 pb-14 rounded-b-[32px] overflow-hidden">
        <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-[#ff6a3d]/30 blur-2xl" />
        <div className="relative flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img src={BRAND.logo} alt="" className="h-11 w-11 rounded-2xl shadow-lg" />
            <div>
              <h1 className="text-xl font-extrabold leading-tight tracking-tight">{BRAND.name}</h1>
              <p className="flex items-center gap-1 text-xs text-white/75"><MapPin className="h-3 w-3" />{user.area}, {BRAND.city}</p>
            </div>
          </div>
        </div>
        <div className="relative mt-5 grid grid-cols-3 gap-2.5 text-center">
          {[
            { v: filteredReports.length, l: 'Open near you' },
            { v: resolvedCount, l: 'Fixed' },
            { v: filteredReports.reduce((n, r) => n + r.upvotes, 0), l: 'Voices' },
          ].map((x) => (
            <div key={x.l} className="rounded-2xl bg-white/12 px-2 py-2.5 backdrop-blur ring-1 ring-white/15">
              <div className="text-xl font-extrabold">{x.v}</div>
              <div className="text-[11px] text-white/70">{x.l}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Search */}
      <div className="relative -mt-7 px-4">
        <div className="relative">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t.search}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="h-12 rounded-2xl border-0 bg-white pl-11 shadow-lg shadow-primary/10"
          />
        </div>
      </div>

      <div className="px-4 pt-5 pb-1 flex items-center justify-between">
        <h2 className="text-base font-bold text-foreground">{t.localFeed}</h2>
        <span className="text-xs text-muted-foreground">Nearest first</span>
      </div>

      {/* Reports Feed */}
      <div className="px-4 pb-28 space-y-4">
        {filteredReports.map((report) => (
          <motion.article
            key={report.id}
            className="overflow-hidden rounded-3xl bg-white shadow-[0_6px_24px_-8px_rgba(59,31,168,0.18)] ring-1 ring-black/5 cursor-pointer"
            onClick={() => onReportSelect(report)}
            whileTap={{ scale: 0.985 }}
          >
            <div className="relative h-48 bg-muted">
              <MediaCarousel
                media={report.media || [{ id: `${report.id}-main`, type: 'image', url: report.imageUrl }]}
                className="w-full h-full"
              />
              <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-3">
                <span className="rounded-full bg-white/90 px-2.5 py-1 text-xs font-semibold text-foreground shadow">
                  {issueIcon[report.type] || '📍'} {report.aiTag}
                </span>
                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold shadow ${getStatusColor(report.status)}`}>
                  {getStatusText(report.status).replace('Status: ', '').replace('स्थिति: ', '')}
                </span>
              </div>
            </div>

            <div className="px-4 pt-3.5 pb-4">
              <h3 className="text-[15px] font-bold leading-snug text-foreground line-clamp-2">{report.title}</h3>
              <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground line-clamp-2">{report.description}</p>

              {report.status === 'resolved' && (report.resolutionNote || report.resolutionImageUrl) && (
                <div className="mt-3 flex gap-3 rounded-xl border border-emerald-100 bg-emerald-50/70 p-2.5">
                  {report.resolutionImageUrl && (
                    <img src={report.resolutionImageUrl} alt="Completed repair" className="h-14 w-14 rounded-lg object-cover" />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-emerald-800">Marked resolved</p>
                    {report.resolutionNote && <p className="mt-0.5 line-clamp-2 text-xs text-emerald-900">{report.resolutionNote}</p>}
                  </div>
                </div>
              )}

              <div className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
                <MapPin className="h-3.5 w-3.5 text-primary" />
                <span className="font-semibold text-foreground">{report.ward}</span>
                <span>·</span><span>{formatKm(report.distance)}</span>
                <span className="ml-auto flex items-center gap-1"><Clock className="h-3 w-3" />{formatTimeAgo(report.timestamp)}</span>
              </div>

              <div className="mt-3.5 flex items-center gap-2 border-t border-black/5 pt-3">
                <motion.button
                  className={`flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-bold transition-colors ${
                    report.hasUserUpvoted ? 'bg-primary text-white' : 'bg-secondary text-secondary-foreground hover:bg-primary/15'
                  }`}
                  onClick={(e: React.MouseEvent) => handleUpvoteClick(e, report.id)}
                  whileTap={{ scale: 1.1 }}
                >
                  <ArrowUp className="h-4 w-4" strokeWidth={3} />
                  {report.upvotes}
                </motion.button>
                <span className="flex items-center gap-1.5 rounded-full bg-muted px-3.5 py-2 text-sm font-semibold text-muted-foreground">
                  <MessageCircle className="h-4 w-4" />{report.comments.length}
                </span>
                {report.priority && (
                  <span className="ml-auto flex items-center gap-1.5 text-xs font-semibold capitalize text-muted-foreground">
                    <span className={`h-2 w-2 rounded-full ${priorityDot[report.priority]}`} />{report.priority}
                  </span>
                )}
              </div>
            </div>
          </motion.article>
        ))}

        {filteredReports.length === 0 && (
          <div className="py-16 text-center text-muted-foreground">
            <p className="text-4xl mb-2">🔍</p>
            <p>No reports match your search.</p>
          </div>
        )}
      </div>

      {/* Upvote Confirmation Popup */}
      <AnimatePresence>
        {showUpvotePopup && (
          <motion.div
            initial={{ opacity: 0, x: 100, scale: 0.9 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 100, scale: 0.9 }}
            transition={{ duration: 0.3, ease: "easeOut" }}
            className="fixed bottom-28 right-4 z-[9999] bg-primary text-white px-5 py-3 rounded-2xl shadow-xl flex items-center gap-2 max-w-xs"
          >
            <CheckCircle className="w-5 h-5" />
            <span className="font-medium">Upvoted successfully!</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Comment Confirmation Popup */}
      <AnimatePresence>
        {showCommentPopup && (
          <motion.div
            initial={{ opacity: 0, x: 100, scale: 0.9 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 100, scale: 0.9 }}
            transition={{ duration: 0.3, ease: "easeOut" }}
            className="fixed bottom-44 right-4 z-[9999] bg-foreground text-white px-5 py-3 rounded-2xl shadow-xl flex items-center gap-2 max-w-xs"
          >
            <MessageCircle className="w-5 h-5" />
            <div className="flex flex-col">
              <span className="font-medium">Comment added!</span>
              <span className="text-sm opacity-90 truncate">{tempComment}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Custom Report Detail Modal (without backdrop) */}
      {selectedReport && (
        <motion.div
          className="fixed inset-0 max-w-[390px] mx-auto bg-white z-[10000] overflow-y-auto"
          initial={{ x: "100%" }}
          animate={{ x: 0 }}
          exit={{ x: "100%" }}
          transition={{ type: "spring", damping: 25, stiffness: 500 }}
        >
          {/* Header */}
          <div className="sticky top-0 bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between z-10">
            <div className="flex-1 min-w-0">
              <h3 className="text-base font-semibold text-gray-900 truncate">{selectedReport.title}</h3>
              <p className="text-sm text-muted-foreground truncate">
                {selectedReport.ward} • {selectedReport.street} • {formatTimeAgo(selectedReport.timestamp)}
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="ml-2 p-1 h-8 w-8"
              onClick={onCloseModal}
            >
              <X className="w-4 h-4" />
            </Button>
          </div>

          <div className="p-4 space-y-4">
            {/* Image */}
            <div className="aspect-video relative rounded-lg overflow-hidden">
              <ImageWithFallback
                src={selectedReport.imageUrl}
                alt={selectedReport.title}
                className="w-full h-full object-cover"
              />
              {selectedReport.isTamperDetected && (
                <div className="absolute top-2 right-2 bg-orange-500 text-white text-xs px-2 py-1 rounded">
                  {t.tamperDetected}
                </div>
              )}
            </div>
            {selectedReport.resolutionImageUrl && (
              <div className="overflow-hidden rounded-lg border border-emerald-100">
                <img
                  src={selectedReport.resolutionImageUrl}
                  alt="Completed repair"
                  className="aspect-video w-full object-cover"
                />
                <p className="px-3 py-2 text-xs font-semibold text-emerald-800">After photo</p>
              </div>
            )}

            {/* Details */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <Badge className={`text-xs ${getStatusColor(selectedReport.status)}`}>
                  {getStatusText(selectedReport.status)}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {formatTimeAgo(selectedReport.timestamp)}
                </span>
              </div>

              <p className="text-sm text-muted-foreground mb-2">
                {selectedReport.ward} • {selectedReport.street} • {formatKm(selectedReport.distance)}
              </p>

              <Badge variant="secondary" className="text-xs mb-3">
                {selectedReport.aiTag} — {selectedReport.aiConfidence}% {t.confidence}
              </Badge>

              {/* Department Routing Info */}
              <div className="bg-secondary border border-primary/15 rounded-2xl p-3 mb-4">
                <div className="flex items-center gap-2 mb-2">
                  <Building2 className="w-4 h-4 text-primary" />
                  <span className="text-sm font-medium text-foreground">Department Assignment</span>
                </div>
                <div className="space-y-1">
                  <p className="text-sm text-foreground">
                    <strong>{getDepartmentInfo(selectedReport.type).name}</strong> - {getDepartmentInfo(selectedReport.type).fullName}
                  </p>
                  <div className="flex items-center gap-2">
                    <Clock className="w-3 h-3 text-primary" />
                    <span className="text-xs text-muted-foreground">
                      Typical response: 24–48 hours
                    </span>
                  </div>
                </div>
              </div>

              <p className="text-sm mb-4">{selectedReport.description}</p>
              {selectedReport.resolutionNote && (
                <div className="mb-4 rounded-xl border border-emerald-100 bg-emerald-50 p-3">
                  <p className="text-sm font-semibold text-emerald-800">Resolution update</p>
                  <p className="mt-1 text-sm text-emerald-900">{selectedReport.resolutionNote}</p>
                </div>
              )}

              {/* Voice note placeholder */}
              <div className="bg-gray-50 rounded-lg p-3 mb-4">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Mic className="w-4 h-4" />
                  <span>Voice note (2:30)</span>
                  <Button variant="ghost" size="sm" className="h-auto py-1 px-2 ml-auto">
                    Play
                  </Button>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center gap-2">
              <motion.button
                className={`flex items-center gap-1 px-3 py-2 rounded text-sm ${
                  selectedReport.hasUserUpvoted
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-secondary-foreground'
                }`}
                onClick={() => onUpvote(selectedReport.id)}
                whileTap={{ scale: 1.05 }}
              >
                <ArrowUp className="w-4 h-4" />
                {selectedReport.upvotes} {t.upvote}
              </motion.button>

              <Button variant="outline" size="sm">
                <Flag className="w-4 h-4 mr-1" />
                Flag
              </Button>
            </div>

            {/* Comments */}
            <div>
              <h4 className="font-medium mb-3">{t.comments}</h4>
              
              <div className="space-y-3 mb-4">
                {selectedReport.comments.map((comment) => (
                  <div key={comment.id} className="bg-gray-50 rounded-lg p-3">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-medium">{comment.author}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatTimeAgo(comment.timestamp)}
                      </span>
                    </div>
                    <p className="text-sm">{comment.text}</p>
                  </div>
                ))}
              </div>

              {/* Add comment */}
              <form onSubmit={handleAddComment} className="flex gap-2">
                <Textarea
                  placeholder={t.addComment}
                  value={newComment}
                  onChange={(e) => setNewComment(e.target.value)}
                  className="flex-1 min-h-0 h-10"
                />
                <Button type="submit" size="sm" disabled={!newComment.trim()}>
                  {t.postComment}
                </Button>
              </form>
            </div>
          </div>
        </motion.div>
      )}
    </div>
  );
}