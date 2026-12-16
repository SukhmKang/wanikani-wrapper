import { useState } from 'react'

export default function SubjectGlyph({ item }) {
  const [failed, setFailed] = useState(false)
  if (item.characters) {
    return (
      <p lang="ja" className="study-glyph font-bold text-white"
        style={{ '--length': item.characters.length, fontFamily: '"Hiragino Kaku Gothic ProN", "Yu Gothic", "Noto Sans JP", sans-serif' }}>
        {item.characters}
      </p>
    )
  }
  if (item.character_image && !failed) {
    return <img alt="Radical" src={item.character_image} onError={() => setFailed(true)}
      className="w-20 h-20 mx-auto object-contain brightness-0 invert" />
  }
  if (!item.character_image) return <span>Radical image unavailable</span>
  return <button className="text-sm text-amber-200 py-4" onClick={() => setFailed(false)}>Image unavailable · Retry</button>
}
