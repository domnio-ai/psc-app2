import { whyDisabled } from "../../../components/whyDisabled";
import { api } from "../../../api";
import ReportVersionCompare from "../../report-editor/ReportVersionCompare";
import ReportCommentsPanel from "../../report-editor/ReportCommentsPanel";
import ReferencesDialog from "../../report-editor/ReferencesDialog";
import { useEffect, useRef, useState, lazy, Suspense } from "react";
import { createPortal } from "react-dom";

import type { ReportEditorHandle } from "../../live-document/reportEditorAdapter";
import { normalizeReportHtml, sanitizeReportHtmlForEditor } from "../../report-editor/reportHtml";
import {
  markSelectedReportImage,
  prepareReportImage,
} from "../../report-editor/reportImageProcessing";
import "../../report-builder/styles/report-builder.css";
import "../../report-builder/styles/report-builder-command-layout.css";
import TaskReportReviewerPicker from "../../tasks/TaskReportReviewerPicker";
import { taskReportTemplatePreferenceKey } from "../../tasks/taskReportDraftWorkflow";
import "../../tasks/task-report-workspace.css";
import "./assignment-report-workspace.css";
import "../../report-builder/styles/doc-editor-frame.css";
import "../../report-builder/styles/report-page-outline.css";
import type { LiveDocumentEditorHandle, LiveDocumentFormats, LiveDocumentPeer, LiveDocumentSection, LiveDocumentUser } from "../../live-document/LiveDocumentEditor";
import { statusTone, type LiveDocumentStatus } from "../../live-document/ConnectionStatus";
import { userColour } from "../../live-document/userColour";
import { reportEditorAdapter } from "../../live-document/reportEditorAdapter";
import { exportDocument } from "../../live-document/liveDocumentApi";
import { LockedNotice, confirmAction } from "../../../components/ConfirmAction";
// Task reports on the live collaborative editor (modules/live-document): loaded only when used.
const LiveDocumentEditor = lazy(() => import("../../live-document/LiveDocumentEditor"));
import DocumentControl from "../../live-document/DocumentControl";
import MemoHeading, { type MemoHeadingFields } from "../../memos/MemoHeading";
import { FONT_FAMILIES, HIGHLIGHT_COLOURS, TEXT_COLOURS } from "@live-schema/text-style.js";
const TemplateChangeDialog = lazy(() => import("../../live-document/TemplateChangeDialog"));
const VersionHistoryPanel = lazy(() => import("../../live-document/VersionHistoryPanel"));
const WORKSPACE_SIZE_KEY = "app2-report-workspace-maximized";

const cleanKnownMojibake = (value: string) =>
  value
    .replaceAll("\u00e2\u20ac\u201d", "\u2014")
    .replaceAll("\u00e2\u20ac\u201c", "\u2013")
    .replaceAll("\u00e2\u20ac\u02dc", "\u2018")
    .replaceAll("\u00e2\u20ac\u2122", "\u2019")
    .replaceAll("\u00e2\u20ac\u0153", "\u201c")
    .replaceAll("\u00c2\u00a0", " ")
    .replaceAll("\u00c2 ", " ");


/** Someone on a report: its owner, their manager, the reviewer, an assignment member. */
/** The editor's menus: the menu bar under the title, and the toolbar's table menu. */
type DocMenu = "table" | "file" | "edit" | "view" | "insert" | "format" | "tools";
type DocMenuItem = { label: string; hint?: string; disabled?: string | false; pressed?: boolean; run: () => void } | "divider";

export type ReportPerson = { id: string; name: string; role: string };

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("") || "?";

const TABLE_COMMANDS: [string, string][] = [
  ["insertTable", "Insert table"],
  ["addRowAfter", "Add row below"],
  ["deleteRow", "Delete row"],
  ["addColumnAfter", "Add column right"],
  ["deleteColumn", "Delete column"],
  ["toggleHeaderRow", "Header row on/off"],
  ["mergeCells", "Merge cells"],
  ["splitCell", "Split cell"],
  ["deleteTable", "Delete table"],
];

/** A report kept as a live document: everyone's edits sync and are stored by the collab service. */
export type WorkspaceLiveDocument = {
  documentId: string;
  token: string;
  user: LiveDocumentUser;
  templateId: string | null;
  /** The template's look (body font, heading and accent colours), applied to the page. */
  templateStyle?: { fontFamily?: string; headingColour?: string; accentColour?: string };
  /** Report owner or authorised manager and not locked: change template, restore a version. */
  canManage: boolean;
  /** The template changed (or a restore put another one back): reload the document view. */
  onDocumentChanged: () => void;
};

type Props = {
  suspended?: boolean;
  /** The people on the report, shown in the top bar (with who is online, for a live document). */
  people?: ReportPerson[];
  /** Set for task reports on the live editor: replaces the draft editor, its saves and autosave. */
  liveDocument?: WorkspaceLiveDocument;
  title: string;
  reportTitle: string;
  reportDocumentMode?: "blank" | "structured";
  /** A memo shows the PSC internal-memo heading at the top of its page instead of the report block. */
  memoHeading?: MemoHeadingFields;
  documentFrameMeta?: {
    reference?: string;
    assignment?: string;
    preparedBy?: string;
    reviewer?: string;
    status?: string;
    version?: string;
    classification?: string;
    savedAt?: string;
  };
  contextTitle?: string;
  linkedWorkItems?: { id: string; title: string; status?: string }[];
  onInsertLinkedWorkItem?: (
    id: string,
    sectionId?: string,
  ) => void | Promise<void>;
  linkedWorkLabel?: string;
  linkedWorkPlaceholder?: string;
  linkedWorkActionLabel?: string;
  mode: "edit" | "review";
  isEditable?: boolean;
  /** Why the report is locked and what opens it; onRecall while the submitter may still recall it. */
  lockNotice?: { reason: string; opensFor: string; actor: string; onRecall?: () => void; recallBusy?: boolean };
  initialPreview?: boolean;
  status: "Draft" | "In Review" | "Final";
  value: string;
  busy?: boolean;
  canSendReview?: boolean;
  canMarkFinal?: boolean;
  canMarkReady?: boolean;
  statusMessage?: string;
  statusTone?: "info" | "success" | "error";
  reviewerOptionsError?: string;
  reviewerOptionsLoading?: boolean;
  onRetryReviewerOptions?: () => void;
  canGoPrevious?: boolean;
  canGoNext?: boolean;
  sectionNumber?: number;
  sectionCount?: number;
  outlineSections?: { id: string; title: string; status?: string }[];
  currentSectionId?: string;
  currentReviewerId?: string;
  finalDocumentLabel?: string;
  templateOptions?: {
    id: string;
    name: string;
    description?: string;
    sections?: { key: string; title: string }[];
  }[];
  currentTemplateId?: string;
  reportTemplateOptions?: {
    key: string;
    name: string;
    description?: string;
    sectionCount?: number;
  }[];
  onApplyReportTemplate?: (templateKey: string) => void | Promise<void>;
  onApplyDocumentTemplate?: (templateId: string) => void | Promise<void>;
  workspaceVariant?: "default" | "assignment-report" | "task-report" | "research-report";
  reviewerLocked?: boolean;
  submissionNoteEnabled?: boolean;
  closeLabel?: string;
  reviewerOptions?: { id: string; name: string; role: string }[];
  canSubmitForReview?: boolean;
  submissionReady?: boolean;
  readySectionCount?: number;
  totalSectionCount?: number;
  externalReport?: {
    id: string;
    version_number: number;
    original_name: string;
    mime_type: string;
    size_bytes: number;
    status: string;
  };
  canImportExternalReport?: boolean;
  onImportExternalReport?: (file: File) => void | Promise<void>;
  onOpenExternalReport?: () => void | Promise<void>;
  onSubmitForReview?: (
    reviewerId: string,
    comments: string,
    latestValue?: string,
  ) => void | Promise<void>;
  onChange: (value: string) => void;
  onImmediateChange?: (value: string) => void;
  onClose: () => void;
  /** Record whose submitted versions can be compared (shows "Compare versions"). */
  versionCompare?: { area: "assignment" | "task" | "research"; id: string };
  /** Save the current section, then download the WHOLE report as Word. */
  onDownloadFullReportWord?: (latestValue: string) => void | Promise<void>;
  onSave: (
    latestValue?: string,
    reviewerId?: string,
    options?: { autoSave?: boolean },
  ) => void | boolean | Promise<void | boolean>;
  onPrevious?: (latestValue?: string) => void | Promise<void>;
  onNext?: (latestValue?: string) => void | Promise<void>;
  onSendReview?: () => void | Promise<void>;
  onMarkFinal?: () => void | Promise<void>;
  onMarkReady?: (latestValue?: string) => void | Promise<void>;
  onOpenFinalDocument?: (latestValue?: string) => void | Promise<void>;
  onSelectSection?: (
    sectionId: string,
    latestValue?: string,
  ) => void | Promise<void>;
  onProceedForReview?: (latestValue?: string) => void | Promise<void>;
  onPreviewReport?: (latestValue?: string, reviewerId?: string) => void | Promise<void>;
};



export default function TaskSectionWorkspace(props: Props) {
  const {
    title: rawTitle,
    reportTitle: rawReportTitle,
    mode,
    status,
    value: rawValue,
    busy,
    onChange,
  } = props;
  const live = props.liveDocument;
  const liveHandleRef = useRef<LiveDocumentEditorHandle | null>(null);
  // Formatting at the cursor: lights up the toolbar buttons as Word does.
  const [formats, setFormats] = useState<LiveDocumentFormats | null>(null);
  const on = (key: keyof LiveDocumentFormats) => Boolean(formats && formats[key] === true);
  const [liveSections, setLiveSections] = useState<LiveDocumentSection[]>([]);
  const [liveTemplateChoice, setLiveTemplateChoice] = useState<string | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [liveHasText, setLiveHasText] = useState(false);
  const [liveStatus, setLiveStatus] = useState<LiveDocumentStatus | null>(null);
  const [livePeers, setLivePeers] = useState<LiveDocumentPeer[]>([]);
  const [outlineOpen, setOutlineOpen] = useState(true);
  const stageMainRef = useRef<HTMLElement | null>(null);
  // Template and structure stay open while the report has no template; folded away once it has one.
  const [settingsOpen, setSettingsOpen] = useState<boolean | null>(null);
  const followFrameRef = useRef(0);
  // Until the reader scrolls, the first section is the current one.
  useEffect(() => {
    if (!liveSections.length) return;
    setActiveOutlineSectionId((previous) => (liveSections.some((section) => section.sectionId === previous) ? previous : liveSections[0]!.sectionId));
  }, [liveSections]);
  // The outline follows the reader: the section whose top last passed the upper part of the view is current.
  const followScroll = () => {
    if (!live || followFrameRef.current) return;
    followFrameRef.current = requestAnimationFrame(() => {
      followFrameRef.current = 0;
      const main = stageMainRef.current;
      if (!main) return;
      const line = main.getBoundingClientRect().top + main.clientHeight * 0.25;
      let current = "";
      main.querySelectorAll<HTMLElement>("section[data-report-section][data-section-id]").forEach((section) => {
        if (section.getBoundingClientRect().top <= line) current = section.dataset.sectionId || "";
      });
      if (!current) current = main.querySelector<HTMLElement>("section[data-report-section][data-section-id]")?.dataset.sectionId || "";
      if (current) setActiveOutlineSectionId((previous) => (previous === current ? previous : current));
    });
  };
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<DocMenu | null>(null);
  const [dismissedStatus, setDismissedStatus] = useState("");
  const cleanTaskText = (input: string) =>
    props.workspaceVariant === "task-report" ? cleanKnownMojibake(input) : input;
  const title = cleanTaskText(rawTitle);
  const reportTitle = cleanTaskText(rawReportTitle);
  const cleanedValue = cleanTaskText(rawValue);
  const value =
    props.workspaceVariant === "task-report" && cleanedValue.trim()
      ? normalizeReportHtml(cleanedValue)
      : cleanedValue;
  const contextTitle = props.contextTitle
    ? cleanTaskText(props.contextTitle)
    : undefined;
  const reportEditorRef = useRef<ReportEditorHandle | null>(null);
  const reportEditorHostRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const reportImportInputRef = useRef<HTMLInputElement | null>(null);
  const externalReportInputRef = useRef<HTMLInputElement | null>(null);
  const imageToReplaceRef = useRef<HTMLImageElement | null>(null);
  const latestValueRef = useRef(value);
  const lastSavedValueRef = useRef(value);
  const autoSaveTimerRef = useRef<ReturnType<typeof window.setTimeout> | null>(null);
  const autoSaveInFlightRef = useRef(false);
  const [find, setFind] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [findStatus, setFindStatus] = useState("");
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [referencesOpen, setReferencesOpen] = useState(false);
  const [openCommentCount, setOpenCommentCount] = useState<number | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const shellRef = useRef<HTMLElement | null>(null);
  const [cursorPosition, setCursorPosition] = useState(0);
  const [preview, setPreview] = useState(props.initialPreview ?? mode === "review");
  const [maximized, setMaximized] = useState(
    () => sessionStorage.getItem(WORKSPACE_SIZE_KEY) !== "false",
  );
  // The Blank-document choice lives only in the browser, so remember it for
  // task and assignment reports alike; otherwise reopening falls back to the
  // document's server template.
  const taskTemplateStorageKey = live
    ? ""
    : props.workspaceVariant === "task-report"
      ? taskReportTemplatePreferenceKey(contextTitle || reportTitle)
      : props.workspaceVariant === "assignment-report"
        ? taskReportTemplatePreferenceKey(`assignment-report:${contextTitle || reportTitle}`)
        : "";
  const readPersistedTaskTemplateId = () => {
    if (!taskTemplateStorageKey) return "";
    try {
      return window.localStorage.getItem(taskTemplateStorageKey) || "";
    } catch {
      return "";
    }
  };
  const persistTaskTemplateId = (templateId: string) => {
    if (!taskTemplateStorageKey) return;
    try {
      window.localStorage.setItem(taskTemplateStorageKey, templateId);
    } catch {
      // Template persistence is a convenience; editing must still work if storage is unavailable.
    }
  };
  const [selectedTemplateId, setSelectedTemplateId] = useState(() =>
    // A remembered Blank-document choice wins over the document's server template.
    readPersistedTaskTemplateId() === "__blank__"
      ? "__blank__"
      : props.currentTemplateId || readPersistedTaskTemplateId(),
  );
  const [reportTemplateKey, setReportTemplateKey] = useState("");
  const [reportTemplateBusy, setReportTemplateBusy] = useState(false);
  const [reportTemplateMessage, setReportTemplateMessage] = useState("");
  const [linkedWorkItemId, setLinkedWorkItemId] = useState("");
  const [linkedWorkSectionId, setLinkedWorkSectionId] = useState(
    props.currentSectionId || "",
  );
  const [activeOutlineSectionId, setActiveOutlineSectionId] = useState(
    props.currentSectionId || "",
  );
  const [insertingLinkedWork, setInsertingLinkedWork] = useState(false);
  const [linkedWorkError, setLinkedWorkError] = useState("");
  const [selectedImage, setSelectedImage] = useState<HTMLImageElement | null>(
    null,
  );
  const [reportImportError, setReportImportError] = useState("");
  const [importingReport, setImportingReport] = useState(false);
  const [reviewerId, setReviewerId] = useState(props.currentReviewerId || "");
  const [reviewNote, setReviewNote] = useState("");
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const [workflowAction, setWorkflowAction] = useState<"save" | "preview" | null>(null);
  const [markingReady, setMarkingReady] = useState(false);
  const [workflowMessage, setWorkflowMessage] = useState("");
  const [workflowTone, setWorkflowTone] = useState<"success" | "error" | "info">("info");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error" | "conflict">("idle");
  const [lastSavedAt, setLastSavedAt] = useState("");
  const editMode = mode === "edit" && props.isEditable !== false;

  useEffect(() => {
    setPreview(props.initialPreview ?? mode === "review");
    setCursorPosition(0);
    // A new section arrives with its saved text; treat that as the saved baseline.
    latestValueRef.current = value;
    lastSavedValueRef.current = value;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, title, props.initialPreview]);

  useEffect(() => {
    latestValueRef.current = value;
  }, [value]);

  const unmountSaveRef = useRef<() => void>(() => undefined);
  unmountSaveRef.current = () => {
    if (!autoSaveVariant || !editMode || saveState === "conflict") return;
    const latestValue = latestValueRef.current;
    if (latestValue === lastSavedValueRef.current) return;
    lastSavedValueRef.current = latestValue;
    void Promise.resolve()
      .then(() => props.onSave(latestValue, undefined, { autoSave: true }))
      .catch(() => undefined);
  };
  useEffect(() => () => {
    if (autoSaveTimerRef.current !== null) window.clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = null;
    // APP2_EDITOR_UNMOUNT_SAVE_V1: leaving the workspace any other way than Save/Close
    // (closing the record, switching tabs, navigating) must not drop typed text.
    unmountSaveRef.current();
  }, []);

  useEffect(() => {
    setLinkedWorkSectionId(props.currentSectionId || "");
    setActiveOutlineSectionId(props.currentSectionId || "");
  }, [props.currentSectionId]);

  useEffect(() => {
    // A live document keeps unsent edits in the browser and syncs them later: nothing to lose.
    if (!editMode || live) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (currentEditorValue() === lastSavedValueRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [editMode]);

  useEffect(() => {
    const options = props.reviewerOptions || [];
    setReviewerId((current) => {
      if (options.some((reviewer) => reviewer.id === current)) return current;
      if (props.currentReviewerId && options.some((reviewer) => reviewer.id === props.currentReviewerId)) {
        return props.currentReviewerId;
      }
      return options.length === 1 ? options[0].id : "";
    });
  }, [props.currentReviewerId, props.reviewerOptions]);

  useEffect(() => {
    // A live document's template is stored on the document itself.
    if (live) {
      setSelectedTemplateId(live.templateId ?? "");
      return;
    }
    const options = props.templateOptions || [];
    const persistedTemplateId = readPersistedTaskTemplateId();
    setSelectedTemplateId((current) => {
      if (current === "__blank__" || persistedTemplateId === "__blank__") return "__blank__";
      if (options.some((item) => item.id === current))
        return current;
      if (
        props.currentTemplateId &&
        options.some((item) => item.id === props.currentTemplateId)
      )
        return props.currentTemplateId;
      if (
        persistedTemplateId === "__blank__" ||
        options.some((item) => item.id === persistedTemplateId)
      )
        return persistedTemplateId;
      return options[0]?.id || "";
    });
  }, [props.currentTemplateId, props.templateOptions, taskTemplateStorageKey, live?.templateId]);

  const isTaskReportRevisionConflict = (error: unknown): boolean => {
    const message = error instanceof Error ? error.message : String(error ?? "");
    return /changed in another session|newer draft was saved|revision conflict|stale draft/i.test(message);
  };

  const hasUnsavedChanges = () => currentEditorValue() !== lastSavedValueRef.current;

  const rememberSavedDraft = (latestValue: string) => {
    lastSavedValueRef.current = latestValue;
    if (!live) {
      setLastSavedAt(new Date().toLocaleTimeString("en-KE", {
        hour: "2-digit",
        minute: "2-digit",
      }));
      setSaveState("saved");
    }
  };

  const draftNoun = props.workspaceVariant === "task-report" ? "Task Report draft" : "report draft";
  const autoSaveVariant =
    !live &&
    (props.workspaceVariant === "task-report" ||
      props.workspaceVariant === "assignment-report" ||
      props.workspaceVariant === "research-report");
  const scheduleTaskReportAutoSave = (delay = 1500) => {
    if (!autoSaveVariant || !editMode) return;
    if (autoSaveTimerRef.current !== null) window.clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      if (saveState === "conflict") return;
      if (autoSaveInFlightRef.current) {
        scheduleTaskReportAutoSave(delay);
        return;
      }
      if (busy || workflowBusy) {
        scheduleTaskReportAutoSave(delay);
        return;
      }
      const latestValue = currentEditorValue();
      if (latestValue === lastSavedValueRef.current) return;
      setSaveState("saving");
      autoSaveInFlightRef.current = true;
      let conflictDetected = false;
      let saveSucceeded = false;
      void Promise.resolve().then(() => props.onSave(latestValue, undefined, { autoSave: true })).then((result) => {
        if (result === false) throw new Error(`The ${draftNoun} could not be saved.`);
        saveSucceeded = true;
        rememberSavedDraft(latestValue);
        setWorkflowMessage("");
      }).catch((error) => {
        const conflict = isTaskReportRevisionConflict(error);
        conflictDetected = conflict;
        setSaveState(conflict ? "conflict" : "error");
        setWorkflowTone("error");
        setWorkflowMessage(error instanceof Error ? error.message : `The ${draftNoun} could not be saved.`);
        if (!conflict) scheduleTaskReportAutoSave(5000);
      }).finally(() => {
        autoSaveInFlightRef.current = false;
        if (saveSucceeded && currentEditorValue() !== lastSavedValueRef.current && !conflictDetected) {
          scheduleTaskReportAutoSave();
        }
      });
    }, delay);
  };

  const saveDraftAndRemember = async () => {
    // Every edit of a live document is already being stored; there is no draft to save.
    if (live) return true;
    if (autoSaveTimerRef.current !== null) window.clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = null;
    if (props.workspaceVariant === "task-report" && saveState === "conflict") return false;
    const latestValue = currentEditorValue();
    // Reviewer assignment is persisted by persistTaskReviewerChoice when the
    // picker changes. Re-sending it during a content save can race that request
    // and make preview fail even though the selected reviewer is already saved.
    const result = await props.onSave(latestValue, undefined);
    if (result !== false) {
      rememberSavedDraft(latestValue);
      return true;
    }
    return false;
  };

  // A close is a user-requested Draft save, not a background auto-save. This
  // lets the server refresh the Repository HTML working-copy mirror on close.
  const saveClosingDraftAndRemember = async () => {
    if (live) return true;
    if (autoSaveTimerRef.current !== null) window.clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = null;
    if (props.workspaceVariant === "task-report" && saveState === "conflict") return false;
    const latestValue = currentEditorValue();
    const result = await props.onSave(latestValue, undefined);
    if (result !== false) {
      rememberSavedDraft(latestValue);
      return true;
    }
    return false;
  };

  const handleSaveDraft = async () => {
    if (workflowBusy) return;

    setWorkflowBusy(true);
    setWorkflowAction("save");
    setWorkflowTone("info");
    setWorkflowMessage(props.workspaceVariant === "task-report" ? "Saving the latest Task Report draft..." : "Saving the latest report draft...");

    try {
      const saved = await saveDraftAndRemember();
      if (!saved) {
        throw new Error(props.workspaceVariant === "task-report" ? "The Task Report draft could not be saved." : "The report draft could not be saved.");
      }

      const time = new Date().toLocaleTimeString("en-KE", {
        hour: "2-digit",
        minute: "2-digit",
      });
      setWorkflowTone("success");
      setWorkflowMessage(`Draft saved successfully at ${time}.`);
    } catch (error) {
      setWorkflowTone("error");
      if (props.workspaceVariant === "task-report") {
        setSaveState(
          isTaskReportRevisionConflict(error) || saveState === "conflict"
            ? "conflict"
            : "error",
        );
      }
      setWorkflowMessage(
        error instanceof Error ? error.message : "The draft could not be saved.",
      );
    } finally {
      setWorkflowAction(null);
      setWorkflowBusy(false);
    }
  };

  const handlePreview = () => {
    if (props.workspaceVariant === "task-report" && props.onPreviewReport) {
      void runFullReportPreview();
      return;
    }

    if (props.onPreviewReport && !preview) {
      void runFullReportPreview();
      return;
    }

    setPreview((current) => !current);
  };

  const persistTaskReviewerChoice = async (nextReviewerId: string) => {
    setReviewerId(nextReviewerId);
    if (props.workspaceVariant !== "task-report" || !nextReviewerId) return;
    setWorkflowBusy(true);
    setWorkflowMessage("");
    try {
      const latestValue = currentEditorValue();
      const saved = await props.onSave(latestValue, nextReviewerId);
      if (saved === false) throw new Error("The reviewer could not be saved.");
      lastSavedValueRef.current = latestValue;
      setLastSavedAt(new Date().toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" }));
      setSaveState("saved");
      setWorkflowTone("success");
      setWorkflowMessage("Reviewer selected and draft saved.");
    } catch (error) {
      setWorkflowTone("error");
      setWorkflowMessage(
        error instanceof Error ? error.message : "The reviewer could not be saved.",
      );
    } finally {
      setWorkflowBusy(false);
    }
  };

  const requestClose = async () => {
    if (live) {
      props.onClose();
      return;
    }
    /* APP2_TASK_REPORT_CLOSE_SAVE_V1 */
    if (props.workspaceVariant === "task-report" && saveState === "conflict") {
      const discard = (await confirmAction({ title: "Close without saving?", message: "A newer Task Report draft exists on the server. Copy any unsaved text first. Close without saving and reopen the task to load the latest version; your unsaved changes here are lost.", confirmLabel: "Close without saving", tone: "danger" }));
      if (discard) props.onClose();
      return;
    }
    if (props.workspaceVariant === "task-report") {
      if (!editMode) {
        props.onClose();
        return;
      }
      if (busy || workflowBusy) {
        setWorkflowTone("info");
        setWorkflowMessage("Please wait for the current report action to finish before closing.");
        return;
      }
      setWorkflowBusy(true);
      setWorkflowAction(null);
      setWorkflowTone("info");
      setWorkflowMessage("Saving the latest changes before closing...");
      let closeAfterSave = false;
      try {
        const saved = await saveClosingDraftAndRemember();
        if (!saved) throw new Error("The latest Task Report changes could not be saved. The workspace remains open.");
        setWorkflowMessage("Draft saved. Closing workspace...");
        closeAfterSave = true;
      } catch (error) {
        setSaveState(
          isTaskReportRevisionConflict(error) || saveState === "conflict"
            ? "conflict"
            : "error",
        );
        setWorkflowTone("error");
        setWorkflowMessage(error instanceof Error ? error.message : "The Task Report could not be saved. The workspace remains open.");
      } finally {
        setWorkflowBusy(false);
      }
      if (closeAfterSave) props.onClose();
      return;
    }
    if (!editMode || !hasUnsavedChanges()) {
      props.onClose();
      return;
    }
    if (busy || workflowBusy) {
      setWorkflowTone("info");
      setWorkflowMessage("Please wait for the current report action to finish before closing.");
      return;
    }
    setWorkflowBusy(true);
    setWorkflowMessage("Saving the latest changes before closing...");
    let closeAfterSave = false;
    try {
      const saved = await saveDraftAndRemember();
      if (!saved) throw new Error("The latest report changes could not be saved. The workspace remains open.");
      setWorkflowMessage("Draft saved. Closing workspace...");
      closeAfterSave = true;
    } catch (error) {
      setWorkflowTone("error");
      setWorkflowMessage(error instanceof Error ? error.message : "The report could not be saved. The workspace remains open.");
    } finally {
      setWorkflowBusy(false);
    }
    if (closeAfterSave) props.onClose();
  };

  const runFullReportPreview = async () => {
    if (!props.onPreviewReport || workflowBusy || busy) {
      if (!props.onPreviewReport) setPreview((current) => !current);
      return;
    }
    if (live && liveHandleRef.current?.getStatus() !== "Saved") {
      setWorkflowTone("error");
      setWorkflowMessage("Wait until the report shows Saved, then preview it: the preview and submission use what the server has stored.");
      return;
    }

    setWorkflowBusy(true);
    setWorkflowAction("preview");
    setWorkflowTone("info");
    setWorkflowMessage("Opening preview from the current editor content...");

    try {
      const latestValue = currentEditorValue();
      if (props.workspaceVariant === "task-report") {
        const saved = await saveDraftAndRemember();
        if (!saved) throw new Error("The latest Task Report draft could not be saved. Preview was not opened.");
      }
      // The explicit reviewer picker owns reviewer persistence. Preview only
      // saves the latest content and must not start a competing reviewer write.
      await props.onPreviewReport(latestValue, undefined);
    } catch (error) {
      if (props.workspaceVariant === "task-report") {
        setSaveState(
          isTaskReportRevisionConflict(error) || saveState === "conflict"
            ? "conflict"
            : "error",
        );
      }
      setWorkflowTone("error");
      setWorkflowMessage(
        error instanceof Error
          ? error.message
          : "The full Task Report preview could not be opened.",
      );
    } finally {
      setWorkflowAction(null);
      setWorkflowBusy(false);
    }
  };

  const visualLines = (text: string) =>
    text
      .replace(/<[^>]+>/g, " ")
      .split("\n")
      .reduce(
        (total, line) => total + Math.max(1, Math.ceil(line.length / 88)),
        0,
      );
  const totalPages = Math.max(1, Math.ceil(visualLines(value) / 42));
  const currentPage = Math.min(
    totalPages,
    Math.max(1, Math.ceil(visualLines(value.slice(0, cursorPosition)) / 42)),
  );
  const currentEditorValue = (): string =>
    reportEditorRef.current?.getHTML() ?? latestValueRef.current;

  /* APP2_TASK_REPORT_EXPLICIT_SAVE_ONLY_V1 - task report drafts never save in the background. */
  const runFooterAction = async (
    action: (latestValue?: string) => unknown | Promise<unknown>,
    failureMessage: string,
    resetDocumentPosition = false,
  ) => {
    if (busy || workflowBusy) return;
    setWorkflowBusy(true);
    setWorkflowMessage("");
    try {
      const result = await action(currentEditorValue());
      if (result === false) throw new Error(failureMessage);
      if (resetDocumentPosition) {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            const stage = document.querySelector<HTMLElement>(
              ".section-workspace-backdrop .section-document-stage",
            );
            stage?.scrollTo({ top: 0, left: 0, behavior: "auto" });
          });
        });
      }
    } catch (error) {
      setWorkflowTone("error");
      setWorkflowMessage(
        error instanceof Error ? error.message : failureMessage,
      );
    } finally {
      setWorkflowBusy(false);
    }
  };
  const selectReportImage = (image: HTMLImageElement | null) => {
    markSelectedReportImage(selectedImage, image);
    setSelectedImage(image);
  };
  const insertImage = async (file?: File) => {
    if (!file) return;

    try {
      const prepared = await prepareReportImage(file);
      const replacement = imageToReplaceRef.current;

      if (replacement) {
        reportEditorRef.current?.updateImage(replacement, {
          src: prepared.src,
          alt: prepared.alt,
        });
      } else {
        reportEditorRef.current?.insertImage(
          prepared.src,
          prepared.alt,
          "70%",
        );
      }

      imageToReplaceRef.current = null;
      selectReportImage(null);
    } catch (error) {
      setWorkflowTone("error");
      setWorkflowMessage(
        error instanceof Error ? error.message : "The image could not be inserted.",
      );
    }
  };
  const importReport = async (file?: File) => {
    if (!file) return;
    setImportingReport(true);
    setReportImportError("");
    try {
      const extension = file.name.split(".").pop()?.toLowerCase();
      let html = "";
      if (extension === "pdf") {
        const [{ getDocument, GlobalWorkerOptions }, worker] =
          await Promise.all([
            import("pdfjs-dist"),
            import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
          ]);
        GlobalWorkerOptions.workerSrc = worker.default;
        const pdf = await getDocument({ data: await file.arrayBuffer() })
          .promise;
        // Rebuild lines from each text item's position, then start a new paragraph where
        // the vertical gap is larger than a normal line (instead of one paragraph per page).
        const paragraphs: string[] = [];
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
          const page = await pdf.getPage(pageNumber);
          const text = await page.getTextContent();
          const lines: { y: number; text: string; height: number }[] = [];
          for (const item of text.items) {
            if (!("str" in item)) continue;
            const y = Math.round(item.transform[5]);
            const height = Math.abs(item.height || item.transform[3] || 10);
            const line = lines.find((candidate) => Math.abs(candidate.y - y) <= 2);
            if (line) line.text += (line.text && !line.text.endsWith(" ") && item.str && !item.str.startsWith(" ") ? " " : "") + item.str;
            else lines.push({ y, text: item.str, height });
            if ("hasEOL" in item && item.hasEOL && line) line.text += " ";
          }
          lines.sort((a, b) => b.y - a.y);
          let current = "";
          let previous: { y: number; height: number } | null = null;
          for (const line of lines) {
            const value = line.text.replace(/\s+/g, " ").trim();
            if (!value) continue;
            const gap = previous ? previous.y - line.y : 0;
            if (previous && gap > Math.max(previous.height, line.height) * 1.6 && current) {
              paragraphs.push(current);
              current = "";
            }
            current = current ? `${current} ${value}` : value;
            previous = { y: line.y, height: line.height };
          }
          if (current) paragraphs.push(current);
        }
        html = paragraphs.map((paragraph) => `<p>${safeName(paragraph)}</p>`).join("");
      } else if (extension === "docx") {
        html = (await api.convertDocxForReport(file)).html;
      } else if (["html", "htm", "doc"].includes(extension || "")) {
        const fileText = await file.text();
        // Word 97-2003 .doc files are binary; only .doc files saved as web pages can be read here.
        if (extension === "doc" && !/<html|<body|<p[\s>]/i.test(fileText.slice(0, 4000))) {
          throw new Error("This is an older Word (.doc) file. In Word, choose File › Save As › Word Document (.docx), then import the .docx file.");
        }
        const parsed = new DOMParser().parseFromString(
          fileText,
          "text/html",
        );
        parsed
          .querySelectorAll("script,style,iframe,object,embed,link,meta")
          .forEach((node) => node.remove());
        parsed.querySelectorAll("*").forEach((node) =>
          [...node.attributes].forEach((attribute) => {
            if (attribute.name.startsWith("on"))
              node.removeAttribute(attribute.name);
          }),
        );
        html = parsed.body.innerHTML;
      } else if (["txt", "md", "markdown"].includes(extension || "")) {
        html = (await file.text())
          .split(/\r?\n/)
          .map((line) => {
            if (line.startsWith("# "))
              return `<h1>${safeName(line.slice(2))}</h1>`;
            if (line.startsWith("## "))
              return `<h2>${safeName(line.slice(3))}</h2>`;
            return line ? `<p>${safeName(line)}</p>` : "<p><br></p>";
          })
          .join("");
      } else {
        throw new Error("Use a Word (.docx), PDF, HTML, text or Markdown file.");
      }
      if (!html.trim())
        throw new Error(
          "No readable text was found in this report. A scanned PDF may require OCR first.",
        );
      if (live) {
        // Inserted at the cursor as one change; nobody's text is replaced.
        if (!reportEditorRef.current?.insertHTML(html)) {
          throw new Error("Click in the report where the imported text should go, then import again.");
        }
        return;
      }
      const existingText = String(currentEditorValue() || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").trim();
      if (existingText && !(await confirmAction({ title: "Replace this section's text?", message: "The imported file replaces the current text. You can undo this with Undo.", confirmLabel: "Replace text", tone: "normal" }))) return;
      setSelectedTemplateId("__blank__");
      latestValueRef.current = html;
      reportEditorRef.current?.setHTML(html);
      onChange(html);
      scheduleTaskReportAutoSave();
    } catch (error) {
      setReportImportError(
        error instanceof Error
          ? error.message
          : "The report could not be imported.",
      );
    } finally {
      setImportingReport(false);
    }
  };
  const setImageWidth = (width: string) => {
    if (!selectedImage) return;
    reportEditorRef.current?.updateImage(selectedImage, { width });
  };
  const alignImage = (alignment: "left" | "center" | "right") => {
    if (!selectedImage) return;
    reportEditorRef.current?.updateImage(selectedImage, { alignment });
  };
  const commandHints: Record<string, string> = {
    mergeCells: "Select two or more table cells first (drag across them), then merge.",
    splitCell: "Place the cursor in a merged cell to split it.",
    addRowAfter: "Place the cursor in a table first.",
    addColumnAfter: "Place the cursor in a table first.",
    deleteRow: "Place the cursor in a table first.",
    deleteColumn: "Place the cursor in a table first.",
    toggleHeaderRow: "Place the cursor in a table first.",
    deleteTable: "Place the cursor in a table first.",
    createLink: "Select the words to link first.",
  };
  const command = (name: string, argument?: string) => {
    const ok = reportEditorRef.current?.executeCommand(name, argument) ?? false;
    if (!ok && commandHints[name]) {
      setWorkflowTone("info");
      setWorkflowMessage(commandHints[name]);
    }
    return ok;
  };
  // Inline link box instead of the browser's prompt(): type or paste the address, Enter to apply.
  const createEditorLink = () => setLinkDraft("https://");
  const applyEditorLink = () => {
    const href = (linkDraft || "").trim();
    setLinkDraft(null);
    if (href === "https://") return;
    // An empty address removes the link, as in Google Docs.
    if (!href) {
      command("unlink");
      return;
    }
    command("createLink", href);
  };
  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
      return;
    }
    const shell = reportEditorHostRef.current?.closest(".section-workspace-shell") as HTMLElement | null;
    void (shell ?? document.documentElement).requestFullscreen?.();
  };
  const runFind = (backwards = false) => {
    if (!find.trim()) {
      setFindStatus("");
      return;
    }
    const result = reportEditorRef.current?.find(find, { backwards });
    setFindStatus(result?.found ? `${result.index} of ${result.total}` : "No matches in this section");
  };
  const replaceCurrent = () => {
    if (!find.trim()) return;
    const result = reportEditorRef.current?.replace(find, replaceText);
    setFindStatus(result?.found ? `${result.index} of ${result.total}` : "No more matches");
  };
  const replaceEvery = () => {
    if (!find.trim()) return;
    const count = reportEditorRef.current?.replaceAll(find, replaceText) ?? 0;
    setFindStatus(count ? `Replaced ${count}` : "No matches in this section");
  };
  useEffect(() => {
    // Ctrl/Cmd+F inside the workspace opens the find box instead of the browser's.
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "f") return;
      if (!editMode || !shellRef.current?.isConnected) return;
      event.preventDefault();
      setFindOpen(true);
      window.setTimeout(() => findInputRef.current?.focus(), 0);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.workspaceVariant]);
  const toggleMaximized = () =>
    setMaximized((current) => {
      const next = !current;
      sessionStorage.setItem(WORKSPACE_SIZE_KEY, String(next));
      return next;
    });
  const selectedTemplate = props.templateOptions?.find(
    (template) => template.id === selectedTemplateId,
  );
  const selectedReviewer = props.reviewerOptions?.find(
    (reviewer) => reviewer.id === reviewerId,
  );
  const reviewerCount = props.reviewerOptions?.length || 0;
  const readySectionCount = props.readySectionCount || 0;
  const totalSectionCount = props.totalSectionCount || 0;
  const remainingSectionCount = Math.max(
    0,
    totalSectionCount - readySectionCount,
  );
  const blankDocumentMode = selectedTemplateId === "__blank__";
  const blankDocumentText = value
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const hasBlankDocumentContent = live ? liveHasText : blankDocumentText.length > 0;
  const effectiveSubmissionReady =
    props.workspaceVariant === "task-report"
      ? hasBlankDocumentContent
      : blankDocumentMode
        ? hasBlankDocumentContent
        : Boolean(props.submissionReady);
  const submissionBlockers = [
    !reviewerId
      ? reviewerCount
        ? "Select a reviewer."
        : "No eligible reviewer is currently available."
      : "",
    !effectiveSubmissionReady
      ? props.workspaceVariant === "task-report"
        ? "Add report content before submitting this Task Report."
        : blankDocumentMode
          ? "Add report content before submitting this blank report."
          : remainingSectionCount
            ? `${remainingSectionCount} report section${
                remainingSectionCount === 1 ? "" : "s"
              } still need drafting.`
            : "The report is not yet marked ready for submission."
      : "",
    busy || workflowBusy ? "Wait for the current operation to finish." : "",
  ].filter(Boolean);
  const submissionBlockerMessage =
    submissionBlockers[0] || "All submission requirements are complete.";
  const submissionActionLabel = !reviewerId
    ? "Select reviewer to submit"
    : !effectiveSubmissionReady
      ? props.workspaceVariant === "task-report"
        ? "Add report content to submit"
        : blankDocumentMode
          ? "Add report content to submit"
          : `Complete ${remainingSectionCount} section${remainingSectionCount === 1 ? "" : "s"} to submit`
      : "Submit to Reviewer";
  const templateMatchesOutline = selectedTemplate?.sections?.every((section) =>
    props.outlineSections?.some((item) => item.id === section.key),
  );
  const displayedOutline: { id: string; title: string; status?: string; words?: number; headings?: { title: string; level: number }[] }[] | undefined = live
    ? liveSections.map((section) => ({ id: section.sectionId, title: section.title || "Untitled section", words: section.words, headings: section.headings }))
    : blankDocumentMode
    ? undefined
    : props.workspaceVariant === "task-report"
      ? selectedTemplate?.sections?.length
        ? selectedTemplate.sections.map((section) => ({
            id: section.key,
            title: section.title,
            status: props.outlineSections?.find((item) => item.id === section.key)
              ?.status || "Not Started",
          }))
        : props.outlineSections
      : selectedTemplate?.sections?.length && templateMatchesOutline
        ? selectedTemplate.sections.map((section) => ({
            id: section.key,
            title: section.title,
            status: props.outlineSections?.find((item) => item.id === section.key)
              ?.status,
          }))
        : props.outlineSections;
  const outlineWritten = live && displayedOutline ? displayedOutline.filter((section) => (section.words || 0) > 0).length : null;
  const nextEmptySection = live && displayedOutline
    ? (() => {
        const from = Math.max(0, displayedOutline.findIndex((section) => section.id === activeOutlineSectionId));
        const ordered = [...displayedOutline.slice(from + 1), ...displayedOutline.slice(0, from + 1)];
        return ordered.find((section) => !section.words) || null;
      })()
    : null;
  const scrollToSubheading = (sectionId: string, headingIndex: number) => {
    const target = stageMainRef.current
      ?.querySelector(`section[data-report-section][data-section-id="${CSS.escape(sectionId)}"]`)
      ?.querySelectorAll("h3, h4")[headingIndex];
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const navigateToOutlineSection = (section: { id: string; title: string }) => {
    setActiveOutlineSectionId(section.id);
    if (live) {
      liveHandleRef.current?.scrollToSection(section.id);
      return;
    }
    const editor = reportEditorHostRef.current?.querySelector<HTMLElement>(
      ".app2-lexical-document",
    );
    const normalizeHeading = (text: string) =>
      text
        .replace(/&nbsp;|&#160;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .toLocaleLowerCase();
    const headingAliases: Record<string, string[]> = {
      title: ["output title", "field activity title"],
      workCompleted: ["work completed", "activity completed"],
      evidence: ["evidence reviewed", "observations and evidence"],
      findings: ["key findings", "findings"],
      recommendations: ["recommendations", "recommended action"],
      challenges: ["challenges or limitations", "limitations"],
      nextActions: ["next actions", "follow-up actions", "follow up actions"],
    };
    const wanted = [section.title, ...(headingAliases[section.id] || [])].map(
      normalizeHeading,
    );
    const heading = editor
      ? Array.from(editor.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"))
          .find((node) => wanted.includes(normalizeHeading(node.innerText || node.textContent || "")))
      : undefined;
    (heading || editor)?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  const formattedHtml = () => {
    const normalizedValue = normalizeReportHtml(value);
    if (/<[a-z][\s\S]*>/i.test(normalizedValue)) {
      return sanitizeReportHtmlForEditor(normalizedValue);
    }
    return normalizedValue
      .split("\n")
      .map((line) => {
        let safe = line
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;");
        safe = safe
          .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
          .replace(/_(.+?)_/g, "<em>$1</em>")
          .replace(/\+\+(.+?)\+\+/g, "<u>$1</u>")
          .replace(/~~(.+?)~~/g, "<s>$1</s>")
          .replace(
            /\[font=([^\]]+)]\[size=(\d+)](.+?)\[\/size]\[\/font]/g,
            '<span style="font-family:$1;font-size:$2pt">$3</span>',
          )
          .replace(
            /\[align=(left|center|right|justify)](.+?)\[\/align]/g,
            '<span style="display:block;text-align:$1">$2</span>',
          );
        if (safe.startsWith("## ")) return `<h3>${safe.slice(3)}</h3>`;
        if (safe.startsWith("# ")) return `<h2>${safe.slice(2)}</h2>`;
        return safe ? `<p>${safe}</p>` : "<p><br></p>";
      })
      .join("");
  };
  const safeName = (text: string) =>
    text.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const downloadTemplate = () => {
    const template = selectedTemplate || props.templateOptions?.[0];
    if (!template) return;
    const sections = template.sections?.length
      ? template.sections
          .map((section) => `<h2>${safeName(section.title)}</h2><p><br></p>`)
          .join("")
      : "<p><br></p>";
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:22mm}body{font-family:Calibri,sans-serif;font-size:11pt;line-height:1.5}h1{margin-bottom:1.2cm}h2{margin-top:1cm}</style></head><body><h1>${safeName(template.name)}</h1>${sections}</body></html>`;
    const url = URL.createObjectURL(
      new Blob([html], { type: "application/msword" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `${template.name}-blank-template.doc`.replace(
      /[^a-z0-9.-]+/gi,
      "-",
    );
    link.click();
    URL.revokeObjectURL(url);
  };
  const applySelectedTemplateStructure = async () => {
    const selection = selectedTemplateId;
    if (!selection || selection === "__blank__" || selection === "__download__") return;
    const template = props.templateOptions?.find((item) => item.id === selection);
    if (!template) return;
    if (live) {
      // Preview where each section goes, then change for everyone at once (with Undo).
      if (selection !== live.templateId) setLiveTemplateChoice(selection);
      return;
    }
    if (props.onApplyDocumentTemplate && selection !== props.currentTemplateId) {
      if (!(await confirmAction({ title: `Change the report outline to “${template.name}”?`, message: "Matching section content is kept. Drafted sections that are not in the new template are removed.", confirmLabel: "Change outline", tone: "danger" }))) return;
      await props.onApplyDocumentTemplate(selection);
      return;
    }

    if (props.workspaceVariant === "task-report" && template.sections?.length) {
      const currentHtml = String(currentEditorValue() || "");
      const normalizedHeading = (html: string) =>
        html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ")
          .replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim().toLocaleLowerCase();
      const existingHeadings = new Set(
        Array.from(currentHtml.matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi))
          .map((match) => normalizedHeading(match[1])),
      );
      const missingSections = template.sections.filter((section) =>
        !existingHeadings.has(normalizedHeading(section.title)),
      );
      if (!missingSections.length) return;
      const hasBody = currentHtml.replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
      const parsed = new DOMParser().parseFromString(hasBody ? currentHtml : "", "text/html");
      const templatePositions = new Map<string, number>(
        template.sections.map((section, index) => [normalizedHeading(section.title), index]),
      );
      missingSections.forEach((section) => {
        const sectionIndex = templatePositions.get(normalizedHeading(section.title)) ?? -1;
        const heading = parsed.createElement("h2");
        heading.textContent = section.title;
        const placeholder = parsed.createElement("p");
        placeholder.append(parsed.createElement("br"));
        const insertion = parsed.createDocumentFragment();
        insertion.append(heading, placeholder);
        const nextTemplateHeading = Array.from(
          parsed.body.querySelectorAll("h1,h2,h3,h4,h5,h6"),
        ).find((candidate) => {
          const candidatePosition = templatePositions.get(normalizedHeading(candidate.innerHTML));
          return candidatePosition !== undefined && candidatePosition > sectionIndex;
        });
        if (nextTemplateHeading?.parentNode) {
          nextTemplateHeading.parentNode.insertBefore(insertion, nextTemplateHeading);
        } else {
          parsed.body.append(insertion);
        }
      });
      const nextHtml = parsed.body.innerHTML;
      latestValueRef.current = nextHtml;
      reportEditorRef.current?.setHTML(nextHtml);
      props.onChange(nextHtml);
      scheduleTaskReportAutoSave();
    }
  };

  const selectTemplate = async (selection: string) => {
    if (live) {
      if (selection === "__download__") downloadTemplate();
      else if (selection && selection !== "__blank__" && selection !== live.templateId) setLiveTemplateChoice(selection);
      return;
    }
    if (selection === "__blank__") {
      setSelectedTemplateId("__blank__");
      persistTaskTemplateId("__blank__");
      return;
    }
    if (selection === "__download__") {
      downloadTemplate();
      return;
    }
    setSelectedTemplateId(selection);
    persistTaskTemplateId(selection);
  };
  const downloadWord = () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Calibri,sans-serif;margin:2.5cm;font-size:11pt;line-height:1.5}</style></head><body><h1>${safeName(reportTitle)}</h1><h2>${safeName(title)}</h2>${formattedHtml()}<footer>Page 1 of ${totalPages}</footer></body></html>`;
    const url = URL.createObjectURL(
      new Blob([html], { type: "application/msword" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `${reportTitle}-${title}.doc`.replace(
      /[^a-z0-9.-]+/gi,
      "-",
    );
    link.click();
    URL.revokeObjectURL(url);
  };
  const printSection = () => {
    const popup = window.open("", "_blank", "width=900,height=700");
    if (!popup) return;
    const body = live ? liveHandleRef.current?.getHTML() || "" : `<h2>${safeName(title)}</h2>${formattedHtml()}`;
    popup.document.write(
      `<!doctype html><html><head><title>${safeName(live ? reportTitle || title : title)}</title><style>@page{size:A4;margin:22mm}body{font-family:Calibri,sans-serif;font-size:11pt;line-height:1.55}</style></head><body><h1>${safeName(reportTitle)}</h1>${body}</body></html>`,
    );
    popup.document.close();
    popup.focus();
    popup.print();
  };

  // ── The editor frame (the same for task, assignment and research reports) ──
  const isTaskReport = props.workspaceVariant === "task-report";
  const keepSelection = (event: { preventDefault: () => void }) => event.preventDefault();
  const toggleMenu = (menu: DocMenu) => setOpenMenu((current) => (current === menu ? null : menu));
  const documentTitle = isTaskReport ? reportTitle || title : reportTitle || title;
  const documentSubtitle = isTaskReport
    ? contextTitle && contextTitle !== documentTitle ? contextTitle : ""
    : [
        props.sectionNumber && props.sectionCount ? `Section ${props.sectionNumber} of ${props.sectionCount}: ${title}` : title !== documentTitle ? title : "",
        contextTitle && contextTitle !== documentTitle ? contextTitle : "",
      ]
        .filter(Boolean)
        .join(" · ");
  const saveStateText =
    saveState === "saving"
      ? "Saving…"
      : saveState === "saved"
        ? lastSavedAt ? `Saved at ${lastSavedAt}` : "Saved"
        : saveState === "error"
          ? "Not saved"
          : saveState === "conflict"
            ? "Newer draft saved elsewhere"
            : "";
  const sectionTitleOf = (sectionId: string | null) =>
    sectionId ? displayedOutline?.find((section) => section.id === sectionId)?.title || "" : "";
  const reportPeople = (() => {
    const me = live?.user.id;
    const listed = [...(props.people || [])];
    // The reviewer chosen here, before the task record has caught up.
    if (selectedReviewer && !listed.some((person) => person.role === "Reviewer" && person.id === selectedReviewer.id)) {
      const index = listed.findIndex((person) => person.role === "Reviewer");
      const reviewer = { id: selectedReviewer.id, name: selectedReviewer.name, role: "Reviewer" };
      if (index >= 0) listed[index] = reviewer;
      else listed.push(reviewer);
    }
    const people = listed.map((person) => {
      const peer = livePeers.find((candidate) => candidate.userId === person.id);
      const isMe = person.id === me;
      return {
        key: `${person.role}:${person.id}`,
        name: person.name,
        role: person.role,
        colour: peer?.colour || userColour(person.id),
        isMe,
        presence: (live ? (isMe || peer ? "online" : "offline") : "unknown") as "online" | "offline" | "unknown",
        sectionTitle: isMe ? "" : sectionTitleOf(peer?.sectionId ?? null),
      };
    });
    if (live && me && !listed.some((person) => person.id === me)) {
      people.push({ key: `me:${me}`, name: live.user.name, role: "Editing", colour: live.user.colour, isMe: true, presence: "online", sectionTitle: "" });
    }
    // Anyone else with the report open (an assignment lead, a colleague with access).
    for (const peer of livePeers) {
      if (listed.some((person) => person.id === peer.userId) || people.some((person) => person.key === `peer:${peer.userId || peer.clientId}`)) continue;
      people.push({
        key: `peer:${peer.userId || peer.clientId}`,
        name: peer.name,
        role: "Viewing",
        colour: peer.colour,
        isMe: false,
        presence: "online",
        sectionTitle: sectionTitleOf(peer.sectionId),
      });
    }
    return people;
  })();
  const onlineCount = reportPeople.filter((person) => person.presence === "online").length;
  useEffect(() => {
    if (!openMenu && !peopleOpen) return;
    const close = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".doc-menu-anchor, .doc-people")) return;
      setOpenMenu(null);
      setPeopleOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [openMenu, peopleOpen]);
  const noticeText =
    workflowMessage ||
    (props.statusMessage && props.statusMessage !== dismissedStatus ? props.statusMessage : "") ||
    reportImportError;
  const noticeTone = workflowMessage ? workflowTone : props.statusMessage && props.statusMessage !== dismissedStatus ? props.statusTone || "info" : "error";
  const dismissNotice = () => {
    if (workflowMessage) setWorkflowMessage("");
    else if (props.statusMessage && props.statusMessage !== dismissedStatus) setDismissedStatus(props.statusMessage);
    else setReportImportError("");
  };
  const submitForReview = () => {
    const latestValue = currentEditorValue();
    const latestTaskText = latestValue
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;|&#160;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    const blockers = isTaskReport
      ? [
          !reviewerId
            ? reviewerCount
              ? "Select a reviewer."
              : "No eligible reviewer is currently available."
            : "",
          !(live ? liveHasText : latestTaskText) ? "Add report content before submitting this Task Report." : "",
          // The server submits what it has stored: every change must have reached it.
          live && liveHandleRef.current?.getStatus() !== "Saved" ? "Wait until the report shows Saved, then submit." : "",
        ].filter(Boolean)
      : submissionBlockers;
    if (blockers.length) {
      setWorkflowTone("error");
      setWorkflowMessage(blockers[0]);
      // The reviewer is chosen in the people panel.
      if (!reviewerId) setPeopleOpen(true);
      return;
    }
    if (!reviewerId) return;
    setWorkflowBusy(true);
    setWorkflowMessage("");
    void Promise.resolve(props.onSubmitForReview?.(reviewerId, reviewNote.trim(), latestValue))
      .then(() => {
        setWorkflowTone("success");
        setWorkflowMessage("Report submitted to reviewer.");
      })
      .catch((error) => {
        // Cancel in the confirm dialog: nothing happened, so nothing to report.
        if ((error as { cancelled?: boolean })?.cancelled) { setWorkflowMessage(""); return; }
        setWorkflowTone("error");
        setWorkflowMessage(error instanceof Error ? error.message : "The report could not be submitted.");
      })
      .finally(() => setWorkflowBusy(false));
  };
  /** The whole report as stored on the server, with every section (spec 7.7). */
  const exportLive = async (format: "docx" | "pdf") => {
    if (!live) return;
    try {
      setWorkflowTone("info");
      setWorkflowMessage(`Preparing the ${format === "pdf" ? "PDF" : "Word document"}…`);
      await exportDocument(live.documentId, live.token, format);
      setWorkflowMessage("");
    } catch (error) {
      setWorkflowTone("error");
      setWorkflowMessage(error instanceof Error ? error.message : "The file could not be prepared.");
    }
  };
  const downloadFullReportWord = async () => {
    try {
      setWorkflowTone("info");
      setWorkflowMessage("Preparing the Word document…");
      await props.onDownloadFullReportWord?.(currentEditorValue());
      setWorkflowMessage("");
    } catch (error) {
      setWorkflowTone("error");
      setWorkflowMessage(error instanceof Error ? error.message : "The Word document could not be prepared.");
    }
  };
  const importExternalReport = async (file: File) => {
    if (!props.onImportExternalReport) return;
    setWorkflowBusy(true);
    setWorkflowMessage("");
    try {
      await props.onImportExternalReport(file);
      setWorkflowTone("success");
      setWorkflowMessage("External report imported and preserved for formal review.");
    } catch (error) {
      setWorkflowTone("error");
      setWorkflowMessage(error instanceof Error ? error.message : "The external report could not be imported.");
    } finally {
      setWorkflowBusy(false);
    }
  };
  const applyReportStructure = async () => {
    if (!reportTemplateKey || !props.onApplyReportTemplate) return;
    setReportTemplateBusy(true);
    setReportTemplateMessage("Updating outline...");
    try {
      await props.onApplyReportTemplate(reportTemplateKey);
      setReportTemplateMessage("Report outline updated.");
      setReportTemplateKey("");
    } catch (error) {
      setReportTemplateMessage(error instanceof Error ? error.message : "Template could not be applied.");
    } finally {
      setReportTemplateBusy(false);
    }
  };
  const insertLinkedWork = async () => {
    setInsertingLinkedWork(true);
    setLinkedWorkError("");
    try {
      await props.onInsertLinkedWorkItem?.(linkedWorkItemId, linkedWorkSectionId);
      setLinkedWorkItemId("");
    } catch (error) {
      setLinkedWorkError(error instanceof Error ? error.message : "The selected item could not be attached.");
    } finally {
      setInsertingLinkedWork(false);
    }
  };
  // The menu bar, as in Google Docs. Every item runs an action the toolbar or panels already have.
  const busyReason: string | false = busy || workflowBusy ? "Please wait: the last action is still finishing." : false;
  const canWrite = editMode && !preview;
  const menuBar: [DocMenu, string, DocMenuItem[]][] = [
    ["file", "File", [
      ...(live
        ? [
            { label: "Download as Word (.docx)", run: () => void exportLive("docx") },
            { label: "Download as PDF", run: () => void exportLive("pdf") },
          ]
        : [{ label: "Download this section as Word", run: () => downloadWord() }]),
      ...(props.onDownloadFullReportWord ? [{ label: "Download the full report as Word", disabled: busyReason, run: () => void downloadFullReportWord() }] : []),
      { label: "Print", hint: "Ctrl+P", run: () => printSection() },
      "divider",
      ...(canWrite
        ? [{ label: importingReport ? "Importing…" : "Import a file into the report", disabled: importingReport ? "Please wait: importing." : (false as const), run: () => reportImportInputRef.current?.click() }]
        : []),
      ...(canWrite && props.canImportExternalReport
        ? [{ label: "Import an external report for review", disabled: busyReason, run: () => externalReportInputRef.current?.click() }]
        : []),
      ...(live
        ? [{ label: "Version history", run: () => setVersionsOpen(true) }]
        : props.versionCompare
          ? [{ label: "Compare versions", run: () => setCompareOpen(true) }]
          : []),
    ]],
    ...(canWrite
      ? ([
          ["edit", "Edit", [
            { label: "Undo", hint: "Ctrl+Z", run: () => command("undo") },
            { label: "Redo", hint: "Ctrl+Y", run: () => command("redo") },
            "divider",
            { label: "Find and replace", hint: "Ctrl+F", run: () => setFindOpen(true) },
          ]],
        ] as [DocMenu, string, DocMenuItem[]][])
      : []),
    ["view", "View", [
      { label: outlineOpen ? "Hide outline" : "Show outline", run: () => setOutlineOpen((open) => !open) },
      { label: isFullscreen ? "Exit full screen" : "Full screen", run: () => toggleFullscreen() },
    ]],
    ...(canWrite
      ? ([
          ["insert", "Insert", [
            { label: "Image", run: () => imageInputRef.current?.click() },
            { label: "Table", run: () => command("insertTable") },
            { label: "Link", run: () => createEditorLink() },
            ...(props.versionCompare
              ? ["divider" as const, { label: "Citation", run: () => setReferencesOpen(true) }, { label: "Bibliography", run: () => setReferencesOpen(true) }]
              : []),
          ]],
          ["format", "Format", [
            { label: "Normal text", run: () => command("formatBlock", "p") },
            { label: "Heading", run: () => command("formatBlock", "h2") },
            { label: "Subheading", run: () => command("formatBlock", "h3") },
            { label: "Quote", run: () => command("formatBlock", "blockquote") },
            "divider",
            { label: "Bold", hint: "Ctrl+B", run: () => command("bold") },
            { label: "Italic", hint: "Ctrl+I", run: () => command("italic") },
            { label: "Underline", hint: "Ctrl+U", run: () => command("underline") },
            { label: "Strikethrough", run: () => command("strikeThrough") },
            "divider",
            { label: "Bulleted list", run: () => command("insertUnorderedList") },
            { label: "Numbered list", run: () => command("insertOrderedList") },
            { label: "Clear formatting", run: () => command("removeFormat") },
          ]],
        ] as [DocMenu, string, DocMenuItem[]][])
      : []),
    ["tools", "Tools", [
      ...(props.versionCompare ? [{ label: "Comments", pressed: commentsOpen, run: () => setCommentsOpen((open) => !open) }] : []),
      { label: "People on this report", run: () => setPeopleOpen(true) },
    ]],
  ];

  return createPortal(
    <div
      className="section-workspace-backdrop app2-report-builder"
      role="dialog"
      aria-modal="true"
      aria-hidden={props.suspended || undefined}
      style={props.suspended ? { visibility: "hidden", pointerEvents: "none" } : undefined}
      aria-label={`${editMode ? "Edit" : "Review"} ${title}`}
    >
      <section
        ref={shellRef}
        data-format-host="true"
        className={`section-workspace-shell doc-shell${maximized ? " maximized" : ""}${props.workspaceVariant === "assignment-report" ? " assignment-report-v2" : ""}${props.workspaceVariant === "task-report" ? " task-report-builder-v1 task-report-builder-refined" : ""}`}
        data-workspace-variant={props.workspaceVariant || "default"}
      >
        <header className="doc-topbar">
          {/* A labelled way back, on the left: a lone × at the top right read as the window's own close. */}
          <button type="button" className="doc-back-button" onClick={() => void requestClose()}>
            ← {props.closeLabel || "Back"}
          </button>
          <button
            type="button"
            className="doc-icon-button"
            aria-label={outlineOpen ? "Hide outline" : "Show outline"}
            aria-pressed={outlineOpen}
            title={outlineOpen ? "Hide outline" : "Show outline"}
            onClick={() => setOutlineOpen((open) => !open)}
          >
            ☰
          </button>
          <div className="doc-topbar-title">
            <h2 title={documentTitle}>{documentTitle}</h2>
            <p>
              <span className={`doc-state doc-state-${status.toLowerCase().replaceAll(" ", "-")}`}>
                {editMode ? status : `${status} · Read only`}
              </span>
              {live ? (
                <span
                  className={`live-document__status live-document__status--${liveStatus ? statusTone(liveStatus) : "saving"}`}
                  role="status"
                  aria-live="polite"
                  data-testid="live-document-status"
                >
                  {liveStatus ?? "Opening…"}
                </span>
              ) : (
                editMode && saveStateText && (
                  <span className={`doc-save-state doc-save-state-${saveState}`} role="status" aria-live="polite">
                    {saveStateText}
                  </span>
                )
              )}
              {documentSubtitle && <span className="doc-context" title={documentSubtitle}>{documentSubtitle}</span>}
            </p>
            <nav className="doc-menubar" aria-label="Menu">
              {menuBar.map(([key, label, items]) => (
                <span key={key} className="doc-menu-anchor">
                  <button type="button" className="doc-menubar-button" aria-haspopup="menu" aria-expanded={openMenu === key} onMouseDown={keepSelection} onClick={() => toggleMenu(key)}>
                    {label}
                  </button>
                  {openMenu === key && (
                    <div className="doc-popover doc-menu" role="menu" aria-label={label}>
                      {items.map((item, index) =>
                        item === "divider" ? (
                          <hr key={`divider-${index}`} />
                        ) : (
                          <button
                            key={item.label}
                            type="button"
                            role="menuitem"
                            aria-pressed={item.pressed}
                            disabled={Boolean(item.disabled)}
                            title={item.disabled || undefined}
                            onMouseDown={keepSelection}
                            onClick={() => {
                              setOpenMenu(null);
                              item.run();
                            }}
                          >
                            <span>{item.label}</span>
                            {item.hint && <kbd>{item.hint}</kbd>}
                          </button>
                        ),
                      )}
                    </div>
                  )}
                </span>
              ))}
            </nav>
          </div>
          {!!reportPeople.length && (
            <div className="doc-people">
              <ul aria-label="People on this report">
                {reportPeople.map((person) => (
                  <li
                    key={person.key}
                    className="doc-avatar"
                    data-presence={person.presence}
                    style={{ backgroundColor: person.colour }}
                    title={`${person.name} · ${person.role}${person.presence === "unknown" ? "" : ` · ${person.presence === "online" ? "online" : "offline"}`}`}
                  >
                    <span aria-hidden="true">{initialsOf(person.name)}</span>
                    <span className="doc-visually-hidden">
                      {person.name}, {person.role}
                      {person.presence === "unknown" ? "" : person.presence === "online" ? ", online" : ", offline"}
                    </span>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="doc-people-button"
                aria-expanded={peopleOpen}
                onClick={() => setPeopleOpen((open) => !open)}
              >
                {live ? `${onlineCount} online` : "People"}
              </button>
              {peopleOpen && (
                <div className="doc-popover doc-people-panel" role="dialog" aria-label="People on this report">
                  <ul>
                    {reportPeople.map((person) => (
                      <li key={person.key}>
                        <i className="doc-avatar" data-presence={person.presence} style={{ backgroundColor: person.colour }} aria-hidden="true">
                          {initialsOf(person.name)}
                        </i>
                        <span>
                          <strong>{person.name}{person.isMe ? " (you)" : ""}</strong>
                          <small>
                            {person.role}
                            {person.presence === "online"
                              ? ` · online${person.sectionTitle ? ` · in ${person.sectionTitle}` : ""}`
                              : person.presence === "offline"
                                ? " · offline"
                                : ""}
                          </small>
                        </span>
                      </li>
                    ))}
                  </ul>
                  {editMode && isTaskReport && (
                    <TaskReportReviewerPicker
                      options={props.reviewerOptions || []}
                      value={reviewerId}
                      busy={busy || workflowBusy}
                      onChange={(nextReviewerId) => persistTaskReviewerChoice(nextReviewerId)}
                      label="Reviewer for this Task Report"
                    />
                  )}
                  {editMode && !isTaskReport && props.onSubmitForReview && !props.reviewerLocked && (
                    <label className="doc-field">
                      <span>Reviewer</span>
                      <select aria-label="Reviewer" value={reviewerId} onChange={(event) => setReviewerId(event.target.value)}>
                        <option value="">Select reviewer</option>
                        {props.reviewerOptions?.map((reviewer) => (
                          <option key={reviewer.id} value={reviewer.id}>
                            {reviewer.name} — {reviewer.role}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {editMode && props.onSubmitForReview && props.submissionNoteEnabled !== false && (
                    <label className="doc-field">
                      <span>Note to the reviewer (optional)</span>
                      <input value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} />
                    </label>
                  )}
                  {props.reviewerOptionsError && (
                    <p className="doc-field-error" role="alert">
                      Reviewers could not be loaded: {props.reviewerOptionsError}{" "}
                      <button title={whyDisabled(props.reviewerOptionsLoading, [props.reviewerOptionsLoading, "Please wait: loading reviewers."])} type="button" disabled={props.reviewerOptionsLoading} onClick={props.onRetryReviewerOptions}>
                        {props.reviewerOptionsLoading ? "Retrying…" : "Retry"}
                      </button>
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="doc-topbar-actions">
            {props.externalReport && props.onOpenExternalReport && (
              <button title={whyDisabled(busy || workflowBusy, [busy || workflowBusy, "Please wait: the last action is still finishing."])} type="button" disabled={busy || workflowBusy} onClick={() => void props.onOpenExternalReport?.()}>
                Open Imported Report
              </button>
            )}
            {editMode && !live && !isTaskReport && (
              <button title={whyDisabled(busy || workflowBusy, [busy || workflowBusy, "Please wait: the last action is still finishing."])} type="button" className="report-action-save" disabled={busy || workflowBusy} onClick={handleSaveDraft}>
                Save Draft
              </button>
            )}
            <button title={whyDisabled(busy || workflowBusy, [busy || workflowBusy, "Please wait: the last action is still finishing."])}
              type="button"
              className="doc-preview-button"
              disabled={busy || workflowBusy}
              onClick={() => {
                if (isTaskReport) {
                  handlePreview();
                  return;
                }
                if (props.onPreviewReport && !preview) {
                  void runFooterAction(props.onPreviewReport, "The report preview could not be opened.");
                  return;
                }
                setPreview((current) => !current);
              }}
            >
              {workflowAction === "preview" ? "Opening..." : preview ? "Back to editing" : "Preview"}
            </button>
            {editMode && props.onSubmitForReview && (isTaskReport || props.canSubmitForReview) && (
              <button
                type="button"
                className="report-action-submit primary"
                disabled={busy || workflowBusy}
                aria-disabled={submissionBlockers.length > 0}
                title={submissionBlockers.length ? submissionBlockerMessage : "Submit the completed report to the selected reviewer."}
                onClick={submitForReview}
              >
                {workflowBusy ? "Working..." : submissionBlockers.length ? "Submit to Reviewer" : submissionActionLabel}
              </button>
            )}
            {editMode && !preview && props.onProceedForReview && !props.onSubmitForReview && (
              <button
                type="button"
                className="primary"
                disabled={busy || workflowBusy}
                aria-disabled={props.canSubmitForReview === false}
                title={
                  props.canSubmitForReview === false
                    ? "Only the research lead, a report builder or a manager can send the report to review."
                    : "Save this section and go to the Review stage."
                }
                onClick={() => {
                  if (props.canSubmitForReview === false) {
                    setWorkflowTone("info");
                    setWorkflowMessage("Only the research lead, a report builder or a manager can send the report to review.");
                    return;
                  }
                  void runFooterAction(props.onProceedForReview!, "The review stage could not be opened.");
                }}
              >
                Proceed to Review
              </button>
            )}
            <button type="button" className="doc-text-button" aria-pressed={maximized} onClick={toggleMaximized}>
              {maximized ? "Exit full screen" : "Full screen"}
            </button>
          </div>
        </header>
        {editMode && !preview && (
          <nav className="doc-tools" aria-label="Formatting">
            <button type="button" aria-label="Undo" title="Undo (Ctrl+Z)" onMouseDown={keepSelection} onClick={() => command("undo")}>↶</button>
            <button type="button" aria-label="Redo" title="Redo (Ctrl+Y)" onMouseDown={keepSelection} onClick={() => command("redo")}>↷</button>
            <span className="doc-tools-divider" aria-hidden="true" />
            <select
              aria-label="Text style"
              title="Text style"
              value=""
              onChange={(event) => {
                if (event.target.value) command("formatBlock", event.target.value);
                event.target.value = "";
              }}
            >
              <option value="">Text style</option>
              <option value="p">Normal text</option>
              <option value="h2">Heading</option>
              <option value="h3">Subheading</option>
              <option value="h4">Minor heading</option>
              <option value="blockquote">Quote</option>
            </select>
            {live && (
              <select
                aria-label="Font size"
                title="Font size: select the words first"
                className="doc-tools-font-size"
                value=""
                onChange={(event) => {
                  command("fontSize", event.target.value === "default" ? "" : event.target.value);
                  event.target.value = "";
                }}
              >
                <option value="">Size</option>
                <option value="default">Default</option>
                {[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32].map((size) => <option key={size} value={size}>{size} pt</option>)}
              </select>
            )}
            {live && (
              <select
                aria-label="Font"
                title="Font: select the words first"
                className="doc-tools-font-family"
                value=""
                onChange={(event) => {
                  command("fontFamily", event.target.value === "default" ? "" : event.target.value);
                  event.target.value = "";
                }}
              >
                <option value="">Font</option>
                <option value="default">Default</option>
                {FONT_FAMILIES.map((font) => <option key={font.name} value={font.name} style={{ fontFamily: font.css }}>{font.name}</option>)}
              </select>
            )}
            <span className="doc-tools-divider" aria-hidden="true" />
            <button type="button" aria-label="Bold" title="Bold (Ctrl+B)" data-format-button="bold" aria-pressed={on("bold")} className={on("bold") ? "is-on" : undefined} onMouseDown={keepSelection} onClick={() => command("bold")}><b>B</b></button>
            <button type="button" aria-label="Italic" title="Italic (Ctrl+I)" data-format-button="italic" aria-pressed={on("italic")} className={on("italic") ? "is-on" : undefined} onMouseDown={keepSelection} onClick={() => command("italic")}><i>I</i></button>
            <button type="button" aria-label="Underline" title="Underline (Ctrl+U)" data-format-button="underline" aria-pressed={on("underline")} className={on("underline") ? "is-on" : undefined} onMouseDown={keepSelection} onClick={() => command("underline")}><u>U</u></button>
            <button type="button" aria-label="Strikethrough" title="Strikethrough" data-format-button="strikethrough" aria-pressed={on("strike")} className={on("strike") ? "is-on" : undefined} onMouseDown={keepSelection} onClick={() => command("strikeThrough")}><s>S</s></button>
            {live && (
              <>
                <button type="button" aria-label="Superscript" title="Superscript" aria-pressed={on("superscript")} className={on("superscript") ? "is-on" : undefined} onMouseDown={keepSelection} onClick={() => command("superscript")}>x<sup>2</sup></button>
                <button type="button" aria-label="Subscript" title="Subscript" aria-pressed={on("subscript")} className={on("subscript") ? "is-on" : undefined} onMouseDown={keepSelection} onClick={() => command("subscript")}>x<sub>2</sub></button>
                <ColourMenu label="Text colour" icon={<span className="doc-colour-icon">A</span>} colours={TEXT_COLOURS} clearLabel="Automatic" onPick={(hex) => command("textColour", hex)} keepSelection={keepSelection} />
                <ColourMenu label="Highlight" icon={<span className="doc-colour-icon doc-highlight-icon">ab</span>} colours={HIGHLIGHT_COLOURS} clearLabel="No highlight" onPick={(hex) => command("highlight", hex)} keepSelection={keepSelection} />
              </>
            )}
            <button type="button" aria-label="Link" title="Link: select the words first (clear the address to remove a link)" onMouseDown={keepSelection} onClick={createEditorLink}>🔗</button>
            {linkDraft !== null && (
              <span className="inline-link-editor">
                <input
                  autoFocus
                  aria-label="Link address"
                  value={linkDraft}
                  onChange={(event) => setLinkDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") { event.preventDefault(); applyEditorLink(); }
                    if (event.key === "Escape") { event.preventDefault(); setLinkDraft(null); }
                  }}
                />
                <button type="button" onMouseDown={keepSelection} onClick={applyEditorLink}>Apply</button>
                <button type="button" aria-label="Cancel link" onClick={() => setLinkDraft(null)}>×</button>
              </span>
            )}
            <span className="doc-tools-divider" aria-hidden="true" />
            <button type="button" aria-label="Bulleted list" title="Bulleted list" data-format-button="bullet" aria-pressed={on("bulletList")} className={on("bulletList") ? "is-on" : undefined} onMouseDown={keepSelection} onClick={() => command("insertUnorderedList")}>••</button>
            <button type="button" aria-label="Numbered list" title="Numbered list" data-format-button="number" aria-pressed={on("orderedList")} className={on("orderedList") ? "is-on" : undefined} onMouseDown={keepSelection} onClick={() => command("insertOrderedList")}>1.</button>
            <button type="button" aria-label="Decrease indent" title="Decrease indent" onMouseDown={keepSelection} onClick={() => command("outdent")}>⇤</button>
            <button type="button" aria-label="Increase indent" title="Increase indent" onMouseDown={keepSelection} onClick={() => command("indent")}>⇥</button>
            <select
              aria-label="Alignment"
              title="Alignment: applies to the paragraph with the cursor"
              value={formats ? { left: "justifyLeft", center: "justifyCenter", right: "justifyRight", justify: "justifyFull" }[formats.align] : ""}
              onChange={(event) => {
                if (event.target.value) command(event.target.value);
              }}
            >
              <option value="" disabled>Align</option>
              <option value="justifyLeft">Left</option>
              <option value="justifyCenter">Centre</option>
              <option value="justifyRight">Right</option>
              <option value="justifyFull">Justified</option>
            </select>
            <span className="doc-tools-divider" aria-hidden="true" />
            <button type="button" aria-label="Insert image" title="Insert image" onClick={() => imageInputRef.current?.click()}>🖼</button>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              hidden
              onChange={(event) => {
                insertImage(event.target.files?.[0]);
                event.currentTarget.value = "";
              }}
            />
            <span className="doc-menu-anchor">
              <button type="button" aria-label="Table" title="Table" aria-expanded={openMenu === "table"} onMouseDown={keepSelection} onClick={() => toggleMenu("table")}>
                ▦ ▾
              </button>
              {openMenu === "table" && (
                <div className="doc-popover doc-menu" role="menu" aria-label="Table">
                  {TABLE_COMMANDS.map(([name, label]) => (
                    <button key={name} type="button" role="menuitem" onMouseDown={keepSelection} onClick={() => { setOpenMenu(null); command(name); }}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </span>
            <button type="button" aria-label="Clear formatting" title="Clear formatting" onMouseDown={keepSelection} onClick={() => command("removeFormat")}>T̸</button>
            <span className="doc-tools-spacer" />
            <button type="button" aria-label="Find and replace" title="Find and replace (Ctrl+F)" aria-pressed={findOpen} onClick={() => setFindOpen((open) => !open)}>🔍</button>
            {props.versionCompare && (
              <button
                type="button"
                aria-label="Comments"
                title="Comments on passages of this report"
                aria-pressed={commentsOpen}
                onMouseDown={keepSelection}
                onClick={() => setCommentsOpen((value) => !value)}
              >
                💬{openCommentCount ? <span className="doc-count">{openCommentCount}</span> : null}
              </button>
            )}
            {live ? (
              <button type="button" aria-label="Versions" title="Version history" aria-expanded={versionsOpen} onClick={() => setVersionsOpen((open) => !open)}>
                🕘
              </button>
            ) : (
              props.versionCompare && (
                <button type="button" aria-label="Compare versions" title="See what changed between submitted versions and the current draft" onClick={() => setCompareOpen(true)}>
                  🕘
                </button>
              )
            )}
            <input
              ref={reportImportInputRef}
              hidden
              type="file"
              accept=".pdf,.doc,.docx,.html,.htm,.txt,.md,.markdown"
              onChange={(event) => {
                void importReport(event.target.files?.[0]);
                event.currentTarget.value = "";
              }}
            />
            {props.canImportExternalReport && (
              <input
                ref={externalReportInputRef}
                hidden
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void importExternalReport(file);
                }}
              />
            )}
          </nav>
        )}
        {editMode && !preview && findOpen && (
          <div className="doc-subbar find-replace-tools" role="search" aria-label="Find and replace">
            <input
              ref={findInputRef}
              autoFocus
              value={find}
              placeholder="Find in the report"
              aria-label="Find in this section"
              onChange={(event) => { setFind(event.target.value); setFindStatus(""); }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  runFind(event.shiftKey);
                }
                if (event.key === "Escape") setFindOpen(false);
              }}
            />
            <button type="button" aria-label="Previous match" title="Previous match (Shift+Enter)" onMouseDown={keepSelection} onClick={() => runFind(true)}>↑</button>
            <button type="button" aria-label="Next match" title="Next match (Enter)" onMouseDown={keepSelection} onClick={() => runFind()}>↓</button>
            <input
              value={replaceText}
              placeholder="Replace with"
              aria-label="Replace with"
              onChange={(event) => setReplaceText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  replaceCurrent();
                }
              }}
            />
            <button title={whyDisabled(!find.trim(), [!find.trim(), "Type the text to find first."])} type="button" onMouseDown={keepSelection} onClick={replaceCurrent} disabled={!find.trim()}>Replace</button>
            <button title={whyDisabled(!find.trim(), [!find.trim(), "Type the text to find first."])} type="button" onMouseDown={keepSelection} onClick={replaceEvery} disabled={!find.trim()}>Replace all</button>
            {findStatus && <small role="status">{findStatus}</small>}
            <button type="button" className="doc-icon-button" aria-label="Close find" onClick={() => setFindOpen(false)}>×</button>
          </div>
        )}
        {editMode && !preview && selectedImage && (
          <div className="doc-subbar image-tools" aria-label="Selected image">
            <small>Image</small>
            <button type="button" onClick={() => setImageWidth("40%")}>Small</button>
            <button type="button" onClick={() => setImageWidth("70%")}>Medium</button>
            <button type="button" onClick={() => setImageWidth("100%")}>Full width</button>
            <span className="doc-tools-divider" aria-hidden="true" />
            <button type="button" title="Align image left" onClick={() => alignImage("left")}>Left</button>
            <button type="button" title="Centre image" onClick={() => alignImage("center")}>Centre</button>
            <button type="button" title="Align image right" onClick={() => alignImage("right")}>Right</button>
            <span className="doc-tools-divider" aria-hidden="true" />
            <button
              type="button"
              onClick={() => {
                imageToReplaceRef.current = selectedImage;
                imageInputRef.current?.click();
              }}
            >
              Replace
            </button>
            <button
              type="button"
              onClick={() => {
                const alt = window.prompt("Describe this image for accessibility", selectedImage.alt);
                if (alt !== null) {
                  reportEditorRef.current?.updateImage(selectedImage, { alt: alt.trim() });
                  selectReportImage(null);
                }
              }}
            >
              Alt text
            </button>
            <button
              type="button"
              className="image-remove"
              onClick={() => {
                reportEditorRef.current?.removeImage(selectedImage);
                selectReportImage(null);
              }}
            >
              Remove
            </button>
          </div>
        )}
        {props.lockNotice && <LockedNotice {...props.lockNotice} />}
        {noticeText && (
          <div className={`doc-notice ${noticeTone}`} role={noticeTone === "error" ? "alert" : "status"} aria-live="polite">
            <span>{noticeText}</span>
            <button type="button" className="doc-icon-button" aria-label="Dismiss" onClick={dismissNotice}>×</button>
          </div>
        )}
        {live && versionsOpen && (
          <Suspense fallback={<div className="report-loading">Loading versions…</div>}>
            <VersionHistoryPanel
              documentId={live.documentId}
              token={live.token}
              editorRef={liveHandleRef}
              canRestore={live.canManage}
              canSave={editMode}
              onRestored={live.onDocumentChanged}
            />
          </Suspense>
        )}
        {live && liveTemplateChoice && (
          <Suspense fallback={null}>
            <TemplateChangeDialog
              documentId={live.documentId}
              token={live.token}
              templates={(props.templateOptions || []).map((template) => ({
                id: template.id,
                name: template.name,
                sections: (template.sections || []).map((section) => ({ key: section.key, title: section.title })),
              }))}
              currentTemplateId={live.templateId}
              editorRef={liveHandleRef}
              initialTemplateId={liveTemplateChoice}
              onChanged={live.onDocumentChanged}
              onDone={({ changed }) => {
                setLiveTemplateChoice(null);
                if (changed) live.onDocumentChanged();
              }}
            />
          </Suspense>
        )}
        <div
          className={`section-document-stage${blankDocumentMode ? " blank-document-mode" : ""}`}
        >
          {outlineOpen && (
            <aside
              className="doc-toc"
              aria-label={isTaskReport ? "Task report outline" : "Report outline"}
            >
              <header className="doc-toc-head">
                <h3>Outline</h3>
                {!!displayedOutline?.length && outlineWritten !== null && (
                  <small>{outlineWritten} of {displayedOutline.length} written</small>
                )}
                {!!displayedOutline?.length && outlineWritten === null && <small>{displayedOutline.length} sections</small>}
              </header>
              {!!displayedOutline?.length && outlineWritten !== null && (
                <div className="doc-toc-progress" role="progressbar" aria-label="Sections written" aria-valuemin={0} aria-valuemax={displayedOutline.length} aria-valuenow={outlineWritten}>
                  <i style={{ width: `${Math.round((outlineWritten / displayedOutline.length) * 100)}%` }} />
                </div>
              )}
              {displayedOutline?.length ? (
                <>
                <ol>
                  {displayedOutline.map((section, index) => {
                    const here = livePeers.filter((peer) => peer.sectionId === section.id);
                    const current = section.id === (live || isTaskReport ? activeOutlineSectionId : props.currentSectionId);
                    return (
                      <li key={section.id}>
                        <button
                          type="button"
                          className={current ? "active" : ""}
                          aria-current={current ? "location" : undefined}
                          onClick={() =>
                            live || isTaskReport
                              ? navigateToOutlineSection(section)
                              : void props.onSelectSection?.(section.id, currentEditorValue())
                          }
                        >
                          {typeof section.words === "number" ? (
                            <i className={`doc-toc-dot${section.words > 0 ? " written" : ""}`} aria-hidden="true" />
                          ) : null}
                          <b>{index + 1}</b>
                          <span>{section.title}</span>
                          {typeof section.words === "number" && (
                            <small className="doc-toc-words">{section.words ? `${section.words} w` : "empty"}</small>
                          )}
                          {!live && section.status && <small data-status={section.status}>{section.status}</small>}
                          {!!here.length && (
                            <i className="doc-toc-presence" aria-label={`${here.map((peer) => peer.name).join(", ")} ${here.length === 1 ? "is" : "are"} here`}>
                              {here.slice(0, 3).map((peer) => (
                                <i key={peer.clientId} style={{ backgroundColor: peer.colour }} title={`${peer.name} is here`}>
                                  {initialsOf(peer.name)}
                                </i>
                              ))}
                            </i>
                          )}
                        </button>
                        {current && !!section.headings?.length && (
                          <ul className="doc-toc-sub">
                            {section.headings.map((heading, headingIndex) => (
                              <li key={`${heading.title}-${headingIndex}`}>
                                <button type="button" className={heading.level > 3 ? "deep" : ""} onClick={() => scrollToSubheading(section.id, headingIndex)}>
                                  {heading.title}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ol>
                {nextEmptySection && editMode && (
                  <button type="button" className="doc-link-button doc-toc-next" onClick={() => navigateToOutlineSection(nextEmptySection)}>
                    Go to next empty section →
                  </button>
                )}
                </>
              ) : (
                <p className="doc-toc-empty" data-empty-outline="">
                  {blankDocumentMode ? "Blank document: no template sections." : "Headings you add appear here."}
                </p>
              )}
              {!!props.linkedWorkItems?.length && editMode && (
                <section className="doc-toc-linked" aria-label={`${props.linkedWorkLabel || "Add from task"} to this section`}>
                  <h3>{props.linkedWorkLabel || "Add from task"}</h3>
                  <select
                    aria-label={props.linkedWorkPlaceholder || "Completed assignment task"}
                    value={linkedWorkItemId}
                    onChange={(event) => {
                      setLinkedWorkItemId(event.target.value);
                      setLinkedWorkError("");
                    }}
                  >
                    <option value="">{props.linkedWorkPlaceholder || "Choose completed task"}</option>
                    {props.linkedWorkItems.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                        {item.status ? ` — ${item.status}` : ""}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Destination report section"
                    value={linkedWorkSectionId}
                    onChange={(event) => {
                      setLinkedWorkSectionId(event.target.value);
                      setLinkedWorkError("");
                    }}
                  >
                    <option value="">Choose report section</option>
                    {props.outlineSections?.map((item) => (
                      <option key={item.id} value={item.id}>{item.title}</option>
                    ))}
                  </select>
                  {props.onInsertLinkedWorkItem && (
                    <button
                      type="button"
                      className="doc-link-button"
                      disabled={!linkedWorkItemId || !linkedWorkSectionId || insertingLinkedWork}
                      title={!linkedWorkItemId || !linkedWorkSectionId ? "Choose a task and a report section first." : undefined}
                      onClick={() => void insertLinkedWork()}
                    >
                      {insertingLinkedWork
                        ? "Adding…"
                        : `${props.linkedWorkActionLabel || "Add to"} ${props.outlineSections?.find((item) => item.id === linkedWorkSectionId)?.title || "report section"}`}
                    </button>
                  )}
                  {linkedWorkError && <small className="workspace-linked-work-error">{linkedWorkError}</small>}
                </section>
              )}
              {(!!props.templateOptions?.length || !!props.reportTemplateOptions?.length) && editMode && (
                <details className="doc-toc-settings" open={settingsOpen ?? !(live ? live.templateId : selectedTemplateId)} onToggle={(event) => setSettingsOpen(event.currentTarget.open)}>
                  <summary>Template and structure</summary>
                {!!props.templateOptions?.length && editMode && (
                  <section className="doc-toc-template" aria-label="Template">
                    <label className="doc-field">
                      <span>Template</span>
                      <select
                        aria-label="Document template"
                        value={live ? live.templateId || "" : selectedTemplateId}
                        disabled={Boolean(live && !live.canManage)}
                        title={live && !live.canManage ? "Only the report owner or their manager can change the template." : undefined}
                        onChange={(event) => void selectTemplate(event.target.value)}
                      >
                        <option value="">{live ? "No template" : "Select approved template"}</option>
                        {!live && <option value="__blank__">Blank document (no template)</option>}
                        {props.templateOptions.map((template) => (
                          <option key={template.id} value={template.id}>
                            {template.name}
                          </option>
                        ))}
                        <option value="__download__">Download the template</option>
                      </select>
                    </label>
                    {!live && isTaskReport && selectedTemplate?.sections?.length ? (
                      <button
                        type="button"
                        className="doc-link-button"
                        onClick={() => void applySelectedTemplateStructure()}
                        title="Add any missing template headings to the end of the current document"
                      >
                        Insert missing headings
                      </button>
                    ) : null}
                  </section>
                )}
                {!!props.reportTemplateOptions?.length && editMode && (
                  <section className="doc-toc-template" aria-label="Report structure">
                    <label className="doc-field">
                      <span>Structure</span>
                      <select
                        aria-label="Report structure template"
                        value={reportTemplateKey}
                        disabled={reportTemplateBusy}
                        onChange={(event) => {
                          setReportTemplateKey(event.target.value);
                          setReportTemplateMessage("");
                        }}
                      >
                        <option value="">Choose report structure</option>
                        {props.reportTemplateOptions.map((template) => (
                          <option key={template.key} value={template.key}>
                            {template.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button title={whyDisabled(!reportTemplateKey || reportTemplateBusy, [reportTemplateBusy, "Please wait: applying."], [!reportTemplateKey, "Choose a report structure first."])}
                      type="button"
                      className="doc-link-button"
                      disabled={!reportTemplateKey || reportTemplateBusy}
                      onClick={() => void applyReportStructure()}
                    >
                      {reportTemplateBusy ? "Applying..." : "Apply to outline"}
                    </button>
                    {reportTemplateMessage && <small role="status">{reportTemplateMessage}</small>}
                  </section>
                )}
                </details>
              )}
            </aside>
          )}
          <main ref={stageMainRef} onScroll={followScroll}>
            <div className="a4-document-page">
              {!live && props.workspaceVariant === "assignment-report" && props.sectionNumber === 1 && props.documentFrameMeta && (
                <section className="assignment-report-document-control" aria-label="Document control">
                  <div className="assignment-report-document-control-heading">
                    <div className="assignment-report-psc-brand">
                      <img src="/psc-logo.png" alt="Public Service Commission logo" />
                      <span>PUBLIC SERVICE COMMISSION<small>RESEARCH DEPARTMENT</small></span>
                    </div>
                    <strong>DOCUMENT CONTROL</strong>
                  </div>
                  <dl>
                    <div><dt>Report reference</dt><dd>{props.documentFrameMeta.reference || "Not recorded"}</dd></div>
                    <div><dt>Assignment</dt><dd>{props.documentFrameMeta.assignment || "Not specified"}</dd></div>
                    <div><dt>Prepared by</dt><dd>{props.documentFrameMeta.preparedBy || "Not recorded"}</dd></div>
                    <div><dt>Reviewer</dt><dd>{props.documentFrameMeta.reviewer || "Not assigned"}</dd></div>
                    <div><dt>Version</dt><dd>{props.documentFrameMeta.version || "1"}</dd></div>
                    <div><dt>Status</dt><dd>{props.documentFrameMeta.status || "Draft"}</dd></div>
                    <div><dt>Classification</dt><dd>{props.documentFrameMeta.classification || "Official"}</dd></div>
                    <div><dt>Last updated</dt><dd>{props.documentFrameMeta.savedAt || "Not saved yet"}</dd></div>
                  </dl>
                </section>
              )}
              {live && props.memoHeading ? (
                <MemoHeading fields={props.memoHeading} />
              ) : live && props.documentFrameMeta ? (
                <DocumentControl
                  documentId={live.documentId}
                  token={live.token}
                  title={reportTitle || title}
                  kicker={props.workspaceVariant === "assignment-report" ? "Assignment report" : props.workspaceVariant === "research-report" ? "Research report" : isTaskReport ? "Task report" : "Report"}
                  meta={props.documentFrameMeta}
                />
              ) : props.workspaceVariant === "task-report" &&
              props.reportDocumentMode === "blank" ? (
                <section className="task-report-document-frame app2-task-report-draft">
                <div className="app2-psc-report-brand" aria-label="Public Service Commission">
                  <img src="/psc-logo.png" alt="Public Service Commission logo" />
                  <div>
                    <strong>PUBLIC SERVICE COMMISSION</strong>
                    <span>RESEARCH DEPARTMENT</span>
                  </div>
                </div>
                  <p className="app2-task-report-kicker">TASK REPORT · WORKING DRAFT</p>
                  <h1 className="app2-task-report-title">{reportTitle}</h1>
                  <div className="app2-task-report-meta">
                    <p className="app2-task-report-meta-item">
                      <strong>Reference:</strong>
                      <span>{props.documentFrameMeta?.reference || "Not recorded"}</span>
                    </p>
                    <p className="app2-task-report-meta-item">
                      <strong>Assignment:</strong>
                      <span>{props.documentFrameMeta?.assignment || "Not specified"}</span>
                    </p>
                    <p className="app2-task-report-meta-item">
                      <strong>Prepared by:</strong>
                      <span>{props.documentFrameMeta?.preparedBy || "Not recorded"}</span>
                    </p>
                    <p className="app2-task-report-meta-item">
                      <strong>Status:</strong>
                      <span>{props.documentFrameMeta?.status || "Draft"}</span>
                    </p>
                    <p className="app2-task-report-meta-item">
                      <strong>Saved:</strong>
                      <span>{props.documentFrameMeta?.savedAt || "Not saved yet"}</span>
                    </p>
                  </div>

                </section>
              ) : !blankDocumentMode && !live ? (
                <header className="a4-document-header">
                  <h1>{title}</h1>
                </header>
              ) : null}
              {live ? (
                <div className="doc-template-style" style={templateStyleVariables(live.templateStyle)}>
                <Suspense fallback={<div className="app2-report-editor-engine app2-report-editor-engine-loading" role="status">Loading report editor…</div>}>
                  <LiveDocumentEditor
                    documentId={live.documentId}
                    token={live.token}
                    user={live.user}
                    ariaLabel={`${reportTitle || title || "Report"} editor`}
                    onSectionsChange={setLiveSections}
                    onFormatsChange={setFormats}
                    onStatus={setLiveStatus}
                    onPeersChange={setLivePeers}
                    statusBar={false}
                    onHasTextChange={setLiveHasText}
                    ref={(handle: LiveDocumentEditorHandle | null) => {
                      liveHandleRef.current = handle;
                      reportEditorRef.current = handle ? reportEditorAdapter(handle) : null;
                      // The e2e tests drive the editor through this (development builds only).
                      if (import.meta.env.DEV) (window as unknown as { liveDocumentEditor?: LiveDocumentEditorHandle | null }).liveDocumentEditor = handle;
                    }}
                  />
                </Suspense>
                </div>
              ) : null}
              <span className="a4-page-number">
                Page {editMode ? currentPage : 1} of {totalPages}
              </span>
            </div>
          </main>
        </div>
        {!live && (
        <footer className={props.workspaceVariant === "task-report" ? "task-report-footer" : undefined}>
          <span>
            {editMode
              ? props.workspaceVariant === "research-report"
                ? // Sections have a size limit on the stored HTML, which images and tables inflate.
                  `${blankDocumentText.length.toLocaleString()} text characters · ${props.value.length.toLocaleString()} editor HTML characters`
                : `${blankDocumentText.length.toLocaleString()} characters · ${totalPages} page${totalPages === 1 ? "" : "s"}`
              : "Read-only report preview"}
          </span>
          <div className="section-footer-navigation">
            {preview && props.onProceedForReview && (
              <>
                <button
                  type="button"
                  className="secondary research-preview-back"
                  onClick={() => setPreview(false)}
                >
                  Back to Editing
                </button>
                <button title={whyDisabled(busy || workflowBusy, [busy || workflowBusy, "Please wait: the last action is still finishing."])}
                  type="button"
                  className="research-preview-proceed"
                  disabled={busy || workflowBusy}
                  onClick={() =>
                    void props.onProceedForReview?.(
                      currentEditorValue(),
                    )
                  }
                >
                  Proceed for Review
                </button>
              </>
            )}
            {!preview && props.workspaceVariant !== "task-report" && !blankDocumentMode && props.onPrevious && (
              <button
                type="button"
                className="report-footer-prev secondary"
                disabled={!props.canGoPrevious || busy || workflowBusy}
                title={
                  props.canGoPrevious
                    ? "Save this section and open the previous section."
                    : "This is the first report section."
                }
                onClick={() =>
                  void runFooterAction(
                    props.onPrevious!,
                    "The previous report section could not be opened.",
                    true,
                  )
                }
              >
                ← Previous section
              </button>
            )}
            {!preview && props.workspaceVariant !== "task-report" && !blankDocumentMode && props.onNext && (
              <button
                type="button"
                className="report-footer-next secondary"
                disabled={!props.canGoNext || busy || workflowBusy}
                title={
                  props.canGoNext
                    ? "Save this section and open the next section."
                    : "This is the final report section."
                }
                onClick={() =>
                  void runFooterAction(
                    props.onNext!,
                    "The next report section could not be opened.",
                    true,
                  )
                }
              >
                Next section →
              </button>
            )}
            {props.onOpenFinalDocument && (
              <button title={whyDisabled(busy || workflowBusy, [busy || workflowBusy, "Please wait: the last action is still finishing."])}
                type="button"
                className="secondary final-document-link"
                disabled={busy || workflowBusy}
                onClick={() =>
                  void runFooterAction(
                    props.onOpenFinalDocument!,
                    "The report PDF could not be downloaded.",
                  )
                }
              >
                {props.finalDocumentLabel || "Download"}
              </button>
            )}
            {!preview && editMode && props.workspaceVariant !== "task-report" && props.onMarkReady && (
              <button
                type="button"
                className="secondary mark-ready-button"
                disabled={busy || markingReady}
                title={props.canMarkReady === false ? "Add content before marking this section Ready." : "Save this section and mark it Ready."}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setMarkingReady(true);
                  void Promise.resolve(
                    props.onMarkReady?.(
                      currentEditorValue(),
                    ),
                  ).finally(() => setMarkingReady(false));
                }}
              >
                {busy || markingReady ? "Marking Ready…" : "Mark Section Ready"}
              </button>
            )}
            {mode === "review" && props.canSendReview && props.onSendReview && (
              <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])}
                type="button"
                disabled={busy}
                onClick={props.onSendReview}
              >
                Send for Review
              </button>
            )}
            {mode === "review" && props.canMarkFinal && props.onMarkFinal && (
              <button title={whyDisabled(busy, [busy, "Please wait: the last action is still finishing."])}
                type="button"
                className="final"
                disabled={busy}
                onClick={props.onMarkFinal}
              >
                Mark Final
              </button>
            )}
          </div>
        </footer>
        )}
      </section>
      {compareOpen && props.versionCompare && (
        <ReportVersionCompare area={props.versionCompare.area} id={props.versionCompare.id} onClose={() => setCompareOpen(false)} />
      )}
      {referencesOpen && props.versionCompare && (
        <ReferencesDialog
          area={props.versionCompare.area}
          id={props.versionCompare.id}
          editable={editMode}
          onInsertCitation={(text) => reportEditorRef.current?.insertText(text) ?? false}
          onInsertBibliography={(html) => reportEditorRef.current?.insertHTML(html) ?? false}
          onClose={() => setReferencesOpen(false)}
        />
      )}
      {commentsOpen && props.versionCompare && (
        <ReportCommentsPanel
          area={props.versionCompare.area}
          id={props.versionCompare.id}
          sectionTitle={title}
          getSelectedText={() => String(window.getSelection() || "")}
          onShowPassage={(quote) => {
            const result = reportEditorRef.current?.find(quote);
            if (!result?.found) { setWorkflowTone("info"); setWorkflowMessage("That passage is not in this section any more. It may have been edited or be in another section."); }
          }}
          onCountChange={setOpenCommentCount}
          onClose={() => setCommentsOpen(false)}
        />
      )}
    </div>,
    document.body,
  );
}

/** A toolbar button that opens a row of colour swatches, as Word's font colour and highlighter do.
 *  Mouse-down keeps the editor's selection, so the colour lands on the selected words. */
function ColourMenu({ label, icon, colours, clearLabel, onPick, keepSelection }: {
  label: string;
  icon: React.ReactNode;
  colours: { name: string; hex: string }[];
  clearLabel: string;
  onPick: (hex: string) => void;
  keepSelection: (event: { preventDefault: () => void }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [last, setLast] = useState(colours[colours.length > 6 ? 4 : 0]?.hex || "");
  // The toolbar scrolls sideways and would clip a panel hanging below it, so the panel floats
  // at the button's position on screen.
  const anchor = useRef<HTMLSpanElement | null>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const rect = anchor.current?.getBoundingClientRect();
    if (rect) setPlace({ top: rect.bottom + 6, left: Math.min(rect.left, window.innerWidth - 220) });
    const close = (event: MouseEvent) => { if (!anchor.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", close); window.removeEventListener("keydown", onKey); };
  }, [open]);
  const pick = (hex: string) => {
    if (hex) setLast(hex);
    setOpen(false);
    onPick(hex);
  };
  return (
    <span className="doc-colour-menu" ref={anchor}>
      <button type="button" aria-label={`${label}: ${colours.find((colour) => colour.hex === last)?.name || ""}`} title={`${label}: select the words first`} onMouseDown={keepSelection} onClick={() => pick(last)}>
        {icon}
        <span className="doc-colour-bar" style={{ background: last }} aria-hidden="true" />
      </button>
      <button type="button" className="doc-colour-more" aria-label={`More ${label.toLowerCase()} options`} aria-expanded={open} onMouseDown={keepSelection} onClick={() => setOpen((value) => !value)}>▾</button>
      {open && (
        <span className="doc-colour-panel" role="menu" aria-label={label} style={place ? { position: "fixed", top: place.top, left: place.left } : undefined}>
          {colours.map((colour) => (
            <button key={colour.hex} type="button" role="menuitem" className="doc-colour-swatch" style={{ background: colour.hex }} aria-label={colour.name} title={colour.name} onMouseDown={keepSelection} onClick={() => pick(colour.hex)} />
          ))}
          <button type="button" role="menuitem" className="doc-colour-clear" onMouseDown={keepSelection} onClick={() => pick("")}>{clearLabel}</button>
        </span>
      )}
    </span>
  );
}

/** CSS variables for a template's look; unset values leave the page's own styles. */
function templateStyleVariables(style?: { fontFamily?: string; headingColour?: string; accentColour?: string }) {
  const variables: Record<string, string> = {};
  const font = FONT_FAMILIES.find((item) => item.name === style?.fontFamily)?.css;
  if (font) variables["--template-font"] = font;
  if (style?.headingColour) variables["--template-heading"] = style.headingColour;
  if (style?.accentColour) variables["--template-accent"] = style.accentColour;
  return variables as React.CSSProperties;
}
