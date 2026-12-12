// Font size on a run of text: <span style="font-size: 12pt">. Sizes are whole points in a fixed
// range so the HTML sanitizer, exports and the editor agree on what can appear.
import { Mark } from '@tiptap/core'

export const FONT_SIZES_PT = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32]
const MIN_PT = 6
const MAX_PT = 72

/** "12pt" / "16px" / "1.2em" -> whole points within range, or null. */
export const normaliseFontSize = (value) => {
  const match = String(value ?? '').trim().match(/^(\d+(?:\.\d+)?)(pt|px)$/i)
  if (!match) return null
  const points = match[2].toLowerCase() === 'px' ? Number(match[1]) * 0.75 : Number(match[1])
  const rounded = Math.round(points)
  return rounded >= MIN_PT && rounded <= MAX_PT ? rounded : null
}

export const FontSize = Mark.create({
  name: 'fontSize',
  addAttributes() {
    return {
      size: {
        default: null,
        parseHTML: (element) => normaliseFontSize(element.style.fontSize),
        renderHTML: (attributes) => (attributes.size ? { style: `font-size: ${attributes.size}pt` } : {}),
      },
    }
  },
  parseHTML() {
    return [{ tag: 'span', consuming: false, getAttrs: (element) => (normaliseFontSize(element.style.fontSize) ? null : false) }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0]
  },
  addCommands() {
    return {
      setFontSize: (size) => ({ commands }) => {
        const points = normaliseFontSize(`${size}pt`)
        return points ? commands.setMark(this.name, { size: points }) : commands.unsetMark(this.name)
      },
      unsetFontSize: () => ({ commands }) => commands.unsetMark(this.name),
    }
  },
})
