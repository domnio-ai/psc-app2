// The one extension list for report documents, used by the browser editor and the server.
// Browser-safe: no Node-only imports in this folder.
import { StarterKit } from '@tiptap/starter-kit'
import { TableKit } from '@tiptap/extension-table'
import { Image } from '@tiptap/extension-image'
import { TextAlign } from '@tiptap/extension-text-align'
import { UniqueID } from '@tiptap/extension-unique-id'
import { ReportDocument, ReportSection, SectionTitle } from './report-section.js'
import { CommentAnchor } from './comment-anchor.js'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const ASSET_SRC = new RegExp(`^/api/documents/${UUID}/assets/${UUID}$`, 'i')

/** Images come only from uploaded document assets or https URLs (never data: or other schemes). */
export const isAllowedImageSrc = (src) => {
  if (typeof src !== 'string') return false
  if (ASSET_SRC.test(src)) return true
  try {
    return new URL(src).protocol === 'https:'
  } catch {
    return false
  }
}

export const ReportImage = Image.extend({
  addAttributes() {
    const attributes = this.parent?.() ?? {}
    return {
      ...attributes,
      src: {
        ...attributes.src,
        default: null,
        renderHTML: (attrs) => (isAllowedImageSrc(attrs.src) ? { src: attrs.src } : {}),
      },
    }
  },

  parseHTML() {
    // Disallowed sources are dropped at parse time, so they never enter the document JSON.
    return [{ tag: 'img[src]', getAttrs: (element) => (isAllowedImageSrc(element.getAttribute('src')) ? null : false) }]
  },
})

/**
 * @param {{ collaboration?: boolean }} [options] collaboration: the browser adds the
 *   Collaboration extension, which brings its own history, so undoRedo is turned off.
 */
export const reportExtensions = ({ collaboration = false } = {}) => [
  ReportDocument,
  StarterKit.configure({
    document: false,
    // TrailingNode would append a paragraph to the document, outside any section.
    trailingNode: false,
    ...(collaboration ? { undoRedo: false } : {}),
    link: {
      protocols: ['http', 'https', 'mailto'],
      openOnClick: false,
      // Matches the rel the HTML sanitiser writes, so rendered links parse back unchanged.
      HTMLAttributes: { rel: 'noopener noreferrer' },
    },
  }),
  TableKit,
  ReportImage,
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  UniqueID.configure({ types: ['reportSection'], attributeName: 'sectionId' }),
  ReportSection,
  SectionTitle,
  CommentAnchor,
]
