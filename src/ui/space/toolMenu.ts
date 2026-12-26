import { glyph } from '../icons'

function utility(key: string, icon: string, label: string) {
  return `<button data-act="${key}">${glyph(icon, 18)}${label}</button>`
}

/** Observation and operations on the picked object only. New construction
 * always starts from the main catalogue, regardless of what is underfoot. */
export function toolMenu(opts: { panel: boolean; creative: boolean; cover: boolean; reveal: boolean }) {
  return `<div class="z-utility">
    ${opts.panel ? utility('panel', 'panel', '改装接口') + utility('remove', 'trash', '拆除此面') : ''}
    ${utility('section', 'section', '剖面')}
    ${utility('probe', 'observe', '检查')}
    ${opts.cover ? utility('reveal', 'ghost', opts.reveal ? '还原' : '揭顶') : ''}
    ${opts.creative ? utility('pour', 'pour', '投料') : ''}
  </div>`
}
