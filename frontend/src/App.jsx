import { lazy, Suspense, useCallback, useState, useEffect } from "react";
import { Helmet } from "react-helmet-async";
import {
  Routes,
  Route,
  Navigate,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { can, needsTwoFactor } from "../../shared/permissions";
import {
  MAIN_TAB_PATHS,
  isBottomBarPath,
  isMainTabPath,
} from "./config/navigation";
import { getAdjacentTab } from "./utils/swipeTabs";
import usePageSwipe from "./hooks/usePageSwipe";
import SiteBanner from "./components/ui/SiteBanner";
import useSiteNotices from "./hooks/useSiteNotices";
import ServerWakingBanner from "./components/ui/ServerWakingBanner";
import OnboardingModal from "./components/ui/OnboardingModal";
import ErrorBoundary from "./components/ui/ErrorBoundary";
import FeedNotification from "./components/layout/FeedNotification";
import BottomTabBar from "./components/layout/BottomTabBar";
import StepUpDialog from "./components/ui/StepUpDialog";
import InstallPrompt from "./components/ui/InstallPrompt";
import ReportEntryPoints from "./components/reports/ReportEntryPoints";

const LoginPage = lazy(() => import("./pages/LoginPage"));
const RegisterPage = lazy(() => import("./pages/RegisterPage"));
const ForgotPasswordPage = lazy(() => import("./pages/ForgotPasswordPage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const HomePage = lazy(() => import("./pages/HomePage"));
const ArchivesPage = lazy(() => import("./pages/ArchivesPage"));
const ChatPage = lazy(() => import("./pages/ChatPage"));
const AdminPage = lazy(() => import("./pages/AdminPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const SuggestionPage = lazy(() => import("./pages/SuggestionPage"));
const BDEPage = lazy(() => import("./pages/BDEPage"));
const UserProfilePage = lazy(() => import("./pages/UserProfilePage"));
const PingBoxPage = lazy(() => import("./pages/PingBoxPage"));
const NewReportPage = lazy(() => import("./pages/NewReportPage"));
const ReportsPage = lazy(() => import("./pages/ReportsPage"));
const ReportDetailPage = lazy(() => import("./pages/ReportDetailPage"));
const DevAuditPage = lazy(() => import("./pages/DevAuditPage"));
const DevSecurityPage = lazy(() => import("./pages/DevSecurityPage"));
const DevUsersPage = lazy(() => import("./pages/DevUsersPage"));
const DevStatusPage = lazy(() => import("./pages/DevStatusPage"));
const DevModerationPage = lazy(() => import("./pages/DevModerationPage"));
const DevSitePage = lazy(() => import("./pages/DevSitePage"));
const DevReportsPage = lazy(() => import("./pages/DevReportsPage"));

const PendingDeletionPage = lazy(() => import("./pages/PendingDeletionPage"));

const NotFound = lazy(() => import("./components/errors/NotFound"));
const ServerError = lazy(() => import("./components/errors/ServerError"));
const Maintenance = lazy(() => import("./components/errors/Maintenance"));
const TeapotError = lazy(() => import("./components/errors/TeapotError"));

function LoadingFallback() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="min-h-screen bg-surface flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="w-10 h-10 border-4 border-navy border-t-gold rounded-full animate-spin" />
        <p className="text-navy font-medium text-sm">
          {slow ? "Le chargement peut varier selon la connexion, merci de patienter..." : "Chargement..."}
        </p>
      </div>
    </div>
  );
}

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth();

  if (loading) {
    return <LoadingFallback />;
  }

  if (!user) return <Navigate to="/login" replace />;
  return children;
}

// Admins and developers get their pages once their second factor is on (#181).
const deniedPath = (user) => (needsTwoFactor(user) ? "/profile?2fa=required" : "/");

function AdminRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingFallback />;
  if (!can(user, "user:list", "user")) return <Navigate to={deniedPath(user)} replace />;
  return children;
}

function BDERoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingFallback />;
  if (!can(user, "suggestion:read", "suggestion")) return <Navigate to={deniedPath(user)} replace />;
  return children;
}

function DevStatusRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingFallback />;
  if (!can(user, "system:read", "system")) return <Navigate to={deniedPath(user)} replace />;
  return children;
}

function DevModerationRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingFallback />;
  if (!can(user, "content:moderate", "content")) return <Navigate to={deniedPath(user)} replace />;
  return children;
}

function DevSiteRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingFallback />;
  if (!can(user, "site:manage", "site")) return <Navigate to={deniedPath(user)} replace />;
  return children;
}

function DevUsersRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingFallback />;
  if (!can(user, "user:sessions", "user")) return <Navigate to={deniedPath(user)} replace />;
  return children;
}

function DevAuditRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingFallback />;
  if (!can(user, "audit:read", "audit")) return <Navigate to={deniedPath(user)} replace />;
  return children;
}

function DevReportRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingFallback />;
  if (!can(user, "report:manage", "report")) return <Navigate to={deniedPath(user)} replace />;
  return children;
}

export default function App() {
  const { user, firstLogin, loading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  // The login page stays reachable, for developers.
  const { announcement, maintenance, closed } = useSiteNotices(
    !loading && user?.role !== "developer" && location.pathname !== "/login",
  );

  const showBottomTabBar = Boolean(user) && isBottomBarPath(location.pathname);
  const navigateAdjacentPage = useCallback(
    (direction) => {
      const nextPath = getAdjacentTab(
        MAIN_TAB_PATHS,
        location.pathname,
        direction,
      );
      if (nextPath) navigate(nextPath);
    },
    [location.pathname, navigate],
  );

  // Chat has its own horizontal interactions, and Ping Box delegates swipes to
  // its internal tab group so the page only moves once the tabs hit an edge.
  const pageSwipeEnabled =
    Boolean(user) &&
    isMainTabPath(location.pathname) &&
    location.pathname !== "/chat" &&
    location.pathname !== "/pings";

  usePageSwipe({
    enabled: pageSwipeEnabled,
    onSwipe: navigateAdjacentPage,
  });

  if (user?.deletion_at)
    return (
      <Suspense fallback={<LoadingFallback />}>
        <PendingDeletionPage />
      </Suspense>
    );

  if (closed)
    return (
      <Suspense fallback={<LoadingFallback />}>
        <Maintenance message={maintenance} />
      </Suspense>
    );

  return (
    <>
      <Helmet>
        <title>HEI STDhub</title>
        <meta name="description" content="HEI STDhub – la plateforme étudiante de l'HEI pour partager les cours, TDs, archives et suivre l'actualité du campus. Connexion entre étudiants et enseignants." />
        <meta name="keywords" content="HEI STDhub, HEI stdhub, hei-stdhub, HEI students, HEI étudiants, HEI cours, HEI TD, HEI archives, HEI campus" />
        <meta name="robots" content="index, follow" />
        <meta name="google-site-verification" content="0aPPiamPtnQc4mFJun2ATrN1P8--rtRj2aaan-nNM3Q" />
        <link rel="canonical" href="https://hei-stdhub.vercel.app" />
      </Helmet>
      <ServerWakingBanner />
      <SiteBanner announcement={announcement} maintenance={maintenance} />
      <Suspense fallback={<LoadingFallback />}>
        <div key={location.pathname} className="page-transition">
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/" element={<ProtectedRoute><HomePage /></ProtectedRoute>} />
            <Route path="/archives" element={<ProtectedRoute><ArchivesPage /></ProtectedRoute>} />
            <Route path="/chat" element={<ProtectedRoute><ChatPage /></ProtectedRoute>} />
            <Route path="/suggestions" element={<ProtectedRoute><SuggestionPage /></ProtectedRoute>} />
            <Route path="/bde" element={<BDERoute><BDEPage /></BDERoute>} />
            <Route path="/admin" element={<AdminRoute><AdminPage /></AdminRoute>} />
            <Route path="/profile" element={<ProtectedRoute><ProfilePage /></ProtectedRoute>} />
            <Route path="/reports" element={<ProtectedRoute><ReportsPage /></ProtectedRoute>} />
            <Route path="/reports/new" element={<ProtectedRoute><NewReportPage /></ProtectedRoute>} />
            <Route path="/reports/:id" element={<ProtectedRoute><ReportDetailPage /></ProtectedRoute>} />
            <Route path="/dev/moderation" element={<DevModerationRoute><DevModerationPage /></DevModerationRoute>} />
            <Route path="/dev/site" element={<DevSiteRoute><DevSitePage /></DevSiteRoute>} />
            <Route path="/dev/status" element={<DevStatusRoute><DevStatusPage /></DevStatusRoute>} />
            <Route path="/dev/users/:id?" element={<DevUsersRoute><DevUsersPage /></DevUsersRoute>} />
            <Route path="/dev/security" element={<DevAuditRoute><DevSecurityPage /></DevAuditRoute>} />
            <Route path="/dev/audit" element={<DevAuditRoute><DevAuditPage /></DevAuditRoute>} />
            <Route path="/dev/reports" element={<DevReportRoute><DevReportsPage /></DevReportRoute>} />
            <Route path="/dev/reports/:id" element={<DevReportRoute><DevReportsPage /></DevReportRoute>} />
            <Route path="/user/:ref" element={<ProtectedRoute><UserProfilePage /></ProtectedRoute>} />
            <Route path="/pings" element={<ProtectedRoute><PingBoxPage onBoundarySwipe={navigateAdjacentPage} /></ProtectedRoute>} />

            <Route path="/server-error" element={<ServerError />}/>
            <Route path="/maintenance" element={<Maintenance />}/>
            <Route path="/teapot" element={<TeapotError />}/>
            <Route path="*" element={<NotFound />}/>
          </Routes>
        </div>
      </Suspense>
      {showBottomTabBar && <BottomTabBar />}
      {user && <FeedNotification />}
      {user && <ReportEntryPoints />}
      {user && <StepUpDialog />}
      {user && firstLogin && <OnboardingModal />}
      {/* Install banner is rendered for all users but suppressed during the
          onboarding flow to avoid stacking competing modals/banners on first
          login. Visibility/dismissal is handled inside the component. */}
      <InstallPrompt
        suppress={Boolean(user && firstLogin)}
        raised={showBottomTabBar}
      />
    </>
  );
}
