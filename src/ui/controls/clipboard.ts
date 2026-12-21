import { showToast } from '@/ui/hud'

export function fallbackCopy(text: string) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  try {
    document.execCommand('copy')
    showToast('已复制种子：' + text)
  } catch {
    showToast('种子：' + text)
  }
  document.body.removeChild(ta)
}
