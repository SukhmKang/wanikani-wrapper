import { useState } from 'react'
import { apiJson } from '../utils/api.js'
import { showToast } from '../utils/toast.js'

export default function Synonyms({ item, onStudyMaterialUpdate }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const material = item.study_material
  const synonyms = material?.meaning_synonyms || []

  function cancel() {
    setValue('')
    setEditing(false)
  }

  async function save(event) {
    event.preventDefault()
    const term = value.trim()
    if (!term || saving) return
    if (synonyms.some(s => s.toLowerCase() === term.toLowerCase())) return cancel()
    setSaving(true)
    try {
      const body = { meaning_synonyms: [...synonyms, term] }
      if (!material?.id) body.subject_id = item.subject_id
      const response = await apiJson('/api/study_materials' + (material?.id ? '/' + material.id : ''), {
        method: material?.id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      onStudyMaterialUpdate({ ...material, ...body, ...response.data, id: response.id ?? response.data?.id ?? material?.id })
      cancel()
    } catch {
      showToast('Could not save that synonym. Please retry.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-2">
      {synonyms.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-gray-400 text-xs font-semibold uppercase tracking-wide">Your synonyms</span>
          {synonyms.map(s => <span key={s} className="text-sm text-yellow-200 bg-yellow-900/30 px-2 py-1 rounded-lg">{s}</span>)}
        </div>
      )}
      {editing ? (
        <form onSubmit={save} className="flex gap-2">
          <input autoFocus aria-label="New synonym" value={value} onChange={e => setValue(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') cancel() }}
            placeholder="New synonym" className="flex-1 min-w-0 px-3 rounded-lg bg-gray-700 text-base" />
          <button disabled={saving || !value.trim()} className="bg-gray-600 rounded-lg p-3 disabled:opacity-50">{saving ? 'Saving…' : 'Add'}</button>
          <button type="button" onClick={cancel} className="text-gray-300 px-1">Cancel</button>
        </form>
      ) : <button onClick={() => setEditing(true)} className="py-2 text-sm text-gray-300 hover:text-white">＋ Add synonym</button>}
    </div>
  )
}
