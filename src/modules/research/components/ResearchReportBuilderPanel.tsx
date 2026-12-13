import { type Dispatch, type SetStateAction } from "react";
import {
  api,
  type KnowledgeItem,
  type ResearchProject,
  type ResearchReportSection,
  type ResearchReportVersion,
  type ResearchRepositoryDocument,
  type ResearchSource,
} from "../../../api";
import FelixAdvicePanel from "../../../components/felix/FelixAdvicePanel";
import ResearchReferencePanel from "./ResearchReferencePanel";
import { confirmAction } from "../../../components/ConfirmAction";

type ResearchTemplateOption = {
  template_key: string;
  name: string;
  description: string;
  section_count: number;
};

type TeamReviewerOption = {
  id: string;
  name: string;
  role: string;
  enabled: boolean;
};

type Props = {
  token: string;
  selectedResearch: ResearchProject;
  researchReport: ResearchReportSection[];
  setResearchReport: Dispatch<SetStateAction<ResearchReportSection[]>>;
  researchReportVersions: ResearchReportVersion[];
  researchTab: string;
  selectedReportSection: ResearchReportSection | null;
  setSelectedReportSection: Dispatch<SetStateAction<ResearchReportSection | null>>;
  reportContent: string;
  setReportContent: Dispatch<SetStateAction<string>>;
  reportSaving: boolean;
  canReview: boolean;
  team: TeamReviewerOption[];
  reviewerOptions: { id: string; name: string; role: string }[];
  researchSources: ResearchSource[];
  researchRepositoryDocuments: ResearchRepositoryDocument[];
  knowledgeRows: KnowledgeItem[];
  researchSupportingDocumentIds: string[];
  setResearchSupportingDocumentIds: Dispatch<SetStateAction<string[]>>;
  researchTemplateLibrary: readonly ResearchTemplateOption[];
  researchTemplateDownloadId: string;
  setResearchTemplateDownloadId: Dispatch<SetStateAction<string>>;
  researchTemplateApplying: boolean;
  setResearchTemplateApplying: Dispatch<SetStateAction<boolean>>;
  researchReportPreviewOpen: boolean;
  setResearchReportPreviewOpen: Dispatch<SetStateAction<boolean>>;
  setResearchWorkspaceNotice: Dispatch<SetStateAction<string>>;
  saveResearchSectionDraft: (contentOverride?: string) => Promise<boolean | void>;
  saveResearchSectionStatus: (status: ResearchReportSection["status"]) => Promise<void> | void;
  renderSectionHtml: (value: string) => string;
  onOpenRepository: () => void;
  onOpenSectionEditor: (section?: ResearchReportSection) => void | Promise<void>;
  onOpenSectionReview: () => void;
  onGoToReview: () => void;
  onProceedToReview: () => void;
};

function wordCount(html: string) {
  const div = document.createElement("div");
  div.innerHTML = html || "";
  const text = (div.textContent || "").trim();
  return text ? text.split(/\s+/).length : 0;
}

export default function ResearchReportBuilderPanel({
  token,
  selectedResearch,
  researchReport,
  setResearchReport,
  researchReportVersions,
  researchTab,
  selectedReportSection,
  setSelectedReportSection,
  setReportContent,
  reviewerOptions,
  researchSources,
  researchRepositoryDocuments,
  knowledgeRows,
  researchSupportingDocumentIds,
  setResearchSupportingDocumentIds,
  researchTemplateLibrary,
  researchTemplateDownloadId,
  setResearchTemplateDownloadId,
  researchTemplateApplying,
  setResearchTemplateApplying,
  setResearchReportPreviewOpen,
  setResearchWorkspaceNotice,
  onOpenSectionEditor,
  onOpenSectionReview,
}: Props) {
  const draftedCount = researchReport.filter((section) => section.content.trim()).length;
  const readyCount = researchReport.filter((section) => section.status === "Ready for Review").length;
  const approvedCount = researchReport.filter((section) => section.status === "Approved").length;
  const totalWords = researchReport.reduce((sum, section) => sum + wordCount(section.content), 0);
  const estimatedPages = Math.max(1, Math.ceil(totalWords / 430));
  const hasDraftContent = draftedCount > 0;
  // Once the report is written in the Report Builder its sections are changed there, not by a template.
  const reportStarted = researchReport.some((section) => section.live);
  const latestVersion = researchReportVersions[0];
  const selectedReviewer = selectedReportSection?.reviewer_id
    ? reviewerOptions.find((item) => item.id === selectedReportSection.reviewer_id)
    : undefined;

  const selectSection = (section: ResearchReportSection) => {
    setSelectedReportSection(section);
    setReportContent(section.content || "");
  };

  return (
    <>
      <ResearchReferencePanel project={selectedResearch} stage="Report" />

      <section className="research-report-builder research-report-panel research-report-control-centre">
        <div className="report-builder-head">
          <div className="report-builder-intro">
            <p>REPORT CONTROL CENTRE</p>
            <h3>Research report</h3>
            <span>
              Monitor structure, progress, evidence and review readiness here. All report writing and formatting is completed in the governed REDESY Report Builder.
            </span>
          </div>

          <label className="research-builder-template-control">
            <span>Report template</span>
            <select
              value={researchTemplateDownloadId}
              disabled={researchTemplateApplying || reportStarted}
              title={reportStarted ? "The report is being written in the Report Builder. Add, rename or reorder its sections there." : undefined}
              onChange={async (event) => {
                const templateKey = event.target.value;
                setResearchTemplateDownloadId(templateKey);
                if (!templateKey) return;

                const template = researchTemplateLibrary.find(
                  (item) => item.template_key === templateKey,
                );
                if (!template) {
                  setResearchWorkspaceNotice("The selected research template could not be found.");
                  setResearchTemplateDownloadId("");
                  return;
                }

                if (
                  hasDraftContent &&
                  !(await confirmAction({ title: `Apply the “${template.name}” outline?`, message: "The report already has drafted content. The current outline is replaced; matching section content is kept where possible.", confirmLabel: "Apply outline", tone: "danger" }))
                ) {
                  setResearchTemplateDownloadId("");
                  return;
                }

                setResearchTemplateApplying(true);
                setResearchWorkspaceNotice(`Applying ${template.name} to the Report Outline...`);
                try {
                  const result = await api.applyResearchReportTemplate(token, selectedResearch.id, {
                    templateKey: template.template_key,
                    replaceExisting: hasDraftContent,
                  });
                  const refreshed = await api.researchReport(token, selectedResearch.id);
                  const nextSections = refreshed.length ? refreshed : result.sections;
                  setResearchReport(nextSections);
                  setSelectedReportSection(nextSections[0] || null);
                  setReportContent(nextSections[0]?.content || "");
                  setResearchWorkspaceNotice(
                    `${result.template.name} applied. The Report Outline now has ${nextSections.length} section${nextSections.length === 1 ? "" : "s"}.`,
                  );
                  if (!researchReport.length && nextSections[0]) {
                    await onOpenSectionEditor(nextSections[0]);
                  }
                } catch (error) {
                  setResearchWorkspaceNotice(
                    error instanceof Error ? error.message : "The report template could not be applied.",
                  );
                } finally {
                  setResearchTemplateApplying(false);
                  setResearchTemplateDownloadId("");
                }
              }}
            >
              <option value="">
                {researchTemplateApplying ? "Applying template..." : "Choose template"}
              </option>
              {researchTemplateLibrary.map((template) => (
                <option key={template.template_key} value={template.template_key}>
                  {template.name}
                </option>
              ))}
            </select>
            <small>{reportStarted ? "Set when the report was started. Change sections in the Report Builder." : `${researchTemplateLibrary.length} governed report structures`}</small>
          </label>
        </div>

        <div className="research-report-readiness">
          <span><small>Sections drafted</small><strong>{draftedCount}/{researchReport.length}</strong></span>
          <span><small>Ready for review</small><strong>{readyCount}</strong></span>
          <span><small>Approved sections</small><strong>{approvedCount}</strong></span>
          <span><small>Controlled evidence</small><strong>{researchSources.length + researchRepositoryDocuments.length}</strong></span>
          <span><small>Estimated pages</small><strong>{estimatedPages}</strong></span>
          <span><small>Latest version</small><strong>{latestVersion?.status || "Draft"}</strong></span>
        </div>

        <div className="research-report-control-actions">
          <button
            type="button"
            className="research-report-preview-action"
            onClick={() => setResearchReportPreviewOpen(true)}
            disabled={!hasDraftContent}
            title={!hasDraftContent ? "Draft at least one section to preview the complete report." : "Preview the complete saved report"}
          >
            Preview complete report
          </button>
        </div>

        {/* The report's sections as one list: each row says what state it is in and opens it. */}
        <section className="research-outline" aria-labelledby="research-outline-title">
          <header>
            <h4 id="research-outline-title">Report outline</h4>
            <span>{researchReport.length} section{researchReport.length === 1 ? "" : "s"} · {draftedCount} written · about {estimatedPages} page{estimatedPages === 1 ? "" : "s"}</span>
          </header>
          {researchReport.length ? (
            <ol>
              {researchReport.map((section) => {
                const words = wordCount(section.content);
                const approved = section.status === "Approved";
                const untitled = !section.title.trim() || section.title === "Untitled section";
                return (
                  <li key={section.id} className={`research-outline-row status-${section.status.toLowerCase().replace(/\s+/g, "-")}`}>
                    <span className="research-outline-number" aria-hidden="true">{String(section.section_order).padStart(2, "0")}</span>
                    <span className="research-outline-text">
                      <strong className={untitled ? "untitled" : undefined}>{untitled ? "Untitled section" : section.title}</strong>
                      <small>
                        {words ? `${words} word${words === 1 ? "" : "s"}` : "Nothing written yet"}
                        {section.owner_name ? ` · ${section.owner_name}` : ""}
                        {untitled ? " · give it a title in the Report Builder" : ""}
                      </small>
                    </span>
                    <span className="research-outline-status">{section.status}</span>
                    <button
                      type="button"
                      onClick={() => {
                        selectSection(section);
                        if (approved) onOpenSectionReview();
                        else void onOpenSectionEditor(section);
                      }}
                      aria-label={`${approved ? "Read" : "Open"} ${untitled ? "the untitled section" : section.title} in the Report Builder`}
                    >
                      {approved ? "Read" : words ? "Continue" : "Write"}
                    </button>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="research-outline-empty">No sections yet. Choose a report template above to start the outline.</p>
          )}
        </section>

        <details className="research-supporting-documents">
          <summary>
            <span><strong>Supporting documents</strong><small>Controlled Repository documents attached to the report.</small></span>
            <b>{researchSupportingDocumentIds.length}</b>
          </summary>
          <div>
            {knowledgeRows
              .filter((item) => researchRepositoryDocuments.some((linked) => linked.id === item.id))
              .map((item) => (
                <label key={item.id}>
                  <input
                    type="checkbox"
                    checked={researchSupportingDocumentIds.includes(item.id)}
                    onChange={(event) =>
                      setResearchSupportingDocumentIds(
                        event.target.checked
                          ? [...researchSupportingDocumentIds, item.id]
                          : researchSupportingDocumentIds.filter((id) => id !== item.id),
                      )
                    }
                  />
                  <span><strong>{item.title}</strong><small>{item.category} · {item.status} · v{item.latest_version}</small></span>
                </label>
              ))}
            {!researchRepositoryDocuments.length && <p>No linked Repository evidence is available. Add evidence from Evidence first.</p>}
          </div>
        </details>

        {researchTab === "Report" && (
          <details className="research-report-felix-advice">
            <summary><span>Professor Felix Advice</span><small>Optional research-quality guidance</small></summary>
            <div>
              <FelixAdvicePanel
                token={token}
                contextType="Report"
                compact
                entry={{
                  title: `${selectedResearch.title} — Research Report`,
                  status: latestVersion?.status || "Draft",
                  reviewer_id: latestVersion?.reviewer_id || selectedResearch.reviewers[0]?.reviewer_id || null,
                  section_count: researchReport.length,
                  completed_sections: draftedCount,
                  approved_sections: approvedCount,
                  evidence_count: researchSources.length + researchRepositoryDocuments.length,
                }}
              />
            </div>
          </details>
        )}
      </section>
    </>
  );
}
