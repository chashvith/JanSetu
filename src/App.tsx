import React, { useState, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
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
import { EmailVerificationScreen } from './components/EmailVerificationScreen';
import { EmailConfirmedScreen } from './components/EmailConfirmedScreen';
import { seedReports } from './data/seedReports';
import { BRAND } from './brand';
import { CITY, CITY_CENTER, distanceKm } from './utils/geo';
import { translations, Language } from './components/translations';
import { AuthScreen } from './components/AuthScreen';
import {
  addReportComment,
  acceptSupabaseAccessToken,
  AuthUser,
  createReport,
  deleteMyReport,
  getCurrentUser,
  getUserPreferences,
  listReports,
  logoutUser,
  saveUserPreferences,
  toggleReportUpvote,
  updateMyReport,
} from './utils/api';
import type { ReportUpdateInput, UserPreferences } from './utils/api';
import { AdminDashboard } from './components/admin/AdminDashboard';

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
  status: 'pending' | 'acknowledged' | 'in_progress' | 'resolved';
  upvotes: number;
  comments: Comment[];
  severity: number;
  type: string;
  userId?: string;
  hasUserUpvoted?: boolean;
  isTamperDetected?: boolean;
  priority?: 'high' | 'medium' | 'low';
  assignedTo?: string | null;
  resolvedAt?: string | null;
  resolutionNote?: string | null;
  resolutionImageUrl?: string | null;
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
  userId?: string;
}

export interface User {
  district: string;
  area: string;
  coordinates: { lat: number; lng: number };
  language: Language;
  isOnline: boolean;
}

const DEFAULT_USER: User = {
  district: CITY,
  area: 'Majestic / KR Market',
  coordinates: CITY_CENTER,
  language: 'english',
  isOnline: true,
};

export type Screen = 'onboarding' | 'home' | 'report' | 'map' | 'profile' | 'analytics';

export default function App() {
  const [isLoading, setIsLoading] = useState(true);
  const [isPostLocationLoading, setIsPostLocationLoading] = useState(false);
  const [currentScreen, setCurrentScreen] = useState<Screen>('onboarding');
  const [user, setUser] = useState<User>(DEFAULT_USER);
  const [reports, setReports] = useState<Report[]>(seedReports);
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [emailConfirmationComplete, setEmailConfirmationComplete] = useState(() => {
    const authCallback = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    return authCallback.get('type') === 'signup' && Boolean(authCallback.get('access_token'));
  });
  const [verificationToken, setVerificationToken] = useState(
    () => new URLSearchParams(window.location.search).get('verify'),
  );

  // App initialization loading
  useEffect(() => {
    const initializeApp = () => {
      setTimeout(() => {
        setIsLoading(false);
      }, 3000); // 3 second loading screen
    };

    initializeApp();
  }, []);

  useEffect(() => {
    let isActive = true;
    const handleSessionExpired = () => {
      setAuthUser(null);
      setSelectedReport(null);
      setReports(prev => prev.map(report => ({ ...report, hasUserUpvoted: false })));
    };
    window.addEventListener('jansetu:session-expired', handleSessionExpired);

    const loadAppData = async () => {
      const authCallback = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const accessToken = authCallback.get('access_token');
      if (authCallback.get('type') === 'signup' && accessToken) {
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${window.location.search}`,
        );
        if (isActive) {
          setEmailConfirmationComplete(true);
          setAuthReady(true);
        }
        return;
      }

      try {
        if (accessToken) {
          acceptSupabaseAccessToken(accessToken, authCallback.get('refresh_token') ?? undefined);
          window.history.replaceState(
            null,
            '',
            `${window.location.pathname}${window.location.search}`,
          );
        }
        const currentUser = await getCurrentUser();
        if (isActive) {
          setAuthUser(currentUser);
        }
        if (currentUser) {
          try {
            const preferences =
              (await getUserPreferences()) ??
              (await saveUserPreferences({
                district: DEFAULT_USER.district,
                area: DEFAULT_USER.area,
                coordinates: DEFAULT_USER.coordinates,
                language: DEFAULT_USER.language,
                isOnline: DEFAULT_USER.isOnline,
              }));
            if (isActive) {
              setUser(prev => ({ ...prev, ...preferences }));
              setHasCompletedOnboarding(true);
              setCurrentScreen('home');
            }
          } catch (error) {
            if (isActive) {
              toast.error('Could not load your saved preferences.', {
                description: error instanceof Error ? error.message : 'Please try again.',
              });
            }
          }
        }
      } catch (error) {
        if (isActive) {
          toast.error('Could not restore your sign-in.', {
            description: error instanceof Error ? error.message : 'Please sign in again.',
          });
        }
      }

      try {
        const reportsFromApi = await listReports();
        if (isActive) {
          setReports(reportsFromApi);
        }
      } catch (error) {
        if (isActive) {
          toast.error('Could not load reports from the backend. Showing demo reports.', {
            description: error instanceof Error ? error.message : 'Please check that FastAPI is running.',
          });
        }
      } finally {
        if (isActive) {
          setAuthReady(true);
        }
      }
    };

    void loadAppData();

    return () => {
      isActive = false;
      window.removeEventListener('jansetu:session-expired', handleSessionExpired);
    };
  }, []);

  const clearVerificationLink = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('verify');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    setVerificationToken(null);
  };

  const handleCompleteOnboarding = (selectedArea: string, coords: { lat: number; lng: number }, language: Language) => {
    const preferences: UserPreferences = {
      district: CITY,
      area: selectedArea,
      coordinates: coords,
      language,
      isOnline: user.isOnline,
    };
    setUser(prev => ({
      ...prev,
      ...preferences,
    }));
    if (authUser) {
      void saveUserPreferences(preferences).catch(error => {
        toast.error('Could not save your location and language preferences.', {
          description: error instanceof Error ? error.message : 'Please try again.',
        });
      });
    }
    
    // Show post-location loading screen
    setIsPostLocationLoading(true);
    
    // Simulate setup time after location detection
    setTimeout(() => {
      setIsPostLocationLoading(false);
      setHasCompletedOnboarding(true);
      setCurrentScreen('home');
    }, 3000); // 3 second post-location loading
  };

  const replaceReport = (updatedReport: Report) => {
    setReports(prev => prev.map(report => report.id === updatedReport.id ? updatedReport : report));
    setSelectedReport(prev => prev?.id === updatedReport.id ? updatedReport : prev);
  };

  const handleAddReport = async (newReport: Omit<Report, 'id' | 'timestamp' | 'upvotes' | 'comments' | 'distance' | 'hasUserUpvoted'>): Promise<boolean> => {
    if (!user.isOnline) {
      toast.error('You are offline. Connect to submit your report.');
      return false;
    }

    try {
      const report = await createReport(newReport);
      setReports(prev => [report, ...prev]);
      toast.success(
        `🎉 ${translations[user.language].reportSubmitted} #${report.id.slice(-4)}`,
        {
          description: `Suggested agency: ${getDepartmentName(report.type)}. Staff will confirm assignment.`,
          duration: 4000,
        }
      );
      setCurrentScreen('home');
      return true;
    } catch (error) {
      toast.error('Could not submit report.', {
        description: error instanceof Error ? error.message : 'Please try again.',
      });
      return false;
    }
  };

  const handleUpdateReport = async (
    reportId: string,
    update: ReportUpdateInput,
  ): Promise<Report> => {
    const updated = await updateMyReport(reportId, update);
    replaceReport(updated);
    return updated;
  };

  const handleDeleteReport = async (reportId: string): Promise<void> => {
    await deleteMyReport(reportId);
    setReports(prev => prev.filter(report => report.id !== reportId));
    setSelectedReport(prev => prev?.id === reportId ? null : prev);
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

  const handleUpvote = async (reportId: string) => {
    try {
      replaceReport(await toggleReportUpvote(reportId));
    } catch (error) {
      toast.error('Could not update upvote.', {
        description: error instanceof Error ? error.message : 'Please try again.',
      });
    }
  };

  const handleAddComment = async (reportId: string, commentText: string) => {
    try {
      replaceReport(await addReportComment(reportId, commentText));
    } catch (error) {
      toast.error('Could not add comment.', {
        description: error instanceof Error ? error.message : 'Please try again.',
      });
    }
  };

  const handleLanguageChange = (language: Language) => {
    setUser(prev => ({ ...prev, language }));
    if (authUser) {
      void saveUserPreferences({
        district: user.district,
        area: user.area,
        coordinates: user.coordinates,
        language,
        isOnline: user.isOnline,
      }).catch(error => {
        toast.error('Could not save your language preference.', {
          description: error instanceof Error ? error.message : 'Please try again.',
        });
      });
    }
  };

  const handleAuthenticated = (identity: AuthUser) => {
    setAuthUser(identity);
    setHasCompletedOnboarding(true);
    setCurrentScreen('home');
    void (async () => {
      try {
        const savedPreferences = await getUserPreferences();
        if (savedPreferences) {
          setUser(prev => ({ ...prev, ...savedPreferences }));
        } else {
          await saveUserPreferences({
            district: user.district,
            area: user.area,
            coordinates: user.coordinates,
            language: user.language,
            isOnline: user.isOnline,
          });
        }
      } catch (error) {
        toast.error('Could not load your saved preferences.', {
          description: error instanceof Error ? error.message : 'Please try again.',
        });
      }
    })();
    listReports()
      .then(setReports)
      .catch(error => {
        toast.error('Could not refresh reports for your account.', {
          description: error instanceof Error ? error.message : 'Please try again.',
        });
      });
  };

  const handleToggleOnline = () => {
    const isOnline = !user.isOnline;
    setUser(prev => ({ ...prev, isOnline }));
    if (authUser) {
      void saveUserPreferences({
        district: user.district,
        area: user.area,
        coordinates: user.coordinates,
        language: user.language,
        isOnline,
      }).catch(error => {
        toast.error('Could not save your online mode preference.', {
          description: error instanceof Error ? error.message : 'Please try again.',
        });
      });
    }
  };

  const handleEmailVerified = (identity: AuthUser) => {
    clearVerificationLink();
    handleAuthenticated(identity);
  };

  const handleSignOut = async () => {
    try {
      await logoutUser();
    } catch (error) {
      toast.error('Could not end the server session.', {
        description: error instanceof Error ? error.message : 'Your local sign-in has been cleared.',
      });
    } finally {
      setAuthUser(null);
      setSelectedReport(null);
      setReports(prev => prev.map(report => ({ ...report, hasUserUpvoted: false })));
    }
  };

  const t = translations[user.language];
  const reportsNear = reports.map(r => ({ ...r, distance: distanceKm(user.coordinates, r.coordinates) }));

  if (emailConfirmationComplete) {
    return (
      <>
        <EmailConfirmedScreen />
        <Toaster />
      </>
    );
  }

  // Show loading screen first
  if (isLoading || !authReady) {
    return (
      <>
        <LoadingScreen />
      </>
    );
  }

  if (verificationToken) {
    return (
      <>
        <EmailVerificationScreen
          token={verificationToken}
          onVerified={handleEmailVerified}
          onCancel={clearVerificationLink}
        />
        <Toaster />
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

  if (!authUser) {
    return (
      <>
        <AuthScreen onAuthenticated={handleAuthenticated} />
        <Toaster />
      </>
    );
  }

  return (
    <>
      <Routes>
        <Route
          path="/admin/*"
          element={
            authUser.role === 'staff' || authUser.role === 'admin'
              ? <AdminDashboard authUser={authUser} onSignOut={handleSignOut} />
              : <Navigate to="/" replace />
          }
        />
        <Route
          path="*"
          element={
            <div className="min-h-screen bg-background w-full mx-auto relative mobile-container">
              {currentScreen !== 'map' && (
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
                    <AnalyticsScreen reports={reportsNear} user={user} />
                  )}
                  {currentScreen === 'report' && (
                    <ReportScreen
                      user={user}
                      reports={reports}
                      onSubmit={handleAddReport}
                      onCancel={() => setCurrentScreen('home')}
                    />
                  )}
                  {currentScreen === 'profile' && (
                    <ProfileScreen
                      reports={reports.filter(report => report.userId === authUser.id)}
                      user={user}
                      authUser={authUser}
                      onLanguageChange={handleLanguageChange}
                      onToggleOnline={handleToggleOnline}
                      onReportAgain={() => setCurrentScreen('report')}
                      onSignOut={handleSignOut}
                      onUpdateReport={handleUpdateReport}
                      onDeleteReport={handleDeleteReport}
                    />
                  )}
                </div>
              )}
              {currentScreen === 'map' && (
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
            </div>
          }
        />
      </Routes>
      <Toaster />
    </>
  );
}