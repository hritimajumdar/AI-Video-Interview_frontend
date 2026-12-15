import { Navigate, Route, Routes } from 'react-router-dom';
import AiVideoInterviewPage from '@/pages/AiVideoInterviewPage';
import HomePage from '@/pages/HomePage';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/ai-video-interview/:token" element={<AiVideoInterviewPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
