/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { AppShell } from './components/layout/AppShell';
import { DashboardSkeleton, MatchCentreSkeleton } from './components/ui/BroadcastPrimitives';
import { SplashScreen } from './components/ui/SplashScreen';
import { AuthProvider, useAuth } from './contexts/AuthContext';

const LivePortalPage = lazy(() =>
  import('./pages/LivePortalPage').then((m) => ({ default: m.LivePortalPage }))
);
const AuthPage = lazy(() =>
  import('./pages/AuthPage').then((m) => ({ default: m.AuthPage }))
);
const AdminDashboardPage = lazy(() =>
  import('./pages/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage }))
);
const FranchiseDashboardPage = lazy(() =>
  import('./pages/FranchiseDashboardPage').then((m) => ({ default: m.FranchiseDashboardPage }))
);
const AuctioneerDashboardPage = lazy(() =>
  import('./pages/AuctioneerDashboardPage').then((m) => ({ default: m.AuctioneerDashboardPage }))
);
const ScorerDashboardPage = lazy(() =>
  import('./pages/ScorerDashboardPage').then((m) => ({ default: m.ScorerDashboardPage }))
);
const MatchesHubPage = lazy(() =>
  import('./pages/MatchesHubPage').then((m) => ({ default: m.MatchesHubPage }))
);

const AppRoutes: React.FC = () => {
  const { loading, authInitStage } = useAuth();

  return (
    <>
      <AnimatePresence>
        {loading && <SplashScreen visible={loading} statusLabel={authInitStage} />}
      </AnimatePresence>
      <BrowserRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<Navigate to="/live" replace />} />
            <Route
              path="/live"
              element={
                <Suspense fallback={<MatchCentreSkeleton />}>
                  <LivePortalPage />
                </Suspense>
              }
            />
            <Route
              path="/matches"
              element={
                <Suspense fallback={<DashboardSkeleton label="Loading Matches Hub..." />}>
                  <MatchesHubPage />
                </Suspense>
              }
            />
            <Route
              path="/login"
              element={
                <Suspense fallback={<DashboardSkeleton label="Loading authentication..." />}>
                  <AuthPage />
                </Suspense>
              }
            />

            <Route
              path="/admin"
              element={
                <ProtectedRoute allowedRoles={['admin']} areaTitle="Admin Command Center">
                  <Suspense fallback={<DashboardSkeleton label="Loading Admin Command Center..." />}>
                    <AdminDashboardPage />
                  </Suspense>
                </ProtectedRoute>
              }
            />

            <Route
              path="/franchise"
              element={
                <ProtectedRoute
                  allowedRoles={['franchise_owner', 'admin']}
                  areaTitle="Franchise War Room"
                >
                  <Suspense fallback={<DashboardSkeleton label="Loading Franchise War Room..." />}>
                    <FranchiseDashboardPage />
                  </Suspense>
                </ProtectedRoute>
              }
            />

            <Route
              path="/auctioneer"
              element={
                <ProtectedRoute
                  allowedRoles={['auctioneer', 'admin']}
                  areaTitle="Auctioneer Stage Console"
                >
                  <Suspense
                    fallback={<DashboardSkeleton label="Loading Auctioneer Stage Console..." />}
                  >
                    <AuctioneerDashboardPage />
                  </Suspense>
                </ProtectedRoute>
              }
            />

            <Route
              path="/scorer"
              element={
                <ProtectedRoute allowedRoles={['scorer', 'admin']} areaTitle="Match Scoring Desk">
                  <Suspense fallback={<DashboardSkeleton label="Loading Match Scoring Desk..." />}>
                    <ScorerDashboardPage />
                  </Suspense>
                </ProtectedRoute>
              }
            />

            <Route path="*" element={<Navigate to="/live" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </>
  );
};

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </MotionConfig>
  );
}
