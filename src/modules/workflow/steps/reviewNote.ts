/** The line on the Report step when a reviewer sent the report back, with the reviewer's words. */
export function sentBackNote(status: string | null | undefined, comment: string | null | undefined, reviewerName: string | null | undefined): string {
  const who = reviewerName?.trim() || "The reviewer";
  const words = comment?.trim() ? `: \u201c${comment.trim()}\u201d` : "";
  if (status === "Changes Requested") return `${who} asked for changes${words}${words ? " " : ". "}Revise the report and submit it again.`;
  if (status === "Rejected") return `${who} rejected the report${words || "."}`;
  return "";
}
