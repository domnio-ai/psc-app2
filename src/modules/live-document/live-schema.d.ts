// Types for the report document schema shared with the backend (plain ESM under
// backend/src/live-documents/schema, imported through the `@live-schema` Vite alias).
declare module "@live-schema/extensions.js" {
  import type { Extensions, Node } from "@tiptap/core";

  export const reportExtensions: (options?: { collaboration?: boolean }) => Extensions;
  export const isAllowedImageSrc: (src: unknown) => boolean;
  export const isAllowedLinkUri: (uri: unknown) => boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export const ReportImage: Node<any, any>;
}

declare module "@live-schema/report-section.js" {
  import type { JSONContent } from "@tiptap/core";

  export const ensureSectionIds: (json: JSONContent) => JSONContent;
}
