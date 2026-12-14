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

declare module "@live-schema/text-style.js" {
  export const FONT_FAMILIES: { name: string; css: string }[];
  export const TEXT_COLOURS: { name: string; hex: string }[];
  export const HIGHLIGHT_COLOURS: { name: string; hex: string }[];
}

declare module "@live-schema/report-section.js" {
  import type { JSONContent } from "@tiptap/core";

  export const ensureSectionIds: (json: JSONContent) => JSONContent;
}

declare module "@live-schema/template-mapping.js" {
  import type { JSONContent } from "@tiptap/core";

  export type TemplateSection = { key: string | null; title: string };
  export type CurrentSection = { sectionId: string; title: string; templateKey: string | null };
  export type MappingRow = { sectionId: string; title: string; targetKey: string | null };

  export const NOT_PLACED_TITLE: string;
  export const proposeTemplateMapping: (current: CurrentSection[], templateSections: TemplateSection[]) => MappingRow[];
  export const applyTemplateMapping: (doc: JSONContent, mapping: MappingRow[], target: TemplateSection[]) => JSONContent;
}
