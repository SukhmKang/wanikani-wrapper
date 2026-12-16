import React, { useEffect, useState, useRef } from 'react'
import { renderMarkup } from '../utils/markup.jsx'
import Synonyms from './Synonyms.jsx'

export default function MnemonicPanel({ item, questionType, audioEnabled = true, onStudyMaterialUpdate }) {
  const [audioPlaying, setAudioPlaying] = useState(false)
  const audioRef = useRef(null)

  const studyMaterial = item.study_material
  const isVocab = item.subject_type === 'vocabulary' || item.subject_type === 'kana_vocabulary'
  const hasAudio = audioEnabled && isVocab && item.pronunciation_audios && item.pronunciation_audios.length > 0

  useEffect(() => {
    if (audioEnabled) return
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current = null
    }
    setAudioPlaying(false)
  }, [audioEnabled])

  useEffect(() => () => audioRef.current?.pause(), [])

  function playAudio() {
    if (!hasAudio || audioPlaying) return
    const audio = item.pronunciation_audios[0]
    if (audioRef.current) {
      audioRef.current.pause()
    }
    const el = new Audio(audio.url)
    audioRef.current = el
    setAudioPlaying(true)
    el.play().catch(() => setAudioPlaying(false))
    el.onended = () => setAudioPlaying(false)
    el.onerror = () => setAudioPlaying(false)
  }

  return (
    <div className="bg-gray-800 rounded-xl p-4 space-y-4 text-sm">
      {/* WaniKani meaning mnemonic */}
      {item.meaning_mnemonic && (
        <div>
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Meaning Mnemonic</p>
          <p className="text-gray-200 leading-relaxed">
            {renderMarkup(item.meaning_mnemonic)}
          </p>
        </div>
      )}

      {/* Per-kanji mnemonics from kanji_mnemonics.json */}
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

      {/* WaniKani reading mnemonic (reading questions only) */}
      {questionType === 'reading' && item.reading_mnemonic && (
        <div>
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Reading Mnemonic</p>
          <p className="text-gray-200 leading-relaxed">
            {renderMarkup(item.reading_mnemonic)}
          </p>
        </div>
      )}

      {/* User notes from study material */}
      {studyMaterial?.meaning_note && (
        <div>
          <p className="text-xs font-semibold text-blue-400 uppercase tracking-wide mb-1">Your Meaning Note</p>
          <p className="text-gray-200 leading-relaxed">{studyMaterial.meaning_note}</p>
        </div>
      )}
      {studyMaterial?.reading_note && questionType === 'reading' && (
        <div>
          <p className="text-xs font-semibold text-green-400 uppercase tracking-wide mb-1">Your Reading Note</p>
          <p className="text-gray-200 leading-relaxed">{studyMaterial.reading_note}</p>
        </div>
      )}

      <Synonyms item={item} onStudyMaterialUpdate={onStudyMaterialUpdate} />
        {hasAudio && (
          <button
            onClick={playAudio}
            disabled={audioPlaying}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              audioPlaying
                ? 'bg-blue-900/50 text-blue-400 cursor-not-allowed'
                : 'bg-blue-700/40 hover:bg-blue-600/50 text-blue-300 active:scale-95'
            }`}
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072M12 6v12m-3.536-9.536a5 5 0 000 7.072" />
            </svg>
            {audioPlaying ? 'Playing...' : 'Play Audio'}
          </button>
        )}

    </div>
  )
}
