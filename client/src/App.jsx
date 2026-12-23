import React, { useEffect, useState } from 'react';
import PlayerPage from './pages/PlayerPage.jsx';
import HostPage from './pages/HostPage.jsx';
import EditorPage from './pages/EditorPage.jsx';
import ScreenPage from './pages/ScreenPage.jsx';
import { applyTheme, getSavedTheme } from './lib/themes.js';
import { installGlobalAudioUnlock } from './lib/sound.js';

export function navigate(path) {
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export default function App() {
  const [pathname, setPathname] = useState(window.location.pathname);

  useEffect(() => {
    applyTheme(getSavedTheme(), false);
    installGlobalAudioUnlock();
  }, []);

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  if (pathname.startsWith('/screen')) {
    return <ScreenPage />;
  }

  if (pathname.startsWith('/host/editor')) {
    const parts = pathname.split('/').filter(Boolean);
    const quizId = parts[2] || null;
    return <EditorPage quizId={quizId} />;
  }

  if (pathname.startsWith('/host')) {
    return <HostPage />;
  }

  return <PlayerPage />;
}
