import React, { useRef, useState, useEffect } from 'react';
import { Camera, MapPin, Clock, Mic, X, Brain, AlertTriangle, Upload } from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Slider } from './ui/slider';
import { Badge } from './ui/badge';
import { motion } from 'motion/react';
import { Report, User } from '../App';
import { translations } from './translations';
import { ImageWithFallback } from './figma/ImageWithFallback';
import { analyzeImage, AIAnalysisResult } from '../utils/aiClassification';
import { isInBengaluru, nearestArea } from '../utils/geo';
import { VoiceRecorder } from './VoiceRecorder';
import { ReportLocationPicker } from './ReportLocationPicker';
import { toast } from 'sonner';
import { uploadReportMedia } from '../utils/api';

interface ReportScreenProps {
  user: User;
  onSubmit: (report: Omit<Report, 'id' | 'timestamp' | 'upvotes' | 'comments' | 'distance' | 'hasUserUpvoted'>) => Promise<boolean>;
  onCancel: () => void;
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

export function ReportScreen({ user, onSubmit, onCancel }: ReportScreenProps) {
  const [capturedPhoto, setCapturedPhoto] = useState<string>('');
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [reportCoordinates, setReportCoordinates] = useState(user.coordinates);
  const [reportArea, setReportArea] = useState(user.area);
  const [street, setStreet] = useState('Near selected pin');
  const [isLocating, setIsLocating] = useState(false);
  const hasManuallyChangedLocation = useRef(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [issueType, setIssueType] = useState<string>('');
  const [severity, setSeverity] = useState<number[]>([5]);
  const [description, setDescription] = useState<string>('');
  const [hasVoiceNote, setHasVoiceNote] = useState(false);
  const [aiAnalysis, setAiAnalysis] = useState<AIAnalysisResult | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const t = translations[user.language];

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
        toast.warning('Could not get your current location. Choose the pin on the map instead.');
        return;
      }
      handleLocationChange(location.coordinates);
      setReportArea(location.area);
    } finally {
      setIsLocating(false);
    }
  };

  // Trigger AI analysis when photo and description are available
  useEffect(() => {
    if (capturedPhoto && description.length > 3) {
      setIsAnalyzing(true);
      // Simulate AI processing delay
      setTimeout(() => {
        const analysis = analyzeImage(capturedPhoto, description, {
          district: user.district,
          ward: reportArea,
          coordinates: reportCoordinates,
        });
        setAiAnalysis(analysis);
        setIssueType(analysis.primaryIssue.toLowerCase());
        setSeverity([analysis.severity]);
        setIsAnalyzing(false);
      }, 1500);
    }
  }, [capturedPhoto, description, user.district, reportArea, reportCoordinates]);

  const handleImageSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';

    if (!file) {
      return;
    }

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error('Please select a JPEG, PNG, or WebP image.');
      return;
    }

    if (file.size > MAX_IMAGE_SIZE) {
      toast.error('Image must be 10 MiB or smaller.');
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
      const imageUrl = await uploadReportMedia(selectedImage);
      const newReport: Omit<Report, 'id' | 'timestamp' | 'upvotes' | 'comments' | 'distance' | 'hasUserUpvoted'> = {
        title: aiAnalysis?.primaryIssue
          ? `${aiAnalysis.primaryIssue} issue detected`
          : `${selectedIssueType?.aiTag} reported`,
        description: description || `${selectedIssueType?.aiTag} issue reported via JanSetu`,
        imageUrl,
        media: [{ id: imageUrl, type: 'image', url: imageUrl }],
        district: user.district,
        ward: reportArea,
        street,
        coordinates: reportCoordinates,
        aiTag: aiAnalysis?.primaryIssue || selectedIssueType?.aiTag || 'Unknown',
        aiConfidence: aiAnalysis?.confidence || Math.floor(Math.random() * 15) + 85,
        status: 'pending',
        severity: aiAnalysis?.severity || severity[0],
        type: issueType,
        userId: 'current-user',
        priority: (aiAnalysis?.priority === 'critical' ? 'high' : aiAnalysis?.priority) || (severity[0] >= 7 ? 'high' : severity[0] >= 4 ? 'medium' : 'low')
      };
      await onSubmit(newReport);
    } catch (error) {
      toast.error('Could not upload photo.', {
        description: error instanceof Error ? error.message : 'Please try again.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const getCurrentDateTime = () => {
    const now = new Date();
    return {
      date: now.toLocaleDateString('en-IN'),
      time: now.toLocaleTimeString('en-IN')
    };
  };

  const { date, time } = getCurrentDateTime();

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
                  alt="Captured photo"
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

        {/* AI Analysis Section */}
        {(aiAnalysis || isAnalyzing) && (
          <div className="bg-gradient-to-r from-blue-50 to-purple-50 rounded-lg p-4 border border-blue-200">
            <div className="flex items-center gap-2 mb-3">
              <Brain className="w-5 h-5 text-blue-600" />
              <h3 className="font-medium text-blue-900">AI Analysis</h3>
              {isAnalyzing && (
                <div className="animate-pulse text-sm text-blue-600">Processing...</div>
              )}
            </div>
            
            {isAnalyzing ? (
              <div className="space-y-2">
                <div className="animate-pulse bg-blue-200 h-4 rounded w-3/4"></div>
                <div className="animate-pulse bg-blue-200 h-4 rounded w-1/2"></div>
                <div className="animate-pulse bg-blue-200 h-4 rounded w-2/3"></div>
              </div>
            ) : aiAnalysis && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Badge 
                    className={`text-xs ${
                      aiAnalysis.priority === 'critical' ? 'bg-red-100 text-red-800' :
                      aiAnalysis.priority === 'high' ? 'bg-orange-100 text-orange-800' :
                      aiAnalysis.priority === 'medium' ? 'bg-yellow-100 text-yellow-800' :
                      'bg-green-100 text-green-800'
                    }`}
                  >
                    {aiAnalysis.priority.toUpperCase()} PRIORITY
                  </Badge>
                  <span className="text-sm text-gray-600">
                    {aiAnalysis.confidence}% confidence
                  </span>
                </div>
                
                <div className="text-sm space-y-1">
                  <p><strong>Detected:</strong> {aiAnalysis.primaryIssue}</p>
                  <p><strong>Department:</strong> {aiAnalysis.suggestedDepartment}</p>
                  <p><strong>Est. Resolution:</strong> {aiAnalysis.estimatedResolutionTime}</p>
                </div>
                
                {aiAnalysis.riskFactors.length > 0 && (
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-orange-500 mt-0.5 flex-shrink-0" />
                    <div className="text-sm">
                      <strong>Risk Factors:</strong>
                      <ul className="text-gray-600 mt-1">
                        {aiAnalysis.riskFactors.map((risk, index) => (
                          <li key={index}>• {risk}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
                
                {aiAnalysis.keywords.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {aiAnalysis.keywords.map((keyword, index) => (
                      <Badge key={index} variant="secondary" className="text-xs">
                        {keyword}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Selectable report location */}
        <section className="rounded-lg border bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">{t.location}</h3>
              <p className="text-xs text-muted-foreground">Drag the pin or tap the map to set the exact location.</p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isLocating}
              onClick={() => void handleUseCurrentLocation()}
            >
              <MapPin className="mr-2 h-4 w-4" />
              {isLocating ? 'Locating…' : 'Use my location'}
            </Button>
          </div>
          <ReportLocationPicker
            coordinates={reportCoordinates}
            onChange={handleLocationChange}
          />
          <div className="rounded-lg bg-gray-50 p-3 text-sm">
            <p className="font-medium">{reportArea}, {user.district}</p>
            <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
              Latitude {reportCoordinates.lat.toFixed(6)} · Longitude {reportCoordinates.lng.toFixed(6)}
            </p>
          </div>
          <label className="block space-y-1.5 text-sm">
            Street or nearby landmark
            <Input value={street} onChange={event => setStreet(event.target.value)} maxLength={200} required />
          </label>
        </section>

        {/* Report time */}
        <div className="bg-gray-50 rounded-lg p-4 space-y-2">
          <div className="flex items-center gap-2 text-sm">
            <Clock className="w-4 h-4 text-gray-500" />
            <span className="text-gray-700">Time:</span>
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
              <SelectItem value="drainage">Drainage</SelectItem>
              <SelectItem value="other">{t.other}</SelectItem>
            </SelectContent>
          </Select>
        </div>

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
            <span>Low</span>
            <span>High</span>
          </div>
        </div>

        {/* Description */}
        <div>
          <label className="block text-sm mb-2">
            {t.description} {!aiAnalysis && capturedPhoto && (
              <span className="text-blue-600 text-xs">• Add description for AI analysis</span>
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
          {isSubmitting ? 'Submitting...' : t.submit}
        </Button>
        {!user.isOnline && (
          <p className="text-center text-sm text-muted-foreground" role="status">
            Connect to the internet to submit your report.
          </p>
        )}
      </form>
    </div>
  );
}