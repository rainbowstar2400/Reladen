'use client'
import { useEffect, useState } from 'react'
import { DAY_ROLLOVERS, DEFAULT_DAY_ROLLOVER, type DayRollover } from '@repo/shared/logic/day-rollover'

type ThemeMode = 'light'|'dark'|'system'
type FontSize = 'small'|'medium'|'large'
type Settings = {
  theme: ThemeMode
  fontSize: FontSize
  reduceMotion: boolean
  dayRollover: DayRollover
  syncEnabled: boolean
  contactUrl?: string
}
const KEY = 'reladen:settings:v1'
const DEF: Settings = {
  theme:'system', fontSize:'medium', reduceMotion:false,
  dayRollover:DEFAULT_DAY_ROLLOVER, syncEnabled:true,
}

/** 画面の外（スケジューラーなど）から「1日の区切り」を読む */
export function readDayRollover(): DayRollover {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '{}')?.dayRollover
    return DAY_ROLLOVERS.find((x) => x === value) ?? DEFAULT_DAY_ROLLOVER
  } catch {
    return DEFAULT_DAY_ROLLOVER
  }
}

export function useSettings(){
  const [s, setS] = useState<Settings>(DEF)
  useEffect(() => {
    try { const raw = localStorage.getItem(KEY); if(raw) setS({ ...DEF, ...JSON.parse(raw) }) } catch {}
  }, [])
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch {} }, [s])

  // apply: font scale
  useEffect(() => {
    const scale = s.fontSize==='small'?0.95 : s.fontSize==='large'?1.10 : 1
    document.documentElement.style.setProperty('--app-font-scale', String(scale))
  }, [s.fontSize])

  return { s, setS }
}
