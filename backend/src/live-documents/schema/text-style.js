// Word-style text formatting on a run of text: font, text colour, highlight, superscript and
// subscript. Each takes values from a fixed list, so the HTML sanitizer, exports and the editor
// agree on what can appear. Browser-safe: no Node-only imports.
import { Mark } from '@tiptap/core'

/** Fonts offered in the editor, each with fallbacks for computers that lack it. */
export const FONT_FAMILIES = [
  { name: 'Calibri', css: 'Calibri, Carlito, Arial, sans-serif' },
  { name: 'Arial', css: 'Arial, Helvetica, sans-serif' },
  { name: 'Times New Roman', css: '"Times New Roman", Times, serif' },
  { name: 'Georgia', css: 'Georgia, serif' },
  { name: 'Cambria', css: 'Cambria, Caladea, Georgia, serif' },
  { name: 'Garamond', css: 'Garamond, "EB Garamond", Georgia, serif' },
  { name: 'Verdana', css: 'Verdana, Geneva, sans-serif' },
  { name: 'Tahoma', css: 'Tahoma, Verdana, sans-serif' },
  { name: 'Trebuchet MS', css: '"Trebuchet MS", Helvetica, sans-serif' },
  { name: 'Century Gothic', css: '"Century Gothic", "URW Gothic", Arial, sans-serif' },
  { name: 'Courier New', css: '"Courier New", Courier, monospace' },
]

/** Text colours: Word's standard row plus the Commission's navy and gold. */
export const TEXT_COLOURS = [
  { name: 'Black', hex: '#000000' }, { name: 'Dark grey', hex: '#595959' }, { name: 'Navy', hex: '#10365F' },
  { name: 'Blue', hex: '#0070C0' }, { name: 'Dark red', hex: '#C00000' }, { name: 'Red', hex: '#FF0000' },
  { name: 'Orange', hex: '#ED7D31' }, { name: 'Gold', hex: '#B8860B' }, { name: 'Green', hex: '#00B050' },
  { name: 'Dark green', hex: '#375623' }, { name: 'Purple', hex: '#7030A0' }, { name: 'Teal', hex: '#00808C' },
]

/** Highlighter colours, as in Word. */
export const HIGHLIGHT_COLOURS = [
  { name: 'Yellow', hex: '#FFFF00' }, { name: 'Bright green', hex: '#00FF00' }, { name: 'Turquoise', hex: '#00FFFF' },
  { name: 'Pink', hex: '#FF66CC' }, { name: 'Light orange', hex: '#FFC000' }, { name: 'Light grey', hex: '#D9D9D9' },
]

const fontNameOf = (value) => {
  const first = String(value ?? '').split(',')[0].replace(/["']/g, '').trim().toLowerCase()
  return FONT_FAMILIES.find((font) => font.name.toLowerCase() === first) || null
}

const hexOf = (value, list) => {
  const raw = String(value ?? '').trim()
  let hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1]
  if (!hex) {
    // Browsers report a style colour as rgb(r, g, b).
    const rgb = raw.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i)
    if (rgb) hex = rgb.slice(1, 4).map((part) => Number(part).toString(16).padStart(2, '0')).join('')
  }
  if (!hex) return null
  if (hex.length === 3) hex = [...hex].map((digit) => digit + digit).join('')
  const upper = `#${hex.toUpperCase()}`
  return list.some((colour) => colour.hex === upper) ? upper : null
}

export const normaliseFontFamily = (value) => fontNameOf(value)?.name ?? null
export const normaliseTextColour = (value) => hexOf(value, TEXT_COLOURS)
export const normaliseHighlight = (value) => hexOf(value, HIGHLIGHT_COLOURS)

/** A mark that puts one style property on a span, limited to a fixed list of values. */
const styleMark = ({ name, attribute, property, normalise, toCss = (value) => value, command }) => Mark.create({
  name,
  addAttributes() {
    return {
      [attribute]: {
        default: null,
        parseHTML: (element) => normalise(element.style.getPropertyValue(property)),
        renderHTML: (attributes) => (attributes[attribute] ? { style: `${property}: ${toCss(attributes[attribute])}` } : {}),
      },
    }
  },
  parseHTML() {
    // Not consuming: a pasted span may carry several styles, and each mark takes its own.
    return [{ tag: 'span', consuming: false, getAttrs: (element) => (normalise(element.style.getPropertyValue(property)) ? null : false) }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0]
  },
  addCommands() {
    return {
      [`set${command}`]: (value) => ({ commands }) => {
        const valid = normalise(value)
        return valid ? commands.setMark(this.name, { [attribute]: valid }) : commands.unsetMark(this.name)
      },
      [`unset${command}`]: () => ({ commands }) => commands.unsetMark(this.name),
    }
  },
})

export const FontFamily = styleMark({
  name: 'fontFamily', attribute: 'family', property: 'font-family', command: 'FontFamily',
  normalise: normaliseFontFamily, toCss: (name) => fontNameOf(name)?.css ?? name,
})

export const TextColour = styleMark({
  name: 'textColour', attribute: 'colour', property: 'color', command: 'TextColour', normalise: normaliseTextColour,
})

export const Highlight = styleMark({
  name: 'highlight', attribute: 'colour', property: 'background-color', command: 'Highlight', normalise: normaliseHighlight,
})

export const Superscript = Mark.create({
  name: 'superscript',
  excludes: 'subscript',
  parseHTML: () => [{ tag: 'sup' }],
  renderHTML: () => ['sup', 0],
})

export const Subscript = Mark.create({
  name: 'subscript',
  excludes: 'superscript',
  parseHTML: () => [{ tag: 'sub' }],
  renderHTML: () => ['sub', 0],
})
