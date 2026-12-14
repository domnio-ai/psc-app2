// Word and PDF export of a live report document: its stored HTML, split into its sections, goes
// through the app's existing DOCX and PDF builders (passed in by app.js, which owns them).
import { Window } from 'happy-dom'

const HAPPY_DOM_SETTINGS = {
  disableJavaScriptEvaluation: true,
  disableJavaScriptFileLoading: true,
  disableCSSFileLoading: true,
  disableIframePageLoading: true,
  disableComputedStyleRendering: true,
}

/**
 * The document's sections, in order, as `{ title, content, sectionId, templateKey }` (content is
 * the section's HTML without its title). HTML outside any section (none in a well-formed document) becomes an
 * untitled section, so nothing is left out of the export.
 */
export const reportSectionsOfHtml = (html) => {
  const window = new Window({ settings: HAPPY_DOM_SETTINGS })
  try {
    const body = window.document.body
    body.innerHTML = String(html ?? '')
    const sections = []
    let loose = ''
    const flushLoose = () => {
      if (loose.trim()) sections.push({ title: '', content: loose, heading: false })
      loose = ''
    }
    for (const node of Array.from(body.childNodes)) {
      if (node.nodeType === 1 && node.tagName === 'SECTION' && node.hasAttribute('data-report-section')) {
        flushLoose()
        const titleElement = Array.from(node.children).find((child) => child.hasAttribute('data-section-title'))
        const title = (titleElement?.textContent ?? '').replace(/\s+/g, ' ').trim()
        titleElement?.remove()
        sections.push({
          title,
          content: node.innerHTML,
          heading: Boolean(title),
          sectionId: node.getAttribute('data-section-id') || null,
          templateKey: node.getAttribute('data-template-key') || null,
        })
      } else {
        loose += node.nodeType === 1 ? node.outerHTML : node.nodeType === 3 ? node.textContent : ''
      }
    }
    flushLoose()
    return sections
  } finally {
    window.happyDOM.abort()
    window.happyDOM.close()
  }
}

/** A file name made of letters, digits and hyphens. */
export const exportFileName = (title, extension) =>
  `${String(title || 'report').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'report'}.${extension}`
