import React, { useState, useEffect } from 'react';
import { Toaster } from './components/ui/sonner';
import { toast } from 'sonner';
import { LoadingScreen } from './components/LoadingScreen';
import { PostLocationLoadingScreen } from './components/PostLocationLoadingScreen';
import { OnboardingScreen } from './components/OnboardingScreen';
import { HomeScreen } from './components/HomeScreen';
import { ReportScreen } from './components/ReportScreen';
import { LeafletMapScreen } from './components/LeafletMapScreen';
import { ProfileScreen } from './components/ProfileScreen';
import { AnalyticsScreen } from './components/AnalyticsScreen';
import { BottomNavigation } from './components/BottomNavigation';
import { seedReports } from './data/seedReports';
import { BRAND } from './brand';
import { CITY, CITY_CENTER, distanceKm } from './utils/geo';
import { translations, Language } from './components/translations';

export interface Report {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  media?: MediaItem[];
  district: string;
  ward: string;
  street: string;
  coordinates: { lat: number; lng: number };
  distance: number;
  timestamp: Date;
  aiTag: string;
  aiConfidence: number;
  status: 'pending' | 'acknowledged' | 'submitted' | 'resolved';
  upvotes: number;
  comments: Comment[];
  severity: number;
  type: string;
  userId?: string;
  hasUserUpvoted?: boolean;
  isTamperDetected?: boolean;
  priority?: 'high' | 'medium' | 'low';
}

export interface MediaItem {
  id: string;
  type: 'image' | 'video';
  url: string;
  thumbnail?: string;
}

export interface Comment {
  id: string;
  text: string;
  timestamp: Date;
  author: string;
}

export interface User {
  district: string;
  area: string;
  coordinates: { lat: number; lng: number };
  language: Language;
  isOnline: boolean;
}

export type Screen = 'onboarding' | 'home' | 'report' | 'map' | 'profile' | 'analytics';

export default function App() {
  const [isLoading, setIsLoading] = useState(true);
  const [isPostLocationLoading, setIsPostLocationLoading] = useState(false);
  const [currentScreen, setCurrentScreen] = useState<Screen>('onboarding');
  const [user, setUser] = useState<User>({
    district: CITY,
    area: 'Majestic / KR Market',
    coordinates: CITY_CENTER,
    language: 'english',
    isOnline: true
  });
  const [reports, setReports] = useState<Report[]>(seedReports);
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useState(false);

  // App initialization loading
  useEffect(() => {
    const initializeApp = () => {
      setTimeout(() => {
        setIsLoading(false);
      }, 3000); // 3 second loading screen
    };

    initializeApp();
  }, []);

  const handleCompleteOnboarding = (selectedArea: string, coords: { lat: number; lng: number }, language: Language) => {
    setUser(prev => ({
      ...prev,
      district: CITY,
      area: selectedArea,
      coordinates: coords,
      language
    }));
    
    // Show post-location loading screen
    setIsPostLocationLoading(true);
    
    // Simulate setup time after location detection
    setTimeout(() => {
      setIsPostLocationLoading(false);
      setHasCompletedOnboarding(true);
      setCurrentScreen('home');
    }, 3000); // 3 second post-location loading
  };

  const handleAddReport = (newReport: Omit<Report, 'id' | 'timestamp' | 'upvotes' | 'comments' | 'distance' | 'hasUserUpvoted'>) => {
    const report: Report = {
      ...newReport,
      id: Date.now().toString(),
      timestamp: new Date(),
      upvotes: 0,
      comments: [],
      distance: 0,
      hasUserUpvoted: false
    };

    if (user.isOnline) {
      setReports(prev => [report, ...prev]);
      toast.success(
        `🎉 ${translations[user.language].reportSubmitted} #${report.id.slice(-4)}`,
        {
          description: `Routed to ${getDepartmentName(report.type)} for action`,
          duration: 4000,
        }
      );
    } else {
      // Simulate offline save
      toast.info(translations[user.language].savedOffline);
      // In a real app, this would be stored in localStorage or IndexedDB
      setTimeout(() => {
        if (user.isOnline) {
          setReports(prev => [report, ...prev]);
          toast.success(translations[user.language].syncComplete);
        }
      }, 3000);
    }

    setCurrentScreen('home');
  };

  const getDepartmentName = (issueType: string) => {
    const departments: Record<string, string> = {
      'road': `${BRAND.authorityShort} Roads & Infrastructure`,
      'garbage': 'BSWML (Solid Waste)',
      'streetlight': 'BESCOM',
      'water': 'BWSSB',
      'drainage': `${BRAND.authorityShort} Storm Water Drains`
    };
    return departments[issueType.toLowerCase()] || BRAND.authority;
  };

  const handleUpvote = (reportId: string) => {
    setReports(prev => prev.map(report => {
      if (report.id === reportId) {
        const hasUpvoted = report.hasUserUpvoted;
        return {
          ...report,
          upvotes: hasUpvoted ? report.upvotes - 1 : report.upvotes + 1,
          hasUserUpvoted: !hasUpvoted
        };
      }
      return report;
    }));
  };

  const handleAddComment = (reportId: string, commentText: string) => {
    const newComment: Comment = {
      id: Date.now().toString(),
      text: commentText,
      timestamp: new Date(),
      author: 'You'
    };

    setReports(prev => prev.map(report => {
      if (report.id === reportId) {
        const updatedReport = {
          ...report,
          comments: [...report.comments, newComment]
        };
        
        // Update selectedReport if it's the same report being commented on
        if (selectedReport && selectedReport.id === reportId) {
          setSelectedReport(updatedReport);
        }
        
        return updatedReport;
      }
      return report;
    }));
  };

  const handleLanguageChange = (language: Language) => {
    setUser(prev => ({ ...prev, language }));
  };

  const t = translations[user.language];
  const reportsNear = reports.map(r => ({ ...r, distance: distanceKm(user.coordinates, r.coordinates) }));

  // Show loading screen first
  if (isLoading) {
    return (
      <>
        <LoadingScreen />
      </>
    );
  }

  // Show post-location loading screen
  if (isPostLocationLoading) {
    return (
      <>
        <PostLocationLoadingScreen detectedLocation={user.district} />
      </>
    );
  }

  if (!hasCompletedOnboarding) {
    return (
      <>
        <div className="min-h-screen bg-background w-full mx-auto relative mobile-container">
          <OnboardingScreen 
            onComplete={handleCompleteOnboarding}
            currentLanguage={user.language}
            onLanguageChange={handleLanguageChange}
          />
          <Toaster />
        </div>
      </>
    );
  }

  return (
    <>
      <div className="min-h-screen bg-background w-full mx-auto relative mobile-container">
        {currentScreen !== 'map' && (
          // Other screens with bottom padding for navigation
          <div className="pb-24">
            {currentScreen === 'home' && (
              <HomeScreen 
                reports={reportsNear}
                user={user}
                onReportSelect={setSelectedReport}
                onUpvote={handleUpvote}
                onAddComment={handleAddComment}
                selectedReport={selectedReport}
                onCloseModal={() => setSelectedReport(null)}
                onReportAgain={() => setCurrentScreen('report')}
              />
            )}
            
            {currentScreen === 'analytics' && (
              <AnalyticsScreen 
                reports={reportsNear}
                user={user}
              />
            )}
            
            {currentScreen === 'report' && (
              <ReportScreen 
                user={user}
                onSubmit={handleAddReport}
                onCancel={() => setCurrentScreen('home')}
              />
            )}
            
            {currentScreen === 'profile' && (
              <ProfileScreen 
                reports={reports.filter(r => r.userId === 'current-user')}
                user={user}
                onLanguageChange={handleLanguageChange}
                onToggleOnline={() => setUser(prev => ({ ...prev, isOnline: !prev.isOnline }))}
                onReportAgain={() => setCurrentScreen('report')}
              />
            )}
          </div>
        )}
        
        {currentScreen === 'map' && (
          // Map screen handles its own layout
          <LeafletMapScreen 
            reports={reportsNear}
            user={user}
            onReportSelect={setSelectedReport}
            onUpvote={handleUpvote}
          />
        )}

        <BottomNavigation 
          currentScreen={currentScreen}
          onScreenChange={setCurrentScreen}
          language={user.language}
        />
        
        <Toaster />
      </div>
    </>
  );
}