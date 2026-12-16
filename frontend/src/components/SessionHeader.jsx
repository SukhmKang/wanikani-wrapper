import { useNavigate } from 'react-router-dom'

export default function SessionHeader({ mode, completed, remaining, audioMuted, toggleAudioMuted }) {
  const navigate = useNavigate()
  return (
      <header className="bg-gray-800 border-b border-gray-700 px-4 py-3" style={{ paddingTop: 'max(env(safe-area-inset-top), 12px)' }}>
        <div className="max-w-2xl mx-auto flex items-center justify-between">
          <button onClick={() => navigate('/')} className="flex items-center gap-2 text-gray-400 hover:text-gray-200 transition-colors text-sm">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Dashboard
          </button>
          <div className="text-center">
            <p className="text-white font-semibold capitalize">{mode}</p>
            <p className="text-gray-400 text-xs">{remaining} remaining</p>
          </div>
          <div className="flex items-center justify-end gap-2 min-w-24">
            <button
              onClick={toggleAudioMuted}
              className={`w-9 h-9 rounded-lg flex items-center justify-center transition-all active:scale-95 ${
                audioMuted
                  ? 'bg-gray-700 text-gray-400 hover:text-gray-200'
                  : 'bg-blue-700/40 text-blue-300 hover:bg-blue-600/50'
              }`}
              title={audioMuted ? 'Audio muted' : 'Audio on'}
              aria-label={audioMuted ? 'Unmute audio' : 'Mute audio'}
            >
              {audioMuted ? (
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707A1 1 0 0112 5v14a1 1 0 01-1.707.707L5.586 15zM17 9l4 4m0-4l-4 4" />
                </svg>
              ) : (
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5L6 9H3v6h3l5 4V5zM15.536 8.464a5 5 0 010 7.072" />
                </svg>
              )}
            </button>
            <div className="text-right text-sm text-gray-400">{completed} done</div>
          </div>
        </div>
        <div className="max-w-2xl mx-auto mt-2">
          <div className="h-1.5 bg-gray-700 rounded-full overflow-hidden">
            <div
              className="h-full bg-pink-500 rounded-full transition-all duration-300"
              style={{ width: completed + remaining > 0 ? `${Math.round((completed / (completed + remaining)) * 100)}%` : '0%' }}
            />
          </div>
        </div>
      </header>
  )
}
