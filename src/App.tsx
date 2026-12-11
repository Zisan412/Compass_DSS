import React from 'react';
import { AppShell } from './components/AppShell';
import { CompassProvider, useCompass } from './context/CompassContext';
import { AdvisorPage } from './pages/AdvisorPage';
import { HomePage } from './pages/HomePage';
import { InsightsPage } from './pages/InsightsPage';
import { LoginPage } from './pages/LoginPage';
import { ProfilePage } from './pages/ProfilePage';
import { RecommendationsPage } from './pages/RecommendationsPage';
import { SignupPage } from './pages/SignupPage';
import { UploadDataPage } from './pages/UploadDataPage';

const CompassRouter: React.FC = () => {
  const { route } = useCompass();

  if (route === 'login') {
    return <LoginPage />;
  }
  if (route === 'signup') {
    return <SignupPage />;
  }
  if (route === 'upload') {
    return <UploadDataPage />;
  }

  return (
    <AppShell>
      {route === 'home' && <HomePage />}
      {route === 'insights' && <InsightsPage />}
      {route === 'recommendations' && <RecommendationsPage />}
      {route === 'advisor' && <AdvisorPage />}
      {route === 'profile' && <ProfilePage />}
    </AppShell>
  );
};

export default function App() {
  return (
    <CompassProvider>
      <CompassRouter />
    </CompassProvider>
  );
}
