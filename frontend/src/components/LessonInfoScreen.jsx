import SubjectGlyph from './SubjectGlyph.jsx'
import React, { useEffect } from 'react'
import { renderMarkup } from '../utils/markup.jsx'
import { needsReading } from '../utils/session.js'
import Synonyms from './Synonyms.jsx'

const SUBJECT_COLORS = {
  radical: 'bg-sky-500',
  kanji: 'bg-pink-600',
  vocabulary: 'bg-purple-600',
  kana_vocabulary: 'bg-purple-500',
}

export default function LessonInfoScreen({ item, onGotIt, batchProgress, batchSize, audioMuted, onStudyMaterialUpdate }) {
  const subjectColor = SUBJECT_COLORS[item.subject_type] || 'bg-gray-600'
  const hasAudio = !audioMuted
    && (item.subject_type === 'vocabulary' || item.subject_type === 'kana_vocabulary')
    && item.pronunciation_audios?.length > 0

  const audioRef = React.useRef(null)

  useEffect(() => {
    if (!hasAudio) {
      audioRef.current?.pause()
      audioRef.current = null
      return
    }

    const el = new Audio(item.pronunciation_audios[0].url)
    audioRef.current = el
    el.play().catch(() => {})
    return () => {
      el.pause()
      if (audioRef.current === el) audioRef.current = null
    }
  }, [hasAudio, item.subject_id])

  return (
    <div className="bg-gray-800 rounded-2xl overflow-clip">
      <div className={`${subjectColor} px-6 py-4 flex items-center justify-between`}>
        <span className="text-white/80 text-sm font-medium capitalize">
          {item.subject_type.replace('_', ' ')} — Level {item.level}
        </span>
        <span className="text-white/60 text-xs">{batchProgress} / {batchSize}</span>
      </div>
      <div className="p-6 space-y-6">
        <div className="text-center">
          <SubjectGlyph item={item} />
          {hasAudio && (
            <button
              onClick={() => {
                audioRef.current?.pause()
                const el = new Audio(item.pronunciation_audios[0].url)
                audioRef.current = el
                el.play().catch(() => {})
              }}
              className="mt-3 flex items-center gap-2 mx-auto px-3 py-1.5 bg-blue-700/40 hover:bg-blue-600/50 text-blue-300 rounded-lg text-sm transition-all"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072M12 6v12m-3.536-9.536a5 5 0 000 7.072" />
              </svg>
              Play Audio
            </button>
          )}
        </div>

        <div>
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Meanings</p>
          <div className="flex flex-wrap gap-2">
            {item.meanings.map((m, i) => (
              <span key={i} className={`px-3 py-1 rounded-lg text-sm font-medium ${m.primary ? 'bg-white text-gray-900' : 'bg-gray-700 text-gray-200'}`}>
                {m.meaning}{m.primary && <span className="ml-1 text-xs text-gray-500">(primary)</span>}
              </span>
            ))}
          </div>
        </div>

        {needsReading(item) && item.readings.length > 0 && (
          <div>
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Readings</p>
            <div className="flex flex-wrap gap-2">
              {item.readings.map((r, i) => (
                <span key={i} className={`px-3 py-1 rounded-lg text-sm font-medium ${r.primary ? 'bg-gray-100 text-gray-900' : 'bg-gray-700 text-gray-300'}`}
                  style={{ fontFamily: '"Hiragino Kaku Gothic ProN", "Yu Gothic", "Noto Sans JP", sans-serif' }}>
                  {r.reading}{r.type && <span className="ml-1 text-xs text-gray-500">({r.type})</span>}
                </span>
              ))}
            </div>
          </div>
        )}

        {item.meaning_mnemonic && (
          <div>
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Meaning Mnemonic</p>
            <p className="text-gray-200 text-sm leading-relaxed">{renderMarkup(item.meaning_mnemonic)}</p>
          </div>
        )}
        {item.reading_mnemonic && (
          <div>
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Reading Mnemonic</p>
            <p className="text-gray-200 text-sm leading-relaxed">{renderMarkup(item.reading_mnemonic)}</p>
          </div>
        )}
        {item.kanji_mnemonics?.length > 0 && (
          <div className="space-y-3">
            <p className="text-xs font-semibold text-purple-400 uppercase tracking-wide">Kanji Mnemonics</p>
            {item.kanji_mnemonics.map(({ kanji, mnemonic }) => (
              <div key={kanji} className="flex gap-3">
                <span className="text-2xl font-bold text-purple-300 leading-tight shrink-0" style={{ fontFamily: '"Hiragino Kaku Gothic ProN", "Yu Gothic", "Noto Sans JP", sans-serif' }}>
                  {kanji}
                </span>
                <p className="text-gray-300 text-sm leading-relaxed">{mnemonic}</p>
              </div>
            ))}
          </div>
        )}

        <Synonyms item={item} onStudyMaterialUpdate={onStudyMaterialUpdate} />
        <div className="sticky bottom-0 bg-gray-800 pt-2 pb-3">
          <button
            onClick={onGotIt}
            className="w-full py-3 bg-purple-600 hover:bg-purple-500 text-white font-semibold text-lg rounded-xl transition-all active:scale-95"
          >
            {batchProgress < batchSize ? 'Got It — Next' : 'Got It — Start Quiz'}
          </button>
        </div>
      </div>
    </div>
  )
}
