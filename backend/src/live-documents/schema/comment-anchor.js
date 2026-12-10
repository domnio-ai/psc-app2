// Marks the text a review comment points at. Browser-safe.
import { Mark } from '@tiptap/core'

export const CommentAnchor = Mark.create({
  name: 'commentAnchor',
  inclusive: false,
  // Comments may overlap, so anchors with different ids can share text.
  excludes: '',

  addAttributes() {
    return {
      commentId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-comment-id'),
        renderHTML: (attributes) => ({ 'data-comment-id': attributes.commentId }),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-comment-id]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0]
  },
})
