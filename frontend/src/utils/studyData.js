import { apiJson, getAuthScope } from './api.js'

const SNAPSHOT_KEY = 'wk-dashboard-v1'
const FRESH_MS = 30_000
export const INITIAL_BATCH = 5
let session

// Only short-lived in-memory entries contain notes or assignment IDs.
function current() {
  const scope = getAuthScope()
  if (session?.scope !== scope) {
    session = { scope, requests: new Map(), subjects: new Map() }
  }
  return session
}

function memo(map, key, ttl, fetcher) {
  const hit = map.get(key)
  if (hit && hit.expires > Date.now()) return hit.promise
  const entry = { expires: Infinity }
  entry.promise = fetcher().then(value => {
    entry.expires = Date.now() + ttl
    return value
  }, error => {
    if (map.get(key) === entry) map.delete(key)
    throw error
  })
  map.set(key, entry)
  return entry.promise
}

function counts(data) {
  if (!Array.isArray(data?.reviews) || !Array.isArray(data?.lessons)) {
    throw new Error('Could not read the dashboard. Try again.')
  }
  return {
    reviews: data.reviews.length, lessons: data.lessons_pending ? null : data.lessons.length,
    nextReviews: data.next_reviews_at, updatedAt: Date.now(),
    gradingVersion: data.grading_version || null,
  }
}

export function getGradingVersion() {
  const state = current()
  if (!('gradingVersion' in state)) state.gradingVersion = readDashboard()?.gradingVersion ?? null
  return state.gradingVersion
}

function remember(summary) {
  current().gradingVersion = summary.gradingVersion
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ scope: current().scope, summary }))
  } catch { /* Storing preview counts is optional. */ }
  return summary
}

export function readDashboard() {
  try {
    const saved = JSON.parse(localStorage.getItem(SNAPSHOT_KEY))
    if (saved?.scope === current().scope && Date.now() - saved.summary.updatedAt < 300_000 &&
        Number.isInteger(saved.summary.reviews) && (Number.isInteger(saved.summary.lessons) || saved.summary.lessons === null)) {
      return saved.summary
    }
  } catch { /* Discard bad or inaccessible previews. */ }
  return null
}

export function getSummary({ fresh = false } = {}) {
  const state = current()
  if (fresh) {
    state.requests.delete('summary')
    state.requests.delete('reviews')
    state.requests.delete('lessons')
  }
  const request = memo(state.requests, 'summary', 10_000, async () =>
    counts(await apiJson('/api/summary?defer_lessons=true', { timeoutMs: 60_000 })))
  return request.then(summary => {
    if (state === current() && state.requests.get('summary')?.promise === request) remember(summary)
    return summary
  })
}

export function getLevel({ fresh = false } = {}) {
  const { requests } = current()
  if (fresh) requests.delete('level')
  return memo(requests, 'level', 300_000, async () => {
    const { level } = await apiJson('/api/level')
    if (!Number.isInteger(level)) throw new Error('Level unavailable')
    return level
  })
}

function clearActivity() {
  const { requests } = current()
  for (const key of ['reviews', 'lessons', 'summary']) requests.delete(key)
  window.dispatchEvent(new Event('wk-study-updated'))
}

export function invalidateStudyData() {
  try { localStorage.removeItem(SNAPSHOT_KEY) } catch { /* storage optional */ }
  clearActivity()
}

export function invalidateStudyMaterial(subjectId) {
  current().subjects.delete(subjectId)
}

if (typeof window !== 'undefined') {
  window.addEventListener('wk-session-ended', () => { session = undefined })
  window.addEventListener('storage', event => {
    if (event.key === SNAPSHOT_KEY && !event.newValue) clearActivity()
  })
}

export function getAssignments(mode, { fresh = false, exclude = [] } = {}) {
  const { requests } = current()
  // A request excluding active cards belongs only to its originating quiz.
  // Returning to the dashboard must never pick up a partially filtered queue.
  if (fresh) requests.delete(mode)
  return memo(exclude.length ? new Map() : requests, mode, FRESH_MS, async () => {
    const extra = exclude.length ? '&exclude=' + exclude.join(',') : ''
    const rows = await apiJson(`/api/assignments?mode=${mode}${extra}`, { timeoutMs: 60_000 })
    if (!Array.isArray(rows)) throw new Error('Could not read assignments.')
    if (rows.some(row => !(mode === 'reviews' ? row.available_at : row.unlocked_at))) {
      throw new Error('The study server needs an update before it can safely sync this session.')
    }
    if (mode === 'reviews') {
      // Shuffle once, before prefetch, so the quiz opens on the warmed cards.
      for (let i = rows.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[rows[i], rows[j]] = [rows[j], rows[i]]
      }
    }
    return rows
  })
}

export async function prefetchSession(mode) {
  if (navigator.connection?.saveData || navigator.onLine === false) return
  const state = current()
  const request = getAssignments(mode)
  try {
    const rows = await request
    if (state === current() && state.requests.get(mode)?.promise === request) {
      await getSubjects(rows.slice(0, INITIAL_BATCH).map(row => row.subject_id))
    }
  } catch { /* Foreground requests retry and surface errors. */ }
}

// Only static fields are stored in IndexedDB. One record per subject replaces
// the previous snapshot, even when the session changes. Never block on storage.
let opening
function database() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open('wk-static-v2', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('subjects')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => { db.close(); opening = null }
        resolve(db)
      }
    })
  }
  return opening
}

// Refresh only subjects whose textbook stories changed in the scan audit.
const mnemonicRevision = 'kodansha-scan-2'
const revisedKanji = new Set('万上丙並丸之乙乱乳予争五亦亭代伊伺住何使依修俵傲儲充光克党具冬冶凡処刃別制刷刺前剖剣剤副割労劾勃勝匂包区午単博占即厄参受古句可台各合否呉呑呟周咳哀員唾喪営嘆嘩囚因困園土坂坑城基堀堕報場塁填塾壊壮売壷壺夏夜大太失奇好妖媛子字存宇守定実宣家寒察寧寸将尉局居届屋屏屑展峡巳巴希帥帰常幹幻幼幽廷弁式当形征律後得御微忍志恩恵悠惧惨感憲憶懐懸戦所手折択拉拍拘招拠拳捕授排採探提握搬携搾摂摘操支放敷方旅既日旦旬易星春昨是昼暖暦曜曽未朱材枕柄染柔栓根椎構橋武歳歴殉段殻毎氏民水江汰決沈況注津洪流浜浪涙清渇渋渓測港湧湯満溝溢滅漁漆漢漬潟潰濁無然爵片牛物牽狭猟率班現理環甲畑番疎疫瘍癒相県瞬石砂硬礼祈祉祖禅禍秀科租稚稲穂穴窓窪窯笑箱箸節簿粧糞糸紙素組経継続綴緑緩練縁縄繍繰美羨羽耐背能脈腸臨致臼興舌舵芸苑茨荷菌萎落葉葬蒸蓋蔑藻虎蛇蛋蝶衡表衰衷衿裏要覇覚誕課講識貞財貢責貴買貿賂賜跡路踪輸辛辻迭追送透逓途這通逮道遞遣遭遷選郷酸采重銀銭鋭録鍛阜限陪陵陸陽隊隷雄雛雪霞霧韓頁項頓頬頭顕願風食飲飾餌首駄駒鳥鶏')

async function readSubjects(ids, scope) {
  const db = await database()
  const store = db.transaction('subjects').objectStore('subjects')
  const hits = new Map()
  await Promise.all(ids.map(id => new Promise((resolve, reject) => {
    const request = store.get(id)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const saved = request.result
      const staleCourse = saved?.mnemonicRevision !== mnemonicRevision &&
        Array.from(saved?.data?.characters || '').some(k => revisedKanji.has(k))
      // Older snapshots used 励's tunnel story for 勧 and omitted 励 entirely.
      const missingMnemonic = ['綺', '勧', '励'].some(kanji =>
        saved?.data?.characters?.includes(kanji) &&
        !saved.data.kanji_mnemonics?.some(entry => entry.kanji === kanji &&
          (kanji !== '勧' || !entry.mnemonic?.includes('workers emerging'))))
      if (saved?.scope === scope && saved.expires > Date.now() &&
          saved.data?.subject_id === id && Array.isArray(saved.data.meanings) &&
          !staleCourse && !missingMnemonic) hits.set(id, saved.data)
      resolve()
    }
  })))
  return hits
}

async function writeSubjects(rows, scope) {
  const db = await database()
  const store = db.transaction('subjects', 'readwrite').objectStore('subjects')
  for (const { study_material, ...data } of rows) {
    store.put({ scope, data, mnemonicRevision, expires: Date.now() + 86_400_000 }, data.subject_id)
  }
}

async function loadSubjects(ids, state) {
  const hits = await Promise.race([
    readSubjects(ids, state.scope).catch(() => new Map()),
    new Promise(resolve => setTimeout(() => resolve(new Map()), 60)),
  ])
  if (current() !== state) throw new Error('Session changed')
  // An older backend simply ignores cached_ids and sends complete rows.
  const cached = hits.size ? `&cached_ids=${[...hits.keys()].join(',')}` : ''
  const rows = await apiJson(`/api/subjects/batch?ids=${ids.join(',')}${cached}`)
  if (current() !== state) throw new Error('Session changed')
  const byId = new Map()
  const updates = []
  for (const row of rows) {
    const id = row.subject_id
    if (Array.isArray(row.meanings)) updates.push(row)
    const merged = { ...hits.get(id), ...row }
    if (Array.isArray(merged.meanings)) byId.set(id, merged)
  }
  if (updates.length) writeSubjects(updates, state.scope).catch(() => {})
  return byId
}

export function getSubjects(ids) {
  const state = current()
  const { subjects } = state
  for (const [id, entry] of subjects) {
    if (entry.expires <= Date.now() || (entry.expires !== Infinity && subjects.size > 150)) {
      subjects.delete(id)
    }
  }
  const missing = [...new Set(ids)].filter(id => !subjects.has(id))
  if (missing.length) {
    const batch = loadSubjects(missing, state)
    for (const id of missing) {
      memo(subjects, id, FRESH_MS, async () => {
        const row = (await batch).get(id)
        if (!row) throw new Error('A study item was unavailable. Try again.')
        return row
      })
    }
  }
  return Promise.all(ids.map(id => subjects.get(id).promise))
}
