import { Navigate, Route, Routes } from 'react-router-dom';
import AiVideoInterviewPage from '@/pages/AiVideoInterviewPage';
import ScreenLab from '@/pages/ScreenLab';
import HomePage from '@/pages/HomePage';
import OrbPreviewPage from '@/pages/OrbPreviewPage';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/ai-video-interview/:token" element={<AiVideoInterviewPage />} />
      {import.meta.env.DEV && <Route path="/screen-lab" element={<ScreenLab />} />}
      <Route path="/orb-preview" element={<OrbPreviewPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
