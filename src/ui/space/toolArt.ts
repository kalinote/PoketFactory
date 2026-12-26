import type { Action } from './state'

// Small terrain cutaways share the same projection and light source.
const soil = `
  <path fill="#78472f" d="M5 24l27 12 27-12v13L32 49 5 37Z"/>
  <path fill="#b67649" d="M5 24l27 12v13L5 37Z"/>
  <path fill="#e5a765" d="M10 32l6 3v3l-6-3zm12 9 5 2v2l-5-2z"/>
  <path fill="#503329" d="M38 40l7-3v3l-7 3zm11-5 5-2v2l-5 2z"/>
  <path fill="#507848" d="M5 22l27 12 27-12v6L32 40 5 28Z"/>
  <path fill="#84ad50" d="M5 22l27 12v6L5 28Z"/>
  <path fill="#add468" d="M5 22l27-12 27 12-27 12Z"/>
  <path fill="#d2e984" d="M9 22l9-4 4 2-9 4zm34-3 6 3-4 2-6-3Z"/>`
const pit = `
  <path fill="#623f31" d="M15 22l17-8 17 8-17 8Z"/>
  <path fill="#936345" d="M32 14v9l8 3 9-4Z"/>
  <path fill="#332834" d="M23 26l9-4 9 4-9 4Z"/>`
const down = '<path stroke="#52321d" stroke-width="2" fill="#ffcf56" d="M28 2h8v11h7L32 25 21 13h7Z"/>'
const deck = `
  <path fill="#34485b" d="M4 30l28 12 28-12v6L32 48 4 36Z"/>
  <path fill="#7295a7" d="M4 30l28 12v6L4 36Z"/>
  <path fill="#abcad4" stroke="#e3f4f5" d="M4 30l28-12 28 12-28 12Z"/>
  <path fill="none" stroke="#557487" stroke-width="1.5" d="M18 24l28 12M18 36l28-12"/>`
const wall = `
  <path fill="#567487" d="M9 29V10l22 9v20Z"/>
  <path fill="#344e60" d="M31 19l5-2v19l-5 3Z"/>
  <path fill="#c7e4eb" d="M9 10l5-2 22 9-5 2Z"/>
  <path fill="#94b3be" d="M11 13l17 7v15l-17-7Z"/>
  <path fill="#ffd276" d="M11 13l17 7v4l-17-7Z"/>
  <path stroke="#456176" stroke-width="2" d="M19 16v16M13 25v2m12 3v2"/>`
const scenes: Record<Exclude<Action, 'pour'>, string> = {
  dig: soil + pit + down,
  grade:
    soil +
    `
    <path fill="#73472f" d="M7 21V11l15-6 16 7v11l-16 5Z"/>
    <path fill="#c48651" d="M7 11l15 7v10L7 21Z"/>
    <path fill="#c9e579" d="M7 11l15-6 16 7-16 6Z"/>
    <path stroke="#283d3e" stroke-width="4" d="M6 28h51"/>
    <path stroke="#ffde78" stroke-dasharray="6 3" stroke-width="2.5" d="M6 28h51"/>
    <path stroke="#392d26" stroke-width="3" d="M43 3v25"/>
    <path fill="#ff9258" d="M44 3l15 5-15 6Z"/>`,
  fill:
    soil +
    `
    <path fill="#895036" d="M16 22V12l16-7 16 7v10l-16 7Z"/>
    <path fill="#cb844c" d="M16 12l16 7v10l-16-7Z"/>
    <path fill="#d5a262" d="M16 12l16-7 16 7-16 7Z"/>
    <path stroke="#244736" stroke-width="2" fill="#9affbe" d="M43 3h7v6h6v7h-6v6h-7v-6h-6V9h6Z"/>`,
  dredge:
    soil +
    pit +
    '<path fill="#309fd8" d="M5 22l27-12 27 12-27 12Z"/><path stroke="#a9f6ff" stroke-width="2" d="M12 22h8m20 1h10m-24 6h9"/>' +
    down,
  tunnel:
    soil +
    '<path fill="#422d26" d="M10 39V23l7-2 10 8v17Z"/><path fill="none" stroke="#f5bf72" stroke-width="3" d="M10 39V22l17 7v17M10 28l7-3m10 9-6-7"/>',
  floor: deck,
  wall: deck + wall,
  rim:
    deck +
    `
    <path fill="#65899d" d="M5 17L32 5l27 12v16L32 21 5 33Z"/>
    <path fill="#314b62" d="M32 5l27 12v16L32 21Z"/>
    <path fill="#91b6c5" d="M5 17l27 12 27-12v16L32 45 5 33Z"/>
    <path fill="#507187" d="M32 29l27-12v16L32 45Z"/>
    <path fill="none" stroke="#f9d284" stroke-width="3" d="M5 17L32 5l27 12-27 12Z"/>`,
  roof:
    deck +
    wall +
    `
    <path fill="#8a4634" d="M4 14L32 26 60 14v5L32 31 4 19Z"/>
    <path fill="#ed8050" stroke="#ffbc7e" d="M4 14L32 2l28 12-28 12Z"/>
    <path stroke="#a74c34" stroke-width="2" d="M11 11l28 12M18 8l28 12M25 5l28 12"/>`,
  post:
    deck +
    `
    <path stroke="#ffc65b" stroke-width="4" d="M22 11v22m20-22v22M17 8h30"/>
    <path stroke="#fff0bc" stroke-width="2.5" d="M22 12l20 19M42 12 22 31"/>
    <path fill="#80a3b3" d="M14 3h36v7H14Z"/><path stroke="#324f65" stroke-width="3" d="M14 10h36M16 34h12m8 0h12"/>`,
  panel:
    deck +
    wall +
    '<circle cx="35" cy="25" r="11" fill="#314c5e" stroke="#d3e5ec" stroke-width="3"/><circle cx="35" cy="25" r="6" fill="#50d7db"/>',
  remove:
    deck +
    wall +
    '<path stroke="#592c2b" stroke-width="10" d="M34 11l17 17m0-17L34 28"/><path stroke="#ff8d71" stroke-width="6" d="M34 11l17 17m0-17L34 28"/>',
}

export function toolArt(key: keyof typeof scenes) {
  return `<svg viewBox="0 0 64 52" aria-hidden="true" stroke-linejoin="round">${scenes[key]}</svg>`
}
