import { lazy, Suspense, useEffect } from 'react'
import { Routes, Route } from 'react-router-dom'
import Dashboard from './pages/Dashboard.jsx'
import SyncStatus from './components/SyncStatus.jsx'
import ToastContainer from './components/ToastContainer.jsx'
import AuthGate from './components/AuthGate.jsx'

const loadQuiz = () => import('./pages/QuizPage.jsx')
const QuizPage = lazy(loadQuiz)
const StatsPage = lazy(() => import('./pages/StatsPage.jsx'))

export default function App() {
  useEffect(() => {
    if (navigator.connection?.saveData) return
    const timer = setTimeout(() => loadQuiz().catch(() => {}), 300)
    return () => clearTimeout(timer)
  }, [])
  return (
    <AuthGate>{session => (
      <>
        <SyncStatus />
        <Suspense fallback={<p role="status" className="text-center mt-24 text-gray-400">Loading…</p>}>
          <Routes>
            <Route path="/" element={<Dashboard email={session.email} />} />
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/reviews" element={<QuizPage key="reviews" mode="reviews" />} />
            <Route path="/lessons" element={<QuizPage key="lessons" mode="lessons" />} />
          </Routes>
        </Suspense>
        <ToastContainer />
      </>
    )}</AuthGate>
  )
}
