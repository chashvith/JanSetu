import React, { useMemo, useRef, useState, useEffect } from 'react';
import { Camera, MapPin, Clock, Mic, X, Brain, AlertTriangle, Upload } from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Slider } from './ui/slider';
import { Badge } from './ui/badge';
import { motion } from 'motion/react';
import { Report, User } from '../App';
import {
  LOCALE_BY_LANGUAGE,
  translations,
  translateIssueType,
  translateStatus,
} from './translations';
import { ImageWithFallback } from './figma/ImageWithFallback';
import { findPotentialDuplicates, suggestReportClassification } from '../utils/aiClassification';
import { isInBengaluru, nearestArea } from '../utils/geo';
import { VoiceRecorder } from './VoiceRecorder';
import { ReportLocationPicker } from './ReportLocationPicker';
import { toast } from 'sonner';
import { findImageDuplicateCandidates, uploadReportMedia } from '../utils/api';
import type { ImageDuplicateCandidate } from '../utils/api';

interface ReportScreenProps {
  user: User;
  reports: Report[];
  onSubmit: (report: Omit<Report, 'id' | 'timestamp' | 'upvotes' | 'comments' | 'distance' | 'hasUserUpvoted'>) => Promise<boolean>;
  onCancel: () => void;
}

interface DuplicateReviewItem {
  reportId: string;
  title: string;
  imageUrl: string;
  ward: string;
  status: Report['status'];
  distanceMeters: number;
  reasons: string[];
}

const issueTypes = [
  { value: 'road', aiTag: 'Road Issue' },
  { value: 'garbage', aiTag: 'Garbage' },
  { value: 'water', aiTag: 'Water Issue' },
  { value: 'streetlight', aiTag: 'Streetlight' },
  { value: 'drainage', aiTag: 'Drainage' },
  { value: 'other', aiTag: 'Other' }
];

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

function getReportLocation(
  fallbackCoordinates: User['coordinates'],
  fallbackArea: string,
): Promise<{ coordinates: User['coordinates']; area: string; fromCurrentLocation: boolean }> {
  const fallback = {
    coordinates: fallbackCoordinates,
    area: fallbackArea,
    fromCurrentLocation: false,
  };
  if (!navigator.geolocation) {
    return Promise.resolve(fallback);
  }

  return new Promise(resolve => {
    navigator.geolocation.getCurrentPosition(
      position => {
        const coordinates = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
        if (!isInBengaluru(coordinates)) {
          resolve(fallback);
          return;
        }
        resolve({
          coordinates,
          area: nearestArea(coordinates).name,
          fromCurrentLocation: true,
        });
      },
      () => resolve(fallback),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  });
}

export function ReportScreen({ user, reports, onSubmit, onCancel }: ReportScreenProps) {
  const t = translations[user.language];
  const [capturedPhoto, setCapturedPhoto] = useState<string>('');
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [reportCoordinates, setReportCoordinates] = useState(user.coordinates);
  const [reportArea, setReportArea] = useState(user.area);
  const [street, setStreet] = useState(t.nearSelectedPin);
  const [isLocating, setIsLocating] = useState(false);
  const hasManuallyChangedLocation = useRef(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [issueType, setIssueType] = useState<string>('');
  const [severity, setSeverity] = useState<number[]>([5]);
  const [description, setDescription] = useState<string>('');
  const [hasVoiceNote, setHasVoiceNote] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [imageMatches, setImageMatches] = useState<ImageDuplicateCandidate[]>([]);
  const [imageCheckState, setImageCheckState] = useState<'idle' | 'checking' | 'checked' | 'error'>('idle');
  const [imageCheckError, setImageCheckError] = useState('');
  const [aiModelAvailable, setAiModelAvailable] = useState<boolean | null>(null);
  const [aiModelNotice, setAiModelNotice] = useState<string | null>(null);
  const [photoWarnings, setPhotoWarnings] = useState<Array<'blurry' | 'possibly_irrelevant'>>([]);
  const [photoRelevanceAvailable, setPhotoRelevanceAvailable] = useState(false);

  const reportSuggestion = useMemo(
    () => suggestReportClassification(description),
    [description],
  );
  const potentialDuplicates = useMemo(
    () => findPotentialDuplicates(reports, issueType, description, reportCoordinates),
    [reports, issueType, description, reportCoordinates],
  );
  const duplicateReviewItems = useMemo(() => {
    const matches = new Map<string, DuplicateReviewItem>();
    for (const match of potentialDuplicates) {
      matches.set(match.report.id, {
        reportId: match.report.id,
        title: match.report.title,
        imageUrl: match.report.imageUrl,
        ward: match.report.ward,
        status: match.report.status,
        distanceMeters: match.distanceMeters,
        reasons: [t.similarDescription],
      });
    }
    for (const match of imageMatches) {
      const reason = `${match.matchMethod === 'ai_embedding' ? t.aiPhotoMatch : t.similarPhoto} · ${t.scoreLabel} ${match.similarityScore}/100`;
      const existing = matches.get(match.reportId);
      if (existing) {
        existing.distanceMeters = Math.min(existing.distanceMeters, match.distanceMeters);
        existing.reasons.push(reason);
      } else {
        matches.set(match.reportId, {
          reportId: match.reportId,
          title: match.title,
          imageUrl: match.imageUrl,
          ward: match.ward,
          status: match.status,
          distanceMeters: match.distanceMeters,
          reasons: [reason],
        });
      }
    }
    return [...matches.values()].sort((a, b) => a.distanceMeters - b.distanceMeters);
  }, [potentialDuplicates, imageMatches, t]);

  useEffect(() => {
    setImageMatches([]);
    setImageCheckError('');
    setAiModelAvailable(null);
    setAiModelNotice(null);
    setPhotoWarnings([]);
    setPhotoRelevanceAvailable(false);
    if (!selectedImage || !issueType || !user.isOnline) {
      setImageCheckState('idle');
      return;
    }

    const controller = new AbortController();
    setImageCheckState('checking');
    const timeout = window.setTimeout(() => {
      void findImageDuplicateCandidates(
        selectedImage,
        issueType,
        reportCoordinates,
        controller.signal,
      ).then(result => {
        if (!controller.signal.aborted) {
          setImageMatches(result.candidates);
          setAiModelAvailable(result.aiModelAvailable);
          setAiModelNotice(result.aiModelNotice);
          setPhotoWarnings(result.photoWarnings);
          setPhotoRelevanceAvailable(result.photoRelevanceAvailable);
          setImageCheckState('checked');
        }
      }).catch(error => {
        if (!controller.signal.aborted) {
          setImageCheckError(error instanceof Error ? error.message : t.pleaseTryAgain);
          setImageCheckState('error');
        }
      });
    }, 350);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [selectedImage, issueType, reportCoordinates, user.isOnline]);

  useEffect(() => {
    return () => {
      if (capturedPhoto.startsWith('blob:')) {
        URL.revokeObjectURL(capturedPhoto);
      }
    };
  }, [capturedPhoto]);

  useEffect(() => {
    let isActive = true;
    void getReportLocation(user.coordinates, user.area).then(location => {
      if (isActive && !hasManuallyChangedLocation.current && location.fromCurrentLocation) {
        setReportCoordinates(location.coordinates);
        setReportArea(location.area);
      }
    });
    return () => {
      isActive = false;
    };
  }, [user.coordinates, user.area]);

  const handleLocationChange = (coordinates: User['coordinates']) => {
    hasManuallyChangedLocation.current = true;
    setReportCoordinates(coordinates);
    setReportArea(nearestArea(coordinates).name);
  };

  const handleUseCurrentLocation = async () => {
    setIsLocating(true);
    try {
      const location = await getReportLocation(user.coordinates, user.area);
      if (!location.fromCurrentLocation) {
        toast.warning(t.locationFallbackWarn);
        return;
      }
      handleLocationChange(location.coordinates);
      setReportArea(location.area);
    } finally {
      setIsLocating(false);
    }
  };

  const handleImageSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';

    if (!file) {
      return;
    }

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error(t.invalidImageType);
      return;
    }

    if (file.size > MAX_IMAGE_SIZE) {
      toast.error(t.imageTooLarge);
      return;
    }

    setCapturedPhoto(URL.createObjectURL(file));
    setSelectedImage(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!selectedImage || !issueType) {
      return;
    }

    const selectedIssueType = issueTypes.find(type => type.value === issueType);

    setIsSubmitting(true);
    try {
      const uploadedMedia = await uploadReportMedia(selectedImage);
      if (!uploadedMedia.imageEmbeddingIndexed) {
        toast.warning(t.embeddingNotIndexedWarn, {
          description: uploadedMedia.imageEmbeddingMessage
            ?? t.embeddingNotIndexedDesc,
        });
      }
      const newReport: Omit<Report, 'id' | 'timestamp' | 'upvotes' | 'comments' | 'distance' | 'hasUserUpvoted'> = {
        title: `${selectedIssueType?.aiTag} reported`,
        description: description || `${selectedIssueType?.aiTag} issue reported via JanSetu`,
        imageUrl: uploadedMedia.url,
        media: [{ id: uploadedMedia.url, type: 'image', url: uploadedMedia.url }],
        district: user.district,
        ward: reportArea,
        street,
        coordinates: reportCoordinates,
        aiTag: selectedIssueType?.aiTag || 'Unknown',
        aiConfidence: 0,
        status: 'pending',
        severity: severity[0],
        type: issueType,
        userId: 'current-user',
        priority: severity[0] >= 7 ? 'high' : severity[0] >= 4 ? 'medium' : 'low'
      };
      await onSubmit(newReport);
    } catch (error) {
      toast.error(t.couldNotUploadPhoto, {
        description: error instanceof Error ? error.message : t.pleaseTryAgain,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const getSuggestedDepartmentLabel = (suggestedType: string) => {
    switch (suggestedType) {
      case 'road':
        return t.deptRoadsDesc;
      case 'garbage':
        return `BSWML (${t.deptGarbageDesc})`;
      case 'streetlight':
        return `BESCOM (${t.deptStreetlightDesc})`;
      case 'water':
        return `BWSSB (${t.deptWaterDesc})`;
      case 'drainage':
        return t.deptDrainageDesc;
      default:
        return t.authorityName;
    }
  };

  const getCurrentDateTime = () => {
    const now = new Date();
    const locale = LOCALE_BY_LANGUAGE[user.language];
    return {
      date: now.toLocaleDateString(locale),
      time: now.toLocaleTimeString(locale),
    };
  };

  const { date, time } = getCurrentDateTime();
  const imageMatchDescription = aiModelAvailable
    ? t.imageMatchClipDesc
    : imageCheckState === 'checking'
      ? t.imageMatchCheckingDesc
      : t.imageMatchUnavailableDesc;

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <div className="bg-white border-b sticky top-0 z-40">
        <div className="flex items-center justify-between p-4">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            <X className="w-4 h-4 mr-2" />
            {t.cancel}
          </Button>
          <h1 className="text-lg text-primary">{t.report}</h1>
          <div></div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="p-4 space-y-6">
        {/* Photo Section */}
        <div>
          <label className="block text-sm mb-2">{t.capturePhoto} *</label>
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="hidden"
            onChange={handleImageSelected}
          />
          <input
            ref={uploadInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={handleImageSelected}
          />
          <div className="relative">
            {!capturedPhoto ? (
              <motion.div
                className="aspect-video bg-gray-100 rounded-lg border-2 border-dashed border-gray-300 flex flex-col items-center justify-center"
              >
                <Camera className="w-12 h-12 text-gray-400 mb-2" />
                <p className="text-sm text-gray-500">{t.capturePhoto} {t.uploadPhoto}</p>
              </motion.div>
            ) : (
              <div className="relative aspect-video">
                <ImageWithFallback
                  src={capturedPhoto}
                  alt={t.capturePhoto}
                  className="w-full h-full object-cover rounded-lg"
                />
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="absolute top-2 right-2"
                  onClick={() => {
                    setCapturedPhoto('');
                    setSelectedImage(null);
                  }}
                >
                  <X className="w-4 h-4" />
                </Button>
              </div>
            )}
          </div>
          <div className="flex gap-2 mt-3">
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              onClick={() => cameraInputRef.current?.click()}
            >
              <Camera className="w-4 h-4 mr-2" />
              {t.capturePhoto}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              onClick={() => uploadInputRef.current?.click()}
            >
              <Upload className="w-4 h-4 mr-2" />
              {t.uploadPhoto}
            </Button>
          </div>
        </div>

        {description.trim().length > 3 && (
          <div className="bg-gradient-to-r from-blue-50 to-purple-50 rounded-lg p-4 border border-blue-200">
            <div className="flex items-center gap-2 mb-3">
              <Brain className="w-5 h-5 text-blue-600" />
              <h3 className="font-medium text-blue-900">{t.triageSuggestionHeading}</h3>
            </div>
            {reportSuggestion ? (
              <div className="space-y-2 text-sm">
                <p>{t.suggestedIssueLabel} <strong>{translateIssueType(reportSuggestion.issueType, t, reportSuggestion.issueLabel)}</strong></p>
                <p>{t.suggestedAgencyLabel} <strong>{getSuggestedDepartmentLabel(reportSuggestion.issueType)}</strong></p>
                <p className="text-gray-600">
                  {t.matchedWordsPrefix} {reportSuggestion.matchedKeywords.join(', ')}.{' '}
                  {t.triageAdvisoryNote}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setIssueType(reportSuggestion.issueType)}
                >
                  {t.useSuggestedIssueType}
                </Button>
              </div>
            ) : (
              <p className="text-sm text-gray-600">
                {t.noTriageSuggestion}
              </p>
            )}
          </div>
        )}

        {(duplicateReviewItems.length > 0 || imageCheckState === 'checking' || imageCheckState === 'checked' || imageCheckState === 'error') && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-4" role="status">
            <div className="mb-2 flex items-center gap-2 text-amber-900">
              <AlertTriangle className="h-4 w-4" />
              <h3 className="font-medium">{t.possibleMatchingReports}</h3>
            </div>
            <p className="mb-3 text-sm text-amber-900">
              {t.reviewMatchesIntro} {imageMatchDescription}
              {' '}{t.similarityScoresNote}
            </p>
            {imageCheckState === 'checking' && (
              <p className="mb-2 text-sm text-amber-900">{t.checkingNearbyPhotos}</p>
            )}
            {imageCheckState === 'error' && (
              <p className="mb-2 text-sm text-amber-900">
                {t.photoMatchingFailed} {imageCheckError}. {t.canStillSubmit}
              </p>
            )}
            {aiModelNotice && (
              <p className="mb-2 text-sm text-amber-900">{aiModelNotice}</p>
            )}
            {imageCheckState === 'checked' && duplicateReviewItems.length === 0 && (
              <p className="mb-2 text-sm text-amber-900">
                {t.noMatchesFound}
              </p>
            )}
            {duplicateReviewItems.length > 0 && (
              <ul className="space-y-3">
                {duplicateReviewItems.map(({ reportId, title, imageUrl, ward, status, distanceMeters, reasons }) => (
                  <li key={reportId} className="flex items-start gap-3 text-sm text-amber-950">
                    <ImageWithFallback
                      src={imageUrl}
                      alt=""
                      className="h-14 w-14 rounded object-cover"
                    />
                    <div>
                      <p className="font-medium">{title}</p>
                      <p className="text-xs text-amber-800">
                        {ward} · {distanceMeters} {t.metersAway} · {translateStatus(status, t, true)}
                      </p>
                      <p className="text-xs text-amber-800">{reasons.join(' · ')}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {duplicateReviewItems.length > 0 && (
              <p className="mt-3 text-xs text-amber-800">{t.canStillSubmitSeparate}</p>
            )}
          </div>
        )}

        {/* Selectable report location */}
        <section className="rounded-lg border bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">{t.location}</h3>
              <p className="text-xs text-muted-foreground">{t.dragPinOrTapMap}</p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isLocating}
              onClick={() => void handleUseCurrentLocation()}
            >
              <MapPin className="mr-2 h-4 w-4" />
              {isLocating ? t.locating : t.useMyLocation}
            </Button>
          </div>
          <ReportLocationPicker
            coordinates={reportCoordinates}
            onChange={handleLocationChange}
          />
          <div className="rounded-lg bg-gray-50 p-3 text-sm">
            <p className="font-medium">{reportArea}, {user.district === 'Bengaluru' ? t.cityName : user.district}</p>
            <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
              {t.latitudeLabel} {reportCoordinates.lat.toFixed(6)} · {t.longitudeLabel} {reportCoordinates.lng.toFixed(6)}
            </p>
          </div>
          <label className="block space-y-1.5 text-sm">
            {t.streetLandmark}
            <Input value={street} onChange={event => setStreet(event.target.value)} maxLength={200} required />
          </label>
        </section>

        {/* Report time */}
        <div className="bg-gray-50 rounded-lg p-4 space-y-2">
          <div className="flex items-center gap-2 text-sm">
            <Clock className="w-4 h-4 text-gray-500" />
            <span className="text-gray-700">{t.timeLabel}</span>
            <span>{date} {time}</span>
          </div>
        </div>

        {/* Issue Type */}
        <div>
          <label className="block text-sm mb-2">{t.issueType} *</label>
          <Select value={issueType} onValueChange={setIssueType}>
            <SelectTrigger>
              <SelectValue placeholder={`${t.issueType}...`} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="road">{t.road}</SelectItem>
              <SelectItem value="garbage">{t.garbage}</SelectItem>
              <SelectItem value="water">{t.water}</SelectItem>
              <SelectItem value="streetlight">{t.streetlight}</SelectItem>
              <SelectItem value="drainage">{t.drainage}</SelectItem>
              <SelectItem value="other">{t.other}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {selectedImage && (
          <section
            className={`rounded-lg border p-3 text-sm ${
              photoWarnings.length
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : imageCheckState === 'checked'
                  ? 'border-green-200 bg-green-50 text-green-900'
                  : 'border-blue-200 bg-blue-50 text-blue-900'
            }`}
            role="status"
            aria-live="polite"
          >
            <div className="flex items-start gap-3">
              <ImageWithFallback
                src={capturedPhoto}
                alt={t.capturePhoto}
                className="h-16 w-16 shrink-0 rounded object-cover"
              />
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-center gap-2 font-medium">
                  <Camera className="h-4 w-4" />
                  <h3>{t.photoCheckHeading}</h3>
                </div>
                {!user.isOnline && <p>{t.photoCheckOffline}</p>}
                {user.isOnline && !issueType && <p>{t.photoCheckChooseType}</p>}
                {user.isOnline && issueType && imageCheckState === 'idle' && (
                  <p>{t.photoCheckPreparing}</p>
                )}
                {user.isOnline && issueType && imageCheckState === 'checking' && (
                  <p>{t.checkingPhoto}</p>
                )}
                {user.isOnline && issueType && imageCheckState === 'error' && (
                  <p>{t.photoCheckFailed} {imageCheckError}</p>
                )}
                {user.isOnline && issueType && imageCheckState === 'checked' && (
                  <>
                    {photoWarnings.includes('blurry') && (
                      <p>{t.blurryPhotoWarning}</p>
                    )}
                    {photoWarnings.includes('possibly_irrelevant') && (
                      <p>{t.irrelevantPhotoWarning}</p>
                    )}
                    {photoWarnings.length === 0 && photoRelevanceAvailable && (
                      <p>{t.photoCheckPassed}</p>
                    )}
                    {photoWarnings.length === 0 && !photoRelevanceAvailable && (
                      <p>{t.photoRelevanceUnavailable}</p>
                    )}
                    {photoWarnings.length > 0 && !photoRelevanceAvailable && (
                      <p className="mt-1">{t.photoRelevanceUnavailable}</p>
                    )}
                    {photoWarnings.length > 0 && (
                      <p className="mt-1 text-xs">{t.photoWarningAdvisory}</p>
                    )}
                  </>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => cameraInputRef.current?.click()}
                  >
                    <Camera className="mr-2 h-4 w-4" />
                    {t.capturePhoto}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => uploadInputRef.current?.click()}
                  >
                    <Upload className="mr-2 h-4 w-4" />
                    {t.uploadPhoto}
                  </Button>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Severity Slider */}
        <div>
          <label className="block text-sm mb-2">
            {t.severity}: {severity[0]}/10
          </label>
          <Slider
            value={severity}
            onValueChange={setSeverity}
            max={10}
            min={1}
            step={1}
            className="w-full"
          />
          <div className="flex justify-between text-xs text-gray-500 mt-1">
            <span>{t.severityLow}</span>
            <span>{t.severityHigh}</span>
          </div>
        </div>

        {/* Description */}
        <div>
          <label className="block text-sm mb-2">
            {t.description} {!reportSuggestion && capturedPhoto && (
              <span className="text-blue-600 text-xs">• {t.addDescForSuggestion}</span>
            )}
          </label>
          <Textarea
            placeholder={`${t.description}...`}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
          />
        </div>

        {/* Voice Note */}
        <div>
          <label className="block text-sm mb-2">
            {t.recordVoiceNote} ({t.optional})
          </label>
          <VoiceRecorder 
            onRecordingComplete={setHasVoiceNote}
            language={user.language}
          />
        </div>

        {/* Submit Button */}
        <Button
          type="submit"
          className="w-full"
          disabled={!selectedImage || !issueType || isSubmitting || !user.isOnline}
        >
          {isSubmitting ? t.submitting : t.submit}
        </Button>
        {!user.isOnline && (
          <p className="text-center text-sm text-muted-foreground" role="status">
            {t.connectToSubmit}
          </p>
        )}
      </form>
    </div>
  );
}