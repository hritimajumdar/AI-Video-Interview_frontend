import { Navigate, Route, Routes } from 'react-router-dom';
import AiVideoInterviewPage from '@/pages/AiVideoInterviewPage';
import HomePage from '@/pages/HomePage';
import OrbPreviewPage from '@/pages/OrbPreviewPage';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/ai-video-interview/:token" element={<AiVideoInterviewPage />} />
      <Route path="/orb-preview" element={<OrbPreviewPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
