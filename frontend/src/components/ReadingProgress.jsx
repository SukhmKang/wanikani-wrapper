import { useMemo, useState } from 'react'
import { number, percent, projection } from '../utils/stats.js'

function Curve({ series, level, ratio }) {
  const x = n => n * 10
  const y = n => 180 * (1 - n)
  const path = series.map((value, i) => x(i) + ',' + y(value)).join(' ')
  return (
    <svg viewBox="-4 -8 608 196" className="w-full mt-3" aria-hidden="true">
      <defs>
        <linearGradient id="chartFill" x2="0" y2="1">
          <stop stopColor="#c084fc" stopOpacity=".32" /><stop offset="1" stopColor="#c084fc" stopOpacity=".01" />
        </linearGradient>
      </defs>
      {[0, .25, .5, .75, 1].map(progress =>
        <path key={progress} d={'M0 ' + y(progress) + 'h600'} stroke="#475569" strokeWidth="1" />)}
      <polygon points={path + ' 600,180 0,180'} fill="url(#chartFill)" />
      <polyline points={path} stroke="#c084fc" strokeWidth="4" strokeLinejoin="round" fill="none" />
      <path d={'M0 ' + y(ratio) + 'h600'} stroke="#f9a8d4" strokeWidth="2.5" strokeDasharray="6 5" />
      <path d={'M' + x(level) + ' 180V' + y(series[level])} stroke="white" opacity=".55" strokeWidth="2" />
      <circle cx={x(level)} cy={y(series[level])} r="6" stroke="white" strokeWidth="3" fill="#a855f7" />
    </svg>
  )
}

export default function ReadingProgress({ stats, currentLevel }) {
  const groups = useMemo(() => [stats.novels, ...stats.library], [stats])
  const [selected, setSelected] = useState(0)
  const [level, setLevel] = useState(Math.min(60, currentLevel + 5))
  const series = useMemo(() => groups.map(projection), [groups])
  const group = groups[selected]
  return (
    <>
      <h2 className="text-xl font-bold">Reading coverage</h2>
      <p className="mt-2 text-sm text-gray-400">Compare the kanji you know today with every kanji taught through a WaniKani level.</p>
      <div className="mt-4 p-4 sm:p-6 rounded-2xl bg-gray-800 border border-gray-700">
        <select aria-label="Reading source" value={selected} onChange={e => setSelected(Number(e.target.value))}
          className="w-full sm:w-auto max-w-full min-h-11 px-3 rounded-xl border border-gray-600 bg-gray-900 text-base">
          {groups.map((g, i) => <option key={g.title} value={i}>{g.title}</option>)}
        </select>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <div>
            <p className="text-sm text-gray-300">Now</p>
            <p className="text-3xl font-bold text-pink-300 tabular-nums">{percent(group.ratio)}</p>
          </div>
          <div className="text-right">
            <p className="text-sm text-gray-300">Through level {level}</p>
            <p className="text-3xl font-bold text-purple-300 tabular-nums">{percent(series[selected][level])}</p>
          </div>
        </div>
        <Curve series={series[selected]} level={level} ratio={group.ratio} />
        <input type="range" aria-label="Project through level" min="1" max="60" value={level}
          className="w-full h-8 accent-purple-400 cursor-pointer block" onChange={e => setLevel(Number(e.target.value))} />
        <div className="flex justify-between text-gray-400 text-xs">
          <span>Level 1</span><span>Level 30</span><span>Level 60</span>
        </div>
        <p className="mt-5 text-gray-300 text-sm">
          You cover {number(group.hits)} of {number(group.total)} kanji appearances. WaniKani covers {percent(series[selected][60])} by level 60.
        </p>
      </div>
      <table className="w-full my-5 text-sm text-right tabular-nums">
        <thead className="text-gray-400">
          <tr><th className="py-3 text-left font-medium">Source</th><th className="font-medium">Now</th><th className="font-medium">Lv {level}</th></tr>
        </thead>
        <tbody className="divide-y divide-gray-700/80">
          {groups.map((g, i) => (
            <tr key={g.title}>
              <th scope="row" className="text-left font-medium">
                <button className={'py-3 pr-2 text-left hover:underline ' + (i === selected ? 'text-white font-bold' : 'text-gray-300')}
                  aria-pressed={selected === i} onClick={() => { setSelected(i); window.scrollTo(0, 0) }}>{g.title}</button>
              </th>
              <td className="text-pink-300 pl-2">{percent(g.ratio)}</td>
              <td className="text-purple-300 pl-2">{percent(series[i][level])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
