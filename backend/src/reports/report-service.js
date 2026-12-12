import { query, transaction } from "../db.js";
import { audit } from "../audit.js";
import { isManagementRole } from "../auth.js";
import {
  getReportDefinition,
  reportCategories,
  reportRegistry,
} from "./report-registry.js";
import { researchLifecycleStatusSql } from "../research-status.js";

export const REPORT_EXPORT_MAX_ROWS = 25_000;

const rolePermissions = {
  "System Admin": [
    "VIEW_REPORTS",
    "VIEW_OPERATIONAL_REPORTS",
    "VIEW_EXECUTIVE_REPORTS",
    "VIEW_MANAGEMENT_REPORTS",
    "VIEW_AUDIT_REPORTS",
    "VIEW_FELIX_ANALYTICS",
    "GENERATE_REPORTS",
    "EXPORT_REPORTS",
    "MANAGE_REPORT_DEFINITIONS",
    "MANAGE_REPORT_ACCESS",
  ],
  "Deputy Director": [
    "VIEW_REPORTS",
    "VIEW_OPERATIONAL_REPORTS",
    "VIEW_EXECUTIVE_REPORTS",
    "VIEW_MANAGEMENT_REPORTS",
    "VIEW_FELIX_ANALYTICS",
    "GENERATE_REPORTS",
    "EXPORT_REPORTS",
  ],
  "Researcher": [
    "VIEW_REPORTS",
    "VIEW_OPERATIONAL_REPORTS",
    "EXPORT_REPORTS",
  ],
};
export const reportPermissions = (user) =>
  rolePermissions[user.role] || (isManagementRole(user.role) ? rolePermissions["Deputy Director"] : []);
export const canAccessReport = (user, definition) =>
  Boolean(
    definition?.enabled &&
      reportPermissions(user).includes(definition.permission),
  );
export const reportScope = (user) =>
  ['System Admin','Director'].includes(user.role)
    ? { type: "ORGANISATION", division: null, userId: null }
    : ['Deputy Director','Assistant Director'].includes(user.role)
      ? { type: "TEAM", division: user.division, userId: user.id }
      : { type: "OWN", division: user.division, userId: user.id };
const parseFilters = (input, { maxPageSize = 100 } = {}) => {
  const allowedPageSize = Math.min(
    REPORT_EXPORT_MAX_ROWS,
    Math.max(10, Number(maxPageSize) || 100),
  );
  const page = Math.max(1, Number(input.page) || 1);
  let pageSize = Math.min(100, Math.max(10, Number(input.pageSize) || 25));
  if (maxPageSize > 100) {
    pageSize = Math.min(allowedPageSize, Math.max(10, Number(input.pageSize) || 25));
  }
  const from = String(input.from || ""),
    to = String(input.to || "");
  if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from))
    throw Object.assign(new Error("Invalid from date."), { status: 400 });
  if (to && !/^\d{4}-\d{2}-\d{2}$/.test(to))
    throw Object.assign(new Error("Invalid to date."), { status: 400 });
  if (from && to && from > to)
    throw Object.assign(new Error("From date cannot be after to date."), {
      status: 400,
    });
  return {
    from,
    to,
    division: String(input.division || ""),
    status: String(input.status || ""),
    priority: String(input.priority || ""),
    officer: String(input.officer || ""),
    category: String(input.category || ""),
    ageing: String(input.ageing || ""),
    overdue: String(input.overdue || "") === "true",
    search: String(input.search || ""),
    page,
    pageSize,
  };
};
const teamUserIds = placeholder => `(WITH RECURSIVE managed AS(SELECT id FROM users WHERE id=${placeholder} AND active=TRUE UNION ALL SELECT u.id FROM users u JOIN managed m ON u.supervisor_id=m.id WHERE u.active=TRUE) SELECT id FROM managed)`;
const userScopeSql=(scope,alias='u')=>scope.type==='ORGANISATION'?'TRUE':scope.type==='TEAM'?`${alias}.id IN ${teamUserIds('$1')}`:scope.type==='DIRECTORATE'?`${alias}.division=$1`:`${alias}.id=$1`;
const scopeSql = (scope, alias = "a", memberAlias = "am") =>
  scope.type === "ORGANISATION"
    ? { sql: "TRUE", values: [] }
    : scope.type === "DIRECTORATE"
      ? { sql: `${alias}.division=$SCOPE1`, values: [scope.division] }
      : scope.type === "TEAM"
        ? { sql: `(${alias}.created_by IN ${teamUserIds('$SCOPE1')} OR EXISTS(SELECT 1 FROM assignment_members ${memberAlias} WHERE ${memberAlias}.assignment_id=${alias}.id AND ${memberAlias}.user_id IN ${teamUserIds('$SCOPE1')}))`, values: [scope.userId] }
        : {
            sql: `EXISTS(SELECT 1 FROM assignment_members ${memberAlias} WHERE ${memberAlias}.assignment_id=${alias}.id AND ${memberAlias}.user_id=$SCOPE1)`,
            values: [scope.userId],
          };
const renumber = (sql, start) => {
  let index = start;
  return sql.replaceAll("$SCOPE1", () => `$${index++}`);
};
const assignmentWhere = (
  filters,
  scope,
  alias = "a",
  periodField = "created_at",
) => {
  const values = [];
  const scoped = scopeSql(scope, alias);
  let sql = renumber(scoped.sql, 1);
  values.push(...scoped.values);
  const add = (clause, value) => {
    values.push(value);
    sql += ` AND ${clause.replace("?", `$${values.length}`)}`;
  };
  if (filters.from) add(`${alias}.${periodField}::date>=?`, filters.from);
  if (filters.to) add(`${alias}.${periodField}::date<=?`, filters.to);
  if (filters.division) {
    if (scope.type === "DIRECTORATE" && filters.division !== scope.division)
      throw Object.assign(
        new Error("Requested directorate is outside your permitted scope."),
        { status: 403 },
      );
    add(`${alias}.division=?`, filters.division);
  }
  if (filters.status === "Overdue")
    sql += ` AND ${alias}.status<>'Completed' AND ${alias}.due_date<CURRENT_DATE`;
  else if (filters.status) add(`${alias}.status=?`, filters.status);
  if (filters.priority) add(`${alias}.priority=?`, filters.priority);
  if (filters.overdue)
    sql += ` AND ${alias}.status<>'Completed' AND ${alias}.due_date<CURRENT_DATE`;
  if (filters.search)
    add(
      `(${alias}.title ILIKE '%'||?||'%' OR ${alias}.description ILIKE '%'||$${values.length}||'%')`,
      filters.search,
    );
  return { sql, values };
};
const kpi = (
  key,
  label,
  value,
  status = "neutral",
  comparison = null,
  available = true,
) => ({ key, label, value, status, comparison, available });
const chart = (key, title, type, series, drillField = null) => ({
  key,
  title,
  type,
  series,
  drillField,
});
const paginate = async (baseSql, countSql, values, filters) => {
  const offset = (filters.page - 1) * filters.pageSize;
  const [rows, total] = await Promise.all([
    query(
      `${baseSql} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, filters.pageSize, offset],
    ),
    query(countSql, values),
  ]);
  return {
    rows: rows.rows,
    pagination: {
      page: filters.page,
      pageSize: filters.pageSize,
      total: Number(total.rows[0].total),
      pages: Math.ceil(Number(total.rows[0].total) / filters.pageSize),
    },
  };
};
async function assignmentStatus(filters, scope) {
  const w = assignmentWhere(filters, scope);
  const [summary, statuses, list] = await Promise.all([
    query(
      `SELECT COUNT(*)::int total,COUNT(*)FILTER(WHERE status='Completed')::int completed,COUNT(*)FILTER(WHERE status<>'Completed')::int active,COUNT(*)FILTER(WHERE status<>'Completed' AND due_date<CURRENT_DATE)::int overdue FROM assignments a WHERE ${w.sql}`,
      w.values,
    ),
    query(
      `SELECT status label,COUNT(*)::int value FROM assignments a WHERE ${w.sql} GROUP BY status ORDER BY status`,
      w.values,
    ),
    paginate(
      `SELECT a.id,a.title,a.division,a.status,a.priority,a.due_date,a.created_at FROM assignments a WHERE ${w.sql} ORDER BY a.created_at DESC`,
      `SELECT COUNT(*) total FROM assignments a WHERE ${w.sql}`,
      w.values,
      filters,
    ),
  ]);
  const s = summary.rows[0];
  return {
    kpis: [
      kpi("total", "Total", s.total),
      kpi("completed", "Completed", s.completed, "good"),
      kpi("active", "Active", s.active),
      kpi("overdue", "Overdue", s.overdue, s.overdue ? "danger" : "good"),
    ],
    charts: [
      chart("status", "Status distribution", "donut", statuses.rows, "status"),
    ],
    columns: [
      "title",
      "division",
      "status",
      "priority",
      "due_date",
      "created_at",
    ],
    ...list,
  };
}
async function overdueAgeing(filters, scope) {
  const w = assignmentWhere(filters, scope, "a", "due_date");
  const overdue = `${w.sql} AND a.status<>'Completed' AND a.due_date<CURRENT_DATE`;
  const [summary, buckets, list] = await Promise.all([
    query(
      `SELECT COUNT(*)::int overdue,COUNT(*)FILTER(WHERE priority='Critical')::int critical,COALESCE(ROUND(AVG(CURRENT_DATE-due_date)),0)::int average_age FROM assignments a WHERE ${overdue}`,
      w.values,
    ),
    query(
      `SELECT CASE WHEN CURRENT_DATE-due_date<=7 THEN '0–7 days' WHEN CURRENT_DATE-due_date<=14 THEN '8–14 days' WHEN CURRENT_DATE-due_date<=30 THEN '15–30 days' WHEN CURRENT_DATE-due_date<=60 THEN '31–60 days' ELSE '60+ days' END label,COUNT(*)::int value FROM assignments a WHERE ${overdue} GROUP BY 1 ORDER BY MIN(CURRENT_DATE-due_date)`,
      w.values,
    ),
    paginate(
      `SELECT a.id,a.title,a.division,a.priority,a.status,a.due_date,(CURRENT_DATE-a.due_date)::int overdue_days FROM assignments a WHERE ${overdue} ORDER BY overdue_days DESC`,
      `SELECT COUNT(*) total FROM assignments a WHERE ${overdue}`,
      w.values,
      filters,
    ),
  ]);
  const s = summary.rows[0];
  return {
    kpis: [
      kpi("overdue", "Overdue", s.overdue, s.overdue ? "danger" : "good"),
      kpi(
        "critical",
        "Critical overdue",
        s.critical,
        s.critical ? "danger" : "good",
      ),
      kpi("age", "Average overdue age", `${s.average_age} days`),
    ],
    charts: [chart("ageing", "Ageing buckets", "bar", buckets.rows, "ageing")],
    columns: ["title", "division", "priority", "due_date", "overdue_days"],
    ...list,
  };
}
async function workloadDistribution(filters, scope) {
  const w = assignmentWhere(filters, scope);
  const values = [...w.values];
  let officer = "";
  if (filters.officer) {
    values.push(filters.officer);
    officer = ` AND u.id=$${values.length}`;
  }
  const rows = (
    await query(
      `SELECT u.id,u.name,u.division,COUNT(DISTINCT a.id)FILTER(WHERE a.status<>'Completed')::int active,COUNT(DISTINCT a.id)FILTER(WHERE a.status='Completed')::int completed,COUNT(DISTINCT a.id)FILTER(WHERE a.status<>'Completed' AND a.due_date<CURRENT_DATE)::int overdue FROM users u LEFT JOIN assignment_members am ON am.user_id=u.id LEFT JOIN assignments a ON a.id=am.assignment_id AND ${w.sql} WHERE u.active=TRUE AND ${userScopeSql(scope)} ${officer} GROUP BY u.id ORDER BY active DESC,u.name`,
      values,
    )
  ).rows;
  return {
    kpis: [
      kpi("officers", "Officers", rows.length),
      kpi(
        "active",
        "Active assignments",
        rows.reduce((n, r) => n + r.active, 0),
      ),
      kpi(
        "overdue",
        "Overdue",
        rows.reduce((n, r) => n + r.overdue, 0),
        "warning",
      ),
    ],
    charts: [
      chart(
        "workload",
        "Active workload by officer",
        "horizontal-bar",
        rows.map((r) => ({ label: r.name, value: r.active, id: r.id })),
        "officer",
      ),
    ],
    columns: ["name", "division", "active", "completed", "overdue"],
    rows,
    pagination: {
      page: 1,
      pageSize: rows.length,
      total: rows.length,
      pages: 1,
    },
  };
}
async function directoratePerformance(filters, scope) {
  const w = assignmentWhere(filters, scope);
  const rows = (
    await query(
      `SELECT division,COUNT(*)::int total,COUNT(*)FILTER(WHERE status='Completed')::int completed,COUNT(*)FILTER(WHERE status<>'Completed')::int active,COUNT(*)FILTER(WHERE status<>'Completed' AND due_date<CURRENT_DATE)::int overdue,CASE WHEN COUNT(*)=0 THEN 0 ELSE ROUND(COUNT(*)FILTER(WHERE status='Completed')*100.0/COUNT(*),1)END completion_rate FROM assignments a WHERE ${w.sql} GROUP BY division ORDER BY completion_rate DESC,division`,
      w.values,
    )
  ).rows;
  const totals = rows.reduce(
    (s, r) => ({
      total: s.total + r.total,
      completed: s.completed + r.completed,
      active: s.active + r.active,
      overdue: s.overdue + r.overdue,
    }),
    { total: 0, completed: 0, active: 0, overdue: 0 },
  );
  return {
    kpis: [
      kpi(
        "rate",
        "Completion rate",
        totals.total
          ? `${Math.round((totals.completed * 100) / totals.total)}%`
          : "0%",
      ),
      kpi("active", "Active", totals.active),
      kpi("completed", "Completed", totals.completed, "good"),
      kpi(
        "overdue",
        "Overdue",
        totals.overdue,
        totals.overdue ? "danger" : "good",
      ),
    ],
    charts: [
      chart(
        "directorates",
        "Directorate comparison",
        "horizontal-bar",
        rows.map((r) => ({
          label: r.division,
          value: Number(r.completion_rate),
        })),
        "division",
      ),
    ],
    columns: [
      "division",
      "total",
      "completed",
      "active",
      "overdue",
      "completion_rate",
    ],
    rows,
    pagination: {
      page: 1,
      pageSize: rows.length,
      total: rows.length,
      pages: 1,
    },
  };
}
async function executiveOverview(filters, scope) {
  const base = await allWorkStatus(
      { ...filters, pageSize: 10, page: 1 },
      scope,
    ),
    directorates = await allDirectoratePerformance(filters, scope);
  const w = assignmentWhere(filters, scope);
  const [priority, trend, exceptions, pending] = await Promise.all([
    query(
      `SELECT COUNT(*)FILTER(WHERE priority IN('High','Critical') AND status<>'Completed')::int high FROM assignments a WHERE ${w.sql}`,
      w.values,
    ),
    query(
      `SELECT to_char(date_trunc('month',created_at),'YYYY-MM') label,COUNT(*)::int received,COUNT(*)FILTER(WHERE status='Completed')::int completed FROM assignments a WHERE ${w.sql} GROUP BY 1 ORDER BY 1`,
      w.values,
    ),
    query(
      `SELECT id,title,division,status,priority,due_date,CASE WHEN due_date<CURRENT_DATE THEN 'Past deadline' WHEN priority IN('High','Critical') THEN 'High priority active work' ELSE 'Workflow exception' END exception FROM assignments a WHERE ${w.sql} AND status<>'Completed' AND(due_date<CURRENT_DATE OR priority IN('High','Critical'))ORDER BY priority='Critical' DESC,due_date NULLS LAST LIMIT 25`,
      w.values,
    ),
    query(
      `SELECT COUNT(DISTINCT ar.assignment_id)::int total FROM assignment_reviews ar JOIN assignments a ON a.id=ar.assignment_id WHERE ar.decision IN('Submitted','Under Review') AND ${w.sql}`,
      w.values,
    ),
  ]);
  const total = base.kpis.find((x) => x.key === "total").value,
    completed = base.kpis.find((x) => x.key === "completed").value;
  return {
    kpis: [
      kpi(
        "rate",
        "Completion rate",
        total ? `${Math.round((completed * 100) / total)}%` : "0%",
      ),
      ...base.kpis.filter((x) => ["active", "overdue"].includes(x.key)),
      kpi(
        "high",
        "Critical / high priority",
        priority.rows[0].high,
        priority.rows[0].high ? "warning" : "good",
      ),
      kpi(
        "turnaround",
        "Average turnaround",
        "Unavailable",
        "neutral",
        null,
        false,
      ),
      kpi("approval", "Awaiting approval", pending.rows[0].total),
    ],
    charts: [
      chart("trend", "Received and completed trend", "line", trend.rows),
      ...directorates.charts,
    ],
    sections: [
      { key: "exceptions", title: "Risks & exceptions", rows: exceptions.rows },
      {
        key: "decisions",
        title: "Management decisions required",
        rows: [],
        message: "No structured management-decision records exist in REDESY.",
      },
    ],
    columns: [
      "title",
      "division",
      "status",
      "priority",
      "due_date",
      "exception",
    ],
    rows: exceptions.rows,
    pagination: {
      page: 1,
      pageSize: 25,
      total: exceptions.rows.length,
      pages: 1,
    },
  };
}
async function researchOutputs(filters, scope) {
  const values = [];
  let where = "TRUE";
  if (scope.type === "OWN") {
    values.push(scope.userId);
    where += ` AND(p.lead_id=$${values.length} OR EXISTS(SELECT 1 FROM research_collaborators rc WHERE rc.project_id=p.id AND rc.user_id=$${values.length}))`;
  }
  if (scope.type === "TEAM") {
    values.push(scope.userId);
    const n=values.length;
    where += ` AND(p.lead_id IN ${teamUserIds(`$${n}`)} OR EXISTS(SELECT 1 FROM research_collaborators rc WHERE rc.project_id=p.id AND rc.user_id IN ${teamUserIds(`$${n}`)}) OR EXISTS(SELECT 1 FROM research_reviewers rr WHERE rr.project_id=p.id AND rr.reviewer_id IN ${teamUserIds(`$${n}`)} AND rr.active=TRUE))`;
  }
  if (filters.from) {
    values.push(filters.from);
    where += ` AND p.created_at::date>=$${values.length}`;
  }
  if (filters.to) {
    values.push(filters.to);
    where += ` AND p.created_at::date<=$${values.length}`;
  }
  if (filters.status) {
    values.push(filters.status);
    where += ` AND ${researchLifecycleStatusSql('p')}=$${values.length}`;
  }
  const [status, trend, rows, delivery] = await Promise.all([
    query(
      `SELECT ${researchLifecycleStatusSql('p')} label,COUNT(*)::int value FROM research_projects p WHERE ${where} GROUP BY 1 ORDER BY 1`,
      values,
    ),
    query(
      `SELECT to_char(date_trunc('month',created_at),'YYYY-MM')label,COUNT(*)::int value FROM research_projects p WHERE ${where} GROUP BY 1 ORDER BY 1`,
      values,
    ),
    query(
      `SELECT p.id,p.title,${researchLifecycleStatusSql('p')} status,p.start_date,p.end_date,u.name lead_name,
        (SELECT COUNT(*)::int FROM research_milestones m WHERE m.project_id=p.id) milestone_count,
        (SELECT COUNT(*)::int FROM research_milestones m WHERE m.project_id=p.id AND m.status='Completed') completed_milestones,
        (SELECT COUNT(DISTINCT mt.task_id)::int FROM research_milestone_tasks mt JOIN research_milestones m ON m.id=mt.milestone_id WHERE m.project_id=p.id) linked_task_count,
        (SELECT COUNT(DISTINCT mt.task_id)::int FROM research_milestone_tasks mt JOIN research_milestones m ON m.id=mt.milestone_id JOIN assignment_tasks t ON t.id=mt.task_id WHERE m.project_id=p.id AND t.status='Completed' AND t.archived_at IS NULL) completed_linked_task_count
       FROM research_projects p JOIN users u ON u.id=p.lead_id WHERE ${where} ORDER BY p.updated_at DESC`,
      values,
    ),
    query(
      `SELECT COUNT(DISTINCT m.id)::int milestones,
        COUNT(DISTINCT m.id) FILTER(WHERE m.status='Completed')::int completed_milestones,
        COUNT(DISTINCT mt.task_id)::int linked_tasks,
        COUNT(DISTINCT mt.task_id) FILTER(WHERE t.status='Completed' AND t.archived_at IS NULL)::int completed_linked_tasks,
        COUNT(DISTINCT m.id) FILTER(WHERE m.due_date<CURRENT_DATE AND m.status<>'Completed')::int overdue_milestones
       FROM research_projects p
       LEFT JOIN research_milestones m ON m.project_id=p.id
       LEFT JOIN research_milestone_tasks mt ON mt.milestone_id=m.id
       LEFT JOIN assignment_tasks t ON t.id=mt.task_id
       WHERE ${where}`,
      values,
    ),
  ]);
  const total = rows.rows.length,
    completed = rows.rows.filter((row) => row.status === "Completed").length,
    deliverySummary = delivery.rows[0] || {};
  return {
    kpis: [
      kpi("total", "Total outputs", total),
      kpi("completed", "Completed", completed, "good"),
      kpi("ongoing", "Ongoing", total - completed),
      kpi("milestones", "Milestones", deliverySummary.milestones || 0),
      kpi("milestones-completed", "Milestones completed", deliverySummary.completed_milestones || 0, "good"),
      kpi("linked-tasks", "Milestone-linked tasks", deliverySummary.linked_tasks || 0),
      kpi("linked-tasks-completed", "Linked tasks completed", deliverySummary.completed_linked_tasks || 0, "good"),
      kpi("milestones-overdue", "Overdue milestones", deliverySummary.overdue_milestones || 0, deliverySummary.overdue_milestones ? "warning" : "neutral"),
    ],
    charts: [
      chart("status", "Research status", "donut", status.rows, "status"),
      chart("trend", "Research output trend", "line", trend.rows),
    ],
    columns: ["title", "lead_name", "status", "start_date", "end_date", "milestone_count", "completed_milestones", "linked_task_count", "completed_linked_task_count"],
    rows: rows.rows,
    pagination: {
      page: 1,
      pageSize: rows.rows.length,
      total: rows.rows.length,
      pages: 1,
    },
  };
}
async function documentActivity(filters, scope) {
  const values = [];
  let where =
    scope.type === "ORGANISATION"
      ? "TRUE"
      : scope.type === "DIRECTORATE"
        ? "k.directorate=$1"
        : scope.type === "TEAM"
          ? `(k.created_by IN ${teamUserIds('$1')} OR k.reviewer_id IN ${teamUserIds('$1')} OR k.approved_by IN ${teamUserIds('$1')} OR EXISTS(SELECT 1 FROM repository_entity_links rel WHERE rel.knowledge_id=k.id AND((rel.entity_type='assignment' AND EXISTS(SELECT 1 FROM assignment_members ram WHERE ram.assignment_id=rel.entity_id AND ram.user_id IN ${teamUserIds('$1')}))OR(rel.entity_type='task' AND EXISTS(SELECT 1 FROM assignment_tasks rt WHERE rt.id=rel.entity_id AND(rt.owner_id IN ${teamUserIds('$1')} OR rt.reviewer_id IN ${teamUserIds('$1')})))OR(rel.entity_type='research' AND EXISTS(SELECT 1 FROM research_projects rp WHERE rp.id=rel.entity_id AND(rp.lead_id IN ${teamUserIds('$1')} OR EXISTS(SELECT 1 FROM research_collaborators rrc WHERE rrc.project_id=rp.id AND rrc.user_id IN ${teamUserIds('$1')})))))) )`
          : "k.created_by=$1";
  if (scope.type === "DIRECTORATE") values.push(scope.division);
  if (scope.type === "TEAM" || scope.type === "OWN") values.push(scope.userId);
  if (filters.from) {
    values.push(filters.from);
    where += ` AND k.created_at::date>=$${values.length}`;
  }
  if (filters.to) {
    values.push(filters.to);
    where += ` AND k.created_at::date<=$${values.length}`;
  }
  if (filters.status) {
    values.push(filters.status);
    where += ` AND k.status=$${values.length}`;
  }
  if (filters.category) {
    values.push(filters.category);
    where += ` AND k.category=$${values.length}`;
  }
  const [summary, categoryRows, growth, list] = await Promise.all([
    query(
      `SELECT COUNT(*)::int total,COUNT(*)FILTER(WHERE status='Published')::int approved,COUNT(*)FILTER(WHERE status='Pending Approval')::int pending,COUNT(*)FILTER(WHERE status='Archived' OR is_archived)::int archived FROM knowledge_items k WHERE ${where}`,
      values,
    ),
    query(
      `SELECT category label,COUNT(*)::int value FROM knowledge_items k WHERE ${where} GROUP BY category ORDER BY value DESC`,
      values,
    ),
    query(
      `SELECT to_char(date_trunc('month',created_at),'YYYY-MM')label,COUNT(*)::int value FROM knowledge_items k WHERE ${where} GROUP BY 1 ORDER BY 1`,
      values,
    ),
    paginate(
      `SELECT k.id,k.title,k.category,k.directorate,k.status,k.classification,k.created_at FROM knowledge_items k WHERE ${where} ORDER BY k.created_at DESC`,
      `SELECT COUNT(*) total FROM knowledge_items k WHERE ${where}`,
      values,
      filters,
    ),
  ]);
  const summaryRow = summary.rows[0];
  return {
    kpis: [
      kpi("documents", "Documents", summaryRow.total),
      kpi("approved", "Approved", summaryRow.approved, "good"),
      kpi(
        "pending",
        "Pending",
        summaryRow.pending,
        summaryRow.pending ? "warning" : "neutral",
      ),
      kpi("archived", "Archived", summaryRow.archived),
    ],
    charts: [
      chart("growth", "Repository growth", "line", growth.rows),
      chart(
        "category",
        "Documents by category",
        "bar",
        categoryRows.rows,
        "category",
      ),
    ],
    columns: [
      "title",
      "category",
      "directorate",
      "status",
      "classification",
      "created_at",
    ],
    ...list,
  };
}
async function felixUsage(filters) {
  const values = [];
  let where = "TRUE";
  if (filters.from) {
    values.push(filters.from);
    where += ` AND created_at::date>=$${values.length}`;
  }
  if (filters.to) {
    values.push(filters.to);
    where += ` AND created_at::date<=$${values.length}`;
  }
  const [jobs, statuses, trend, metrics] = await Promise.all([
    query(
      `SELECT COUNT(*)::int total,COUNT(*)FILTER(WHERE status='Completed')::int completed,COUNT(*)FILTER(WHERE status='Failed')::int failed FROM felix_document_index_jobs WHERE ${where}`,
      values,
    ),
    query(
      `SELECT status label,COUNT(*)::int value FROM felix_document_index_jobs WHERE ${where} GROUP BY status ORDER BY status`,
      values,
    ),
    query(
      `SELECT to_char(date_trunc('month',created_at),'YYYY-MM')label,COUNT(*)::int value FROM felix_document_index_jobs WHERE ${where} GROUP BY 1 ORDER BY 1`,
      values,
    ),
    query(
      `SELECT COUNT(*)::int questions,COUNT(*)FILTER(WHERE response_ok)::int successful,ROUND(AVG(confidence)*100,1) confidence,ROUND(AVG(response_ms))::int response_ms,SUM(source_count)::int citations FROM felix_report_metrics WHERE ${where}`,
      values,
    ),
  ]);
  const m = metrics.rows[0],
    hasQuestions = m.questions > 0;
  return {
    available: true,
    kpis: [
      kpi("jobs", "Indexing requests", jobs.rows[0].total),
      kpi("completed", "Completed", jobs.rows[0].completed, "good"),
      kpi(
        "failed",
        "Failed",
        jobs.rows[0].failed,
        jobs.rows[0].failed ? "danger" : "good",
      ),
      kpi("questions", "Questions asked", m.questions),
      kpi(
        "quality",
        "Successful responses",
        hasQuestions
          ? `${Math.round((m.successful * 100) / m.questions)}%`
          : "No queries",
        "neutral",
        null,
        hasQuestions,
      ),
      kpi(
        "confidence",
        "Average confidence",
        m.confidence === null ? "Not supplied" : `${m.confidence}%`,
        "neutral",
        null,
        m.confidence !== null,
      ),
      kpi(
        "latency",
        "Average response",
        m.response_ms === null ? "No queries" : `${m.response_ms} ms`,
        "neutral",
        null,
        hasQuestions,
      ),
    ],
    charts: [
      chart("status", "Indexing status", "donut", statuses.rows),
      chart("trend", "Indexing activity trend", "line", trend.rows),
    ],
    columns: [],
    rows: [],
    pagination: { page: 1, pageSize: 25, total: 0, pages: 0 },
    notices: hasQuestions
      ? []
      : ["Felix analytics will populate as users submit new questions."],
  };
}
async function executiveOverviewWithLifecycle(filters, scope) {
  const result = await executiveOverview(filters, scope),
    w = assignmentWhere(filters, scope);
  const lifecycle = (
      await query(
        `SELECT ROUND(AVG(EXTRACT(EPOCH FROM(completed_at-created_at))/86400),1) average_days,COUNT(*)FILTER(WHERE completed_at IS NOT NULL AND completed_at::date<=COALESCE(sla_due_date,due_date))::int within_sla,COUNT(*)FILTER(WHERE completed_at IS NOT NULL)::int completed FROM assignments a WHERE ${w.sql}`,
        w.values,
      )
    ).rows[0],
    average = lifecycle.average_days;
  result.kpis = result.kpis.map((item) =>
    item.key === "turnaround"
      ? kpi(
          "turnaround",
          "Average turnaround",
          average === null ? "No completed work" : `${average} days`,
          "neutral",
          null,
          average !== null,
        )
      : item,
  );
  result.kpis.push(
    kpi(
      "sla",
      "Completed within SLA",
      lifecycle.completed
        ? `${Math.round((lifecycle.within_sla * 100) / lifecycle.completed)}%`
        : "No completed work",
      "neutral",
      null,
      lifecycle.completed > 0,
    ),
  );
  const tw = taskWhere(filters, scope),
    taskExceptions = (
      await query(
        `SELECT t.id,'Task' work_type,t.title,a.title parent_assignment,a.division,t.status,t.priority,t.due_date,CASE WHEN t.due_date<CURRENT_DATE THEN 'Past deadline' WHEN t.priority IN('High','Critical') THEN 'High priority active task' ELSE 'Workflow exception' END exception FROM assignment_tasks t JOIN assignments a ON a.id=t.assignment_id WHERE ${tw.sql} AND t.status<>'Completed' AND(t.due_date<CURRENT_DATE OR t.priority IN('High','Critical')) ORDER BY t.priority='Critical' DESC,t.due_date NULLS LAST LIMIT 25`,
        tw.values,
      )
    ).rows;
  result.rows = [
    ...result.rows.map((row) => ({
      ...row,
      work_type: "Assignment",
      parent_assignment: null,
    })),
    ...taskExceptions,
  ]
    .sort((a, b) =>
      String(a.due_date || "9999").localeCompare(String(b.due_date || "9999")),
    )
    .slice(0, 25);
  result.columns = [
    "work_type",
    "title",
    "parent_assignment",
    "division",
    "status",
    "priority",
    "due_date",
    "exception",
  ];
  const exceptionSection = result.sections?.find(
    (section) => section.key === "exceptions",
  );
  if (exceptionSection) exceptionSection.rows = result.rows;
  result.pagination = {
    page: 1,
    pageSize: 25,
    total: result.rows.length,
    pages: 1,
  };
  return result;
}
const taskWhere = (filters, scope, periodField = "created_at") => {
  const values = [];
  let sql =
    scope.type === "ORGANISATION"
      ? "TRUE"
      : scope.type === "DIRECTORATE"
        ? `a.division=$1`
        : scope.type === "TEAM"
          ? `(a.created_by IN ${teamUserIds('$1')} OR t.owner_id IN ${teamUserIds('$1')} OR t.reviewer_id IN ${teamUserIds('$1')} OR EXISTS(SELECT 1 FROM assignment_members tam WHERE tam.assignment_id=t.assignment_id AND tam.user_id IN ${teamUserIds('$1')}))`
          : `(t.owner_id=$1 OR EXISTS(SELECT 1 FROM assignment_members tam WHERE tam.assignment_id=t.assignment_id AND tam.user_id=$1))`;
  if (scope.type !== "ORGANISATION")
    values.push(scope.type === "DIRECTORATE" ? scope.division : scope.userId);
  const add = (clause, value) => {
    values.push(value);
    sql += ` AND ${clause.replace("?", `$${values.length}`)}`;
  };
  if (filters.from) add(`t.${periodField}::date>=?`, filters.from);
  if (filters.to) add(`t.${periodField}::date<=?`, filters.to);
  if (filters.division) {
    if (scope.type === "DIRECTORATE" && filters.division !== scope.division)
      throw Object.assign(
        new Error("Requested directorate is outside your permitted scope."),
        { status: 403 },
      );
    add("a.division=?", filters.division);
  }
  if (filters.status === "Overdue")
    sql += ` AND t.status<>'Completed' AND t.due_date<CURRENT_DATE`;
  else if (filters.status) {
    const status =
      filters.status === "Ready for Review" ? "In Progress" : filters.status;
    add("t.status=?", status);
  }
  if (filters.priority) add("t.priority=?", filters.priority);
  if (filters.overdue)
    sql += ` AND t.status<>'Completed' AND t.due_date<CURRENT_DATE`;
  if (filters.search)
    add(
      `(t.title ILIKE '%'||?||'%' OR t.description ILIKE '%'||$${values.length}||'%' OR a.title ILIKE '%'||$${values.length}||'%')`,
      filters.search,
    );
  sql += ` AND t.archived_at IS NULL`;
  return { sql, values };
};
const pageRows = (rows, filters) => {
  const total = rows.length,
    start = (filters.page - 1) * filters.pageSize;
  return {
    rows: rows.slice(start, start + filters.pageSize),
    pagination: {
      page: filters.page,
      pageSize: filters.pageSize,
      total,
      pages: Math.ceil(total / filters.pageSize),
    },
  };
};
async function allWorkStatus(filters, scope) {
  const aw = assignmentWhere(filters, scope),
    tw = taskWhere(filters, scope);
  const [assignments, tasks] = await Promise.all([
      query(
        `SELECT a.id,'Assignment' work_type,a.title,NULL::text parent_assignment,a.division,a.status,a.priority,a.due_date,a.created_at FROM assignments a WHERE ${aw.sql}`,
        aw.values,
      ),
      query(
        `SELECT t.id,'Task' work_type,t.title,a.title parent_assignment,a.division,t.status,t.priority,t.due_date,t.created_at FROM assignment_tasks t JOIN assignments a ON a.id=t.assignment_id WHERE ${tw.sql}`,
        tw.values,
      ),
    ]),
    rows = [...assignments.rows, ...tasks.rows].sort(
      (a, b) => new Date(b.created_at) - new Date(a.created_at),
    ),
    completed = rows.filter((row) => row.status === "Completed").length,
    overdue = rows.filter(
      (row) =>
        row.status !== "Completed" &&
        row.due_date &&
        new Date(row.due_date) < new Date(new Date().toDateString()),
    ).length,
    statuses = [...new Set(rows.map((row) => row.status))]
      .sort()
      .map((label) => ({
        label,
        value: rows.filter((row) => row.status === label).length,
      }));
  return {
    kpis: [
      kpi("total", "Total work items", rows.length),
      kpi("assignments", "Assignments", assignments.rows.length),
      kpi("tasks", "Tasks", tasks.rows.length),
      kpi("completed", "Completed", completed, "good"),
      kpi("active", "Active", rows.length - completed),
      kpi("overdue", "Overdue", overdue, overdue ? "danger" : "good"),
    ],
    charts: [
      chart(
        "status",
        "Assignment and task status",
        "donut",
        statuses,
        "status",
      ),
      chart(
        "type",
        "Work by type",
        "bar",
        [
          { label: "Assignments", value: assignments.rows.length },
          { label: "Tasks", value: tasks.rows.length },
        ],
        "work_type",
      ),
    ],
    columns: [
      "work_type",
      "title",
      "parent_assignment",
      "division",
      "status",
      "priority",
      "due_date",
      "created_at",
    ],
    ...pageRows(rows, filters),
  };
}
async function allWorkOverdue(filters, scope) {
  const aw = assignmentWhere(filters, scope, "a", "due_date"),
    tw = taskWhere(filters, scope, "due_date");
  const [assignments, tasks] = await Promise.all([
      query(
        `SELECT a.id,'Assignment' work_type,a.title,NULL::text parent_assignment,a.division,a.priority,a.status,a.due_date,(CURRENT_DATE-a.due_date)::int overdue_days FROM assignments a WHERE ${aw.sql} AND a.status<>'Completed' AND a.due_date<CURRENT_DATE`,
        aw.values,
      ),
      query(
        `SELECT t.id,'Task' work_type,t.title,a.title parent_assignment,a.division,t.priority,t.status,t.due_date,(CURRENT_DATE-t.due_date)::int overdue_days FROM assignment_tasks t JOIN assignments a ON a.id=t.assignment_id WHERE ${tw.sql} AND t.status<>'Completed' AND t.due_date<CURRENT_DATE`,
        tw.values,
      ),
    ]),
    rows = [...assignments.rows, ...tasks.rows].sort(
      (a, b) => b.overdue_days - a.overdue_days,
    ),
    critical = rows.filter((row) => row.priority === "Critical").length,
    average = rows.length
      ? Math.round(
          rows.reduce((sum, row) => sum + row.overdue_days, 0) / rows.length,
        )
      : 0,
    bucket = (value) =>
      value <= 7
        ? "0–7 days"
        : value <= 14
          ? "8–14 days"
          : value <= 30
            ? "15–30 days"
            : value <= 60
              ? "31–60 days"
              : "60+ days",
    labels = ["0–7 days", "8–14 days", "15–30 days", "31–60 days", "60+ days"],
    buckets = labels
      .map((label) => ({
        label,
        value: rows.filter((row) => bucket(row.overdue_days) === label).length,
      }))
      .filter((item) => item.value);
  return {
    kpis: [
      kpi(
        "overdue",
        "Overdue work items",
        rows.length,
        rows.length ? "danger" : "good",
      ),
      kpi("assignments", "Overdue assignments", assignments.rows.length),
      kpi("tasks", "Overdue tasks", tasks.rows.length),
      kpi(
        "critical",
        "Critical overdue",
        critical,
        critical ? "danger" : "good",
      ),
      kpi("age", "Average overdue age", `${average} days`),
    ],
    charts: [
      chart("ageing", "Ageing buckets", "bar", buckets, "ageing"),
      chart(
        "type",
        "Overdue by type",
        "bar",
        [
          { label: "Assignments", value: assignments.rows.length },
          { label: "Tasks", value: tasks.rows.length },
        ],
        "work_type",
      ),
    ],
    columns: [
      "work_type",
      "title",
      "parent_assignment",
      "division",
      "priority",
      "due_date",
      "overdue_days",
    ],
    ...pageRows(rows, filters),
  };
}
async function allWorkload(filters, scope) {
  const base = await workloadDistribution(filters, scope),
    tw = taskWhere(filters, scope);
  const tasks = (
      await query(
        `SELECT u.id,u.name,u.division,COUNT(t.id)FILTER(WHERE t.status<>'Completed')::int active,COUNT(t.id)FILTER(WHERE t.status='Completed')::int completed,COUNT(t.id)FILTER(WHERE t.status<>'Completed' AND t.due_date<CURRENT_DATE)::int overdue FROM users u LEFT JOIN assignment_tasks t ON t.owner_id=u.id LEFT JOIN assignments a ON a.id=t.assignment_id WHERE u.active=TRUE AND ${userScopeSql(scope)} AND(${tw.sql.replaceAll("t.archived_at IS NULL", "(t.archived_at IS NULL OR t.id IS NULL)")}) GROUP BY u.id ORDER BY u.name`,
        tw.values,
      )
    ).rows,
    byId = new Map(
      base.rows.map((row) => [
        row.id,
        { ...row, assignment_active: row.active, task_active: 0 },
      ]),
    );
  for (const task of tasks) {
    const row = byId.get(task.id) || {
      id: task.id,
      name: task.name,
      division: task.division,
      active: 0,
      completed: 0,
      overdue: 0,
      assignment_active: 0,
      task_active: 0,
    };
    row.active += task.active;
    row.completed += task.completed;
    row.overdue += task.overdue;
    row.task_active = task.active;
    byId.set(task.id, row);
  }
  const rows = [...byId.values()].sort(
    (a, b) => b.active - a.active || a.name.localeCompare(b.name),
  );
  return {
    kpis: [
      kpi("officers", "Officers", rows.length),
      kpi(
        "active",
        "Active work items",
        rows.reduce((n, row) => n + row.active, 0),
      ),
      kpi(
        "tasks",
        "Active tasks",
        rows.reduce((n, row) => n + row.task_active, 0),
      ),
      kpi(
        "overdue",
        "Overdue",
        rows.reduce((n, row) => n + row.overdue, 0),
        "warning",
      ),
    ],
    charts: [
      chart(
        "workload",
        "Active workload by officer",
        "horizontal-bar",
        rows.map((row) => ({ label: row.name, value: row.active, id: row.id })),
        "officer",
      ),
    ],
    columns: [
      "name",
      "division",
      "assignment_active",
      "task_active",
      "active",
      "completed",
      "overdue",
    ],
    rows,
    pagination: {
      page: 1,
      pageSize: rows.length,
      total: rows.length,
      pages: 1,
    },
  };
}
async function allDirectoratePerformance(filters, scope) {
  const base = await directoratePerformance(filters, scope),
    tw = taskWhere(filters, scope),
    tasks = (
      await query(
        `SELECT a.division,COUNT(*)::int total,COUNT(*)FILTER(WHERE t.status='Completed')::int completed,COUNT(*)FILTER(WHERE t.status<>'Completed')::int active,COUNT(*)FILTER(WHERE t.status<>'Completed' AND t.due_date<CURRENT_DATE)::int overdue FROM assignment_tasks t JOIN assignments a ON a.id=t.assignment_id WHERE ${tw.sql} GROUP BY a.division`,
        tw.values,
      )
    ).rows,
    byDivision = new Map(
      base.rows.map((row) => [
        row.division,
        { ...row, assignments: row.total, tasks: 0 },
      ]),
    );
  for (const task of tasks) {
    const row = byDivision.get(task.division) || {
      division: task.division,
      total: 0,
      completed: 0,
      active: 0,
      overdue: 0,
      assignments: 0,
      tasks: 0,
    };
    row.total += task.total;
    row.completed += task.completed;
    row.active += task.active;
    row.overdue += task.overdue;
    row.tasks = task.total;
    byDivision.set(task.division, row);
  }
  const rows = [...byDivision.values()]
      .map((row) => ({
        ...row,
        completion_rate: row.total
          ? Math.round((row.completed * 1000) / row.total) / 10
          : 0,
      }))
      .sort((a, b) => b.completion_rate - a.completion_rate),
    totals = rows.reduce(
      (sum, row) => ({
        total: sum.total + row.total,
        completed: sum.completed + row.completed,
        active: sum.active + row.active,
        overdue: sum.overdue + row.overdue,
        tasks: sum.tasks + row.tasks,
      }),
      { total: 0, completed: 0, active: 0, overdue: 0, tasks: 0 },
    );
  return {
    kpis: [
      kpi(
        "rate",
        "Completion rate",
        totals.total
          ? `${Math.round((totals.completed * 100) / totals.total)}%`
          : "0%",
      ),
      kpi("work", "Work items", totals.total),
      kpi("tasks", "Tasks", totals.tasks),
      kpi("active", "Active", totals.active),
      kpi("completed", "Completed", totals.completed, "good"),
      kpi(
        "overdue",
        "Overdue",
        totals.overdue,
        totals.overdue ? "danger" : "good",
      ),
    ],
    charts: [
      chart(
        "directorates",
        "Directorate comparison",
        "horizontal-bar",
        rows.map((row) => ({
          label: row.division,
          value: Number(row.completion_rate),
        })),
        "division",
      ),
    ],
    columns: [
      "division",
      "assignments",
      "tasks",
      "total",
      "completed",
      "active",
      "overdue",
      "completion_rate",
    ],
    rows,
    pagination: {
      page: 1,
      pageSize: rows.length,
      total: rows.length,
      pages: 1,
    },
  };
}
async function leaveUtilisation(filters, scope) {
  // Leave data follows the same organisation/team/self scope as operational reports.
  const values = scope.type === "ORGANISATION" ? [] : [scope.userId];
  const fromIndex = values.length + 1;
  const toIndex = values.length + 2;
  values.push(filters.from || null, filters.to || null);

  let where = userScopeSql(scope, "u");
  if (filters.from) where += " AND lr.end_date >= $" + fromIndex + "::date";
  if (filters.to) where += " AND lr.start_date <= $" + toIndex + "::date";

  const add = (clause, value) => {
    values.push(value);
    where += " AND " + clause.replaceAll("?", "$" + values.length);
  };
  if (filters.division) add("u.division=?", filters.division);
  if (filters.status) add("lr.status=?", filters.status);
  if (filters.category) {
    add("(lt.code ILIKE '%'||?||'%' OR lt.name ILIKE '%'||?||'%')", filters.category);
  }
  if (filters.search) {
    add("(u.name ILIKE '%'||?||'%' OR lt.name ILIKE '%'||?||'%' OR lt.code ILIKE '%'||?||'%')", filters.search);
  }

  // The selected period is intersected with each leave request. Cross-year
  // requests are allocated only to weekdays inside the selected date range.
  const periodWeekdays =
    "(SELECT COUNT(*)::int FROM generate_series(" +
    "GREATEST(lr.start_date,COALESCE($" + fromIndex + "::date,lr.start_date))," +
    "LEAST(lr.end_date,COALESCE($" + toIndex + "::date,lr.end_date))," +
    "INTERVAL '1 day') AS leave_day(day) " +
    "WHERE EXTRACT(ISODOW FROM leave_day.day)<6)";
  const baseSql = [
    "SELECT lr.id,u.name AS employee_name,u.division,u.role AS employee_role,",
    "lt.code AS leave_type_code,lt.name AS leave_type_name,lr.start_date,lr.end_date,",
    "lr.status,lr.working_days AS request_working_days,",
    periodWeekdays + " AS period_working_days,approver.name AS approver_name,",
    "lr.submitted_at,lr.decided_at,",
    "(lr.status='Approved' AND CURRENT_DATE BETWEEN lr.start_date AND lr.end_date) AS currently_on_leave",
    "FROM leave_requests lr",
    "JOIN users u ON u.id=lr.user_id",
    "JOIN leave_types lt ON lt.code=lr.leave_type_code",
    "LEFT JOIN users approver ON approver.id=lr.approver_id",
    "WHERE " + where
  ].join(" ");

  const [summary, statuses, leaveTypes, list] = await Promise.all([
    query(
      "SELECT COUNT(*)::int total_requests," +
      "COUNT(*) FILTER(WHERE status='Approved')::int approved_requests," +
      "COUNT(*) FILTER(WHERE status='Pending')::int pending_requests," +
      "COUNT(*) FILTER(WHERE status='Returned')::int returned_requests," +
      "COUNT(*) FILTER(WHERE status='Rejected')::int rejected_requests," +
      "COUNT(*) FILTER(WHERE status='Cancelled')::int cancelled_requests," +
      "COALESCE(SUM(period_working_days) FILTER(WHERE status='Approved'),0)::int approved_weekdays," +
      "COUNT(*) FILTER(WHERE currently_on_leave)::int currently_on_leave " +
      "FROM (" + baseSql + ") leave_rows",
      values
    ),
    query(
      "SELECT status label,COUNT(*)::int value FROM (" + baseSql + ") leave_rows " +
      "GROUP BY status ORDER BY status",
      values
    ),
    query(
      "SELECT leave_type_name label," +
      "COALESCE(SUM(period_working_days) FILTER(WHERE status='Approved'),0)::int value " +
      "FROM (" + baseSql + ") leave_rows GROUP BY leave_type_name " +
      "ORDER BY value DESC,leave_type_name",
      values
    ),
    paginate(
      "SELECT * FROM (" + baseSql + ") leave_rows ORDER BY start_date DESC,employee_name ASC",
      "SELECT COUNT(*) total FROM (" + baseSql + ") leave_rows",
      values,
      filters
    )
  ]);

  const s = summary.rows[0] || {};
  return {
    kpis: [
      kpi("requests", "Leave requests", Number(s.total_requests || 0)),
      kpi("approved", "Approved", Number(s.approved_requests || 0), "good"),
      kpi("pending", "Pending", Number(s.pending_requests || 0), Number(s.pending_requests || 0) ? "warning" : "good"),
      kpi("returned", "Returned", Number(s.returned_requests || 0)),
      kpi("approved-weekdays", "Approved weekdays in period", Number(s.approved_weekdays || 0)),
      kpi("currently-away", "Currently on approved leave", Number(s.currently_on_leave || 0))
    ],
    charts: [
      chart("leave-status", "Leave request status", "donut", statuses.rows, "status"),
      chart("leave-type", "Approved weekdays by leave type", "bar", leaveTypes.rows, "leave_type_name")
    ],
    columns: [
      "employee_name","division","leave_type_name","start_date","end_date","status",
      "request_working_days","period_working_days","approver_name","submitted_at","decided_at","currently_on_leave"
    ],
    ...list,
    notices: [
      "Weekday utilisation counts exclude Saturdays and Sundays. Public holidays are not deducted because a governed public-holiday calendar is not yet available in the leave data model.",
      "Leave reasons and supporting-document details are intentionally excluded from this management report."
    ]
  };
}

async function meetingDelivery(filters, scope) {
  const values = [];
  let where = "TRUE";
  if (scope.type === "OWN") {
    values.push(scope.userId);
    const p = "$" + values.length;
    where += " AND (m.created_by=" + p + " OR m.chair_id=" + p + " OR m.secretary_id=" + p +
      " OR m.reviewer_id=" + p + " OR m.schedule_approver_id=" + p +
      " OR EXISTS(SELECT 1 FROM meeting_participants mp WHERE mp.meeting_id=m.id AND mp.user_id=" + p + "))";
  } else if (scope.type === "TEAM") {
    values.push(scope.userId);
    const managed = teamUserIds("$" + values.length);
    where += " AND (m.created_by IN " + managed + " OR m.chair_id IN " + managed +
      " OR m.secretary_id IN " + managed + " OR m.reviewer_id IN " + managed +
      " OR m.schedule_approver_id IN " + managed +
      " OR EXISTS(SELECT 1 FROM meeting_participants mp WHERE mp.meeting_id=m.id AND mp.user_id IN " + managed + "))";
  } else if (scope.type === "DIRECTORATE") {
    values.push(scope.division);
    where += " AND creator.division=$" + values.length;
  }
  if (filters.division) {
    values.push(filters.division);
    where += " AND creator.division=$" + values.length;
  }
  if (filters.from) {
    values.push(filters.from);
    where += " AND m.start_at::date >= $" + values.length + "::date";
  }
  if (filters.to) {
    values.push(filters.to);
    where += " AND m.start_at::date <= $" + values.length + "::date";
  }
  if (filters.status) {
    values.push(filters.status);
    where += " AND (m.status=$" + values.length + " OR m.schedule_approval_status=$" + values.length + ")";
  }
  if (filters.search) {
    values.push(filters.search);
    where += " AND (m.title ILIKE '%'||$" + values.length + "||'%' OR m.description ILIKE '%'||$" +
      values.length + "||'%' OR m.meeting_type ILIKE '%'||$" + values.length + "||'%')";
  }

  const latestMinutesStatus = "(SELECT mm.status FROM meeting_minutes mm WHERE mm.meeting_id=m.id ORDER BY mm.version_no DESC LIMIT 1)";
  const [summary, statuses, scheduleStatuses, list] = await Promise.all([
    query(
      "SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE m.status='Completed')::int completed, " +
      "COUNT(*) FILTER (WHERE m.schedule_approval_status='Pending Approval')::int pending_schedule_approval, " +
      "COUNT(*) FILTER (WHERE " + latestMinutesStatus + "='Approved')::int latest_minutes_approved, " +
      "COUNT(*) FILTER (WHERE EXISTS(SELECT 1 FROM meeting_decisions md WHERE md.meeting_id=m.id))::int meetings_with_decisions, " +
      "COALESCE(SUM((SELECT COUNT(*)::int FROM meeting_actions ma WHERE ma.meeting_id=m.id AND ma.status<>'Completed')),0)::int outstanding_actions " +
      "FROM meetings m JOIN users creator ON creator.id=m.created_by WHERE " + where,
      values
    ),
    query(
      "SELECT m.status label,COUNT(*)::int value FROM meetings m JOIN users creator ON creator.id=m.created_by WHERE " +
      where + " GROUP BY m.status ORDER BY m.status",
      values
    ),
    query(
      "SELECT m.schedule_approval_status label,COUNT(*)::int value FROM meetings m JOIN users creator ON creator.id=m.created_by WHERE " +
      where + " GROUP BY m.schedule_approval_status ORDER BY m.schedule_approval_status",
      values
    ),
    paginate(
      "SELECT m.id,m.title,m.meeting_type,m.status,m.schedule_approval_status,m.start_at,m.end_at," +
      "creator.name created_by_name,creator.division," +
      "(SELECT COUNT(*)::int FROM meeting_participants mp WHERE mp.meeting_id=m.id) participant_count," +
      "(SELECT COUNT(*)::int FROM meeting_participants mp WHERE mp.meeting_id=m.id AND mp.response_status='Accepted') accepted_count," +
      "(SELECT COUNT(*)::int FROM meeting_participants mp WHERE mp.meeting_id=m.id AND mp.attendance_status IN('Present','Virtual')) attended_count," +
      "(SELECT COUNT(*)::int FROM meeting_decisions md WHERE md.meeting_id=m.id) decision_count," +
      "(SELECT COUNT(*)::int FROM meeting_actions ma WHERE ma.meeting_id=m.id) action_count," +
      "(SELECT COUNT(*)::int FROM meeting_actions ma WHERE ma.meeting_id=m.id AND ma.status<>'Completed') outstanding_action_count," +
      latestMinutesStatus + " minutes_status FROM meetings m JOIN users creator ON creator.id=m.created_by WHERE " +
      where + " ORDER BY m.start_at DESC",
      "SELECT COUNT(*) total FROM meetings m JOIN users creator ON creator.id=m.created_by WHERE " + where,
      values,
      filters
    )
  ]);
  const totals = summary.rows[0] || {};
  return {
    kpis: [
      kpi("meetings", "Meetings", Number(totals.total || 0)),
      kpi("completed", "Marked completed", Number(totals.completed || 0), "good"),
      kpi("pending-approval", "Awaiting schedule approval", Number(totals.pending_schedule_approval || 0), totals.pending_schedule_approval ? "warning" : "good"),
      kpi("minutes-approved", "Latest minutes approved", Number(totals.latest_minutes_approved || 0)),
      kpi("decisions", "Meetings with decisions", Number(totals.meetings_with_decisions || 0)),
      kpi("open-actions", "Outstanding actions", Number(totals.outstanding_actions || 0), totals.outstanding_actions ? "warning" : "good")
    ],
    charts: [
      chart("status", "Meeting status", "donut", statuses.rows, "status"),
      chart("schedule-approval", "Schedule approval status", "bar", scheduleStatuses.rows, "schedule_approval_status")
    ],
    columns: ["title","meeting_type","created_by_name","division","start_at","end_at","status","schedule_approval_status","participant_count","accepted_count","attended_count","minutes_status","decision_count","action_count","outstanding_action_count"],
    ...list,
    notices: [
      "Meeting completion, approved minutes, attendance, decisions and action counts are reported as separate recorded workflow states; a scheduled or approved meeting is not treated as a completed meeting."
    ]
  };
}

async function noticeReadership(filters, scope) {
  const values = [];
  let where = "TRUE";
  if (scope.type === "OWN") {
    values.push(scope.userId);
    const p = "$" + values.length;
    where += " AND (a.created_by=" + p +
      " OR EXISTS(SELECT 1 FROM notifications ns WHERE ns.entity_type='notice' AND ns.entity_id=a.id::text AND ns.user_id=" + p + "))";
  } else if (scope.type === "TEAM") {
    values.push(scope.userId);
    const managed = teamUserIds("$" + values.length);
    where += " AND (a.created_by IN " + managed +
      " OR EXISTS(SELECT 1 FROM notifications ns WHERE ns.entity_type='notice' AND ns.entity_id=a.id::text AND ns.user_id IN " + managed + "))";
  }
  if (filters.division) {
    if (scope.type === "OWN" && filters.division !== scope.division)
      throw Object.assign(new Error("Requested directorate is outside your permitted scope."), { status: 403 });
    values.push(filters.division);
    where += " AND creator.division=$" + values.length;
  }
  if (filters.from) {
    values.push(filters.from);
    where += " AND a.created_at::date >= $" + values.length + "::date";
  }
  if (filters.to) {
    values.push(filters.to);
    where += " AND a.created_at::date <= $" + values.length + "::date";
  }
  if (filters.status) {
    values.push(filters.status);
    where += " AND a.status=$" + values.length;
  }
  if (filters.search) {
    values.push(filters.search);
    where += " AND (a.title ILIKE '%'||$" + values.length + "||'%' OR a.body ILIKE '%'||$" + values.length + "||'%')";
  }

  const recipientJoin = "LEFT JOIN (" +
    "SELECT entity_id,user_id,BOOL_OR(read_at IS NOT NULL) was_read FROM notifications " +
    "WHERE entity_type='notice' GROUP BY entity_id,user_id" +
    ") recipients ON recipients.entity_id=a.id::text";
  const [summary, statuses, severityRows, list] = await Promise.all([
    query(
      "SELECT COUNT(DISTINCT a.id)::int total, " +
      "COUNT(DISTINCT a.id) FILTER (WHERE a.status='Published')::int published, " +
      "COUNT(DISTINCT a.id) FILTER (WHERE a.status='Pending Approval')::int pending, " +
      "COUNT(DISTINCT a.id) FILTER (WHERE a.status='Rejected')::int rejected, " +
      "COUNT(recipients.user_id)::int recipients, " +
      "COUNT(recipients.user_id) FILTER (WHERE recipients.was_read)::int read_recipients, " +
      "COUNT(recipients.user_id) FILTER (WHERE recipients.user_id IS NOT NULL AND NOT recipients.was_read)::int unread_recipients " +
      "FROM alerts a JOIN users creator ON creator.id=a.created_by " + recipientJoin + " WHERE " + where,
      values
    ),
    query(
      "SELECT a.status label,COUNT(DISTINCT a.id)::int value FROM alerts a " +
      "JOIN users creator ON creator.id=a.created_by WHERE " + where + " GROUP BY a.status ORDER BY a.status",
      values
    ),
    query(
      "SELECT a.severity label,COUNT(DISTINCT a.id)::int value FROM alerts a " +
      "JOIN users creator ON creator.id=a.created_by WHERE " + where + " GROUP BY a.severity ORDER BY a.severity",
      values
    ),
    paginate(
      "SELECT a.id,a.title,a.severity,a.audience_role,a.status,a.created_at,a.expires_at," +
      "creator.name created_by_name,creator.division," +
      "COUNT(recipients.user_id)::int recipient_count," +
      "COUNT(recipients.user_id) FILTER (WHERE recipients.was_read)::int read_count," +
      "COUNT(recipients.user_id) FILTER (WHERE recipients.user_id IS NOT NULL AND NOT recipients.was_read)::int unread_count," +
      "CASE WHEN COUNT(recipients.user_id)=0 THEN NULL ELSE " +
      "ROUND((COUNT(recipients.user_id) FILTER (WHERE recipients.was_read))*100.0/COUNT(recipients.user_id),1) END read_rate " +
      "FROM alerts a JOIN users creator ON creator.id=a.created_by " + recipientJoin + " WHERE " + where +
      " GROUP BY a.id,creator.name,creator.division ORDER BY a.created_at DESC",
      "SELECT COUNT(*) total FROM alerts a JOIN users creator ON creator.id=a.created_by WHERE " + where,
      values,
      filters
    )
  ]);
  const totals = summary.rows[0] || {};
  const recipientTotal = Number(totals.recipients || 0);
  const readTotal = Number(totals.read_recipients || 0);
  return {
    kpis: [
      kpi("notices", "Notices", Number(totals.total || 0)),
      kpi("published", "Published", Number(totals.published || 0), "good"),
      kpi("pending", "Pending approval", Number(totals.pending || 0), totals.pending ? "warning" : "neutral"),
      kpi("recipients", "Recipient notification records", recipientTotal),
      kpi("read", "Recipients with a read receipt", readTotal, "good"),
      kpi("read-rate", "Read receipt rate", recipientTotal ? (Math.round((readTotal * 1000) / recipientTotal) / 10) + "%" : "—")
    ],
    charts: [
      chart("status", "Notice publication status", "donut", statuses.rows, "status"),
      chart("severity", "Notice severity", "bar", severityRows.rows, "severity"),
      chart("readership", "Recipient read receipts", "bar", [
        { label: "Read", value: readTotal },
        { label: "Unread", value: Number(totals.unread_recipients || 0) }
      ], "read_status")
    ],
    columns: ["title","severity","audience_role","created_by_name","division","status","created_at","expires_at","recipient_count","read_count","unread_count","read_rate"],
    ...list,
    notices: [
      "Readership is calculated from per-user notice notification read receipts. Opening a notice is not treated as a separate formal acknowledgement, and the current source schema does not provide an acknowledgement register.",
      "Recipient totals count unique users with a notice notification record; they do not infer recipients from audience settings."
    ]
  };
}

const providers = {
  assignmentStatus: allWorkStatus,
  overdueAgeing: allWorkOverdue,
  workloadDistribution: allWorkload,
  directoratePerformance: allDirectoratePerformance,
  executiveOverview: executiveOverviewWithLifecycle,
  researchOutputs,
  documentActivity,
  felixUsage,
  meetingDelivery,
  noticeReadership,
  leaveUtilisation,
};
export async function reportCatalogue(user) {
  const permissions = reportPermissions(user);
  const [favouriteResult, overrideResult] = await Promise.all([
    query("SELECT report_key FROM user_report_favourites WHERE user_id=$1", [
      user.id,
    ]),
    query(
      "SELECT report_key,enabled,access_note FROM report_definition_overrides",
    ),
  ]);
  const favourites = new Set(favouriteResult.rows.map((r) => r.report_key));
  const overrides = new Map(
    overrideResult.rows.map((row) => [row.report_key, row]),
  );
  return [...reportRegistry.values()]
    .map((def) => ({
      ...def,
      ...(overrides.get(def.key) || {}),
      favourite: favourites.has(def.key),
    }))
    .filter((def) => def.enabled && permissions.includes(def.permission));
}
export async function reportSummary(user) {
  if (!isManagementRole(user.role))
    throw Object.assign(
      new Error(
        "The organisation-wide report summary is available only to managers.",
      ),
      { status: 403 },
    );
  const catalogue = await reportCatalogue(user),
    reports = [];
  for (const definition of catalogue.filter(
    (item) => item.available && item.provider,
  )) {
    try {
      const result = await reportData(user, definition.key, {
        page: 1,
        pageSize: 10,
      });
      reports.push({
        key: definition.key,
        title: definition.title,
        category: definition.category,
        level: definition.level,
        scope: result.scope,
        kpis: result.kpis.slice(0, 6),
        recordCount: result.pagination?.total ?? result.rows.length,
        generatedAt: result.generatedAt,
        available: true,
      });
    } catch (error) {
      reports.push({
        key: definition.key,
        title: definition.title,
        category: definition.category,
        level: definition.level,
        kpis: [],
        recordCount: 0,
        available: false,
        error: error.message,
      });
    }
  }
  return {
    scope: reportScope(user),
    reportCount: reports.length,
    availableCount: reports.filter((item) => item.available).length,
    reports,
    generatedAt: new Date().toISOString(),
  };
}
export async function reportData(user, key, input, options = {}) {
  const definition = getReportDefinition(key);
  if (!definition)
    throw Object.assign(new Error("Report not found."), { status: 404 });
  const override = (
    await query(
      "SELECT enabled FROM report_definition_overrides WHERE report_key=$1",
      [key],
    )
  ).rows[0];
  if (override?.enabled === false)
    throw Object.assign(
      new Error("This report has been disabled by an administrator."),
      { status: 403, auditDenied: true },
    );
  if (!canAccessReport(user, definition))
    throw Object.assign(
      new Error("You do not have permission to view this report."),
      { status: 403, auditDenied: true },
    );
  if (!definition.available || !definition.provider)
    return {
      report: definition,
      filters: {},
      period: {},
      kpis: [],
      charts: [],
      columns: [],
      rows: [],
      pagination: { page: 1, pageSize: 25, total: 0, pages: 0 },
      generatedAt: new Date().toISOString(),
      scope: reportScope(user),
      available: false,
      notices: [definition.unavailableReason],
    };
  const filters = parseFilters(input, options),
    scope = reportScope(user),
    result = await providers[definition.provider](filters, scope);
  return {
    report: definition,
    filters,
    period: { from: filters.from || null, to: filters.to || null },
    ...result,
    generatedAt: new Date().toISOString(),
    scope,
    available: true,
    exportModel: {
      title: definition.title,
      period: { from: filters.from || null, to: filters.to || null },
      generatedAt: new Date().toISOString(),
      scope,
      recordCount: result.pagination?.total ?? result.rows.length,
      kpis: result.kpis,
      charts: result.charts,
      sections: result.sections || [],
      notices: result.notices || [],
      columns: result.columns,
      rows: result.rows,
    },
  };
}
export async function auditReportAccess(user, key, denied = false) {
  if (
    denied ||
    ["EXECUTIVE"].includes(getReportDefinition(key)?.level) ||
    ["Audit & Compliance", "Workforce", "Meetings", "Notices"].includes(
      getReportDefinition(key)?.category,
    )
  )
    await transaction((client) =>
      audit(
        client,
        user.id,
        denied ? "REPORT_ACCESS_DENIED" : "REPORT_ACCESSED",
        "report",
        key,
        { role: user.role },
      ),
    );
}
export async function setFavourite(user, key, favourite) {
  if (!getReportDefinition(key))
    throw Object.assign(new Error("Report not found."), { status: 404 });
  if (favourite)
    await query(
      "INSERT INTO user_report_favourites(user_id,report_key)VALUES($1,$2)ON CONFLICT DO NOTHING",
      [user.id, key],
    );
  else
    await query(
      "DELETE FROM user_report_favourites WHERE user_id=$1 AND report_key=$2",
      [user.id, key],
    );
  return { key, favourite };
}
export async function reportViews(user, key) {
  if (!getReportDefinition(key))
    throw Object.assign(new Error("Report not found."), { status: 404 });
  return (
    await query(
      "SELECT id,name,filters,is_default,created_at,updated_at FROM user_report_views WHERE user_id=$1 AND report_key=$2 ORDER BY is_default DESC,updated_at DESC",
      [user.id, key],
    )
  ).rows;
}
export async function saveReportView(
  user,
  key,
  { name, filters, isDefault = false },
) {
  if (!getReportDefinition(key))
    throw Object.assign(new Error("Report not found."), { status: 404 });
  if (!name?.trim())
    throw Object.assign(new Error("A saved view name is required."), {
      status: 400,
    });
  return transaction(async (client) => {
    if (isDefault)
      await client.query(
        "UPDATE user_report_views SET is_default=FALSE WHERE user_id=$1 AND report_key=$2",
        [user.id, key],
      );
    const row=(
      await client.query(
        `INSERT INTO user_report_views(user_id,report_key,name,filters,is_default)VALUES($1,$2,$3,$4,$5)ON CONFLICT(user_id,report_key,name)DO UPDATE SET filters=EXCLUDED.filters,is_default=EXCLUDED.is_default,updated_at=NOW() RETURNING id,name,filters,is_default,created_at,updated_at`,
        [user.id, key, name.trim(), filters || {}, Boolean(isDefault)],
      )
    ).rows[0];
    await audit(client,user.id,"REPORT_VIEW_SAVED","report_view",row.id,{reportKey:key,name:row.name,isDefault:row.is_default,filterKeys:Object.keys(filters||{})});
    return row;
  });
}
export async function deleteReportView(user, key, id) {
  return transaction(async(client)=>{
    const removed=await client.query(
      "DELETE FROM user_report_views WHERE id=$1 AND user_id=$2 AND report_key=$3 RETURNING id,name",
      [id,user.id,key],
    );
    if(!removed.rowCount)
      throw Object.assign(new Error("Saved view not found."),{status:404});
    await audit(client,user.id,"REPORT_VIEW_DELETED","report_view",id,{reportKey:key,name:removed.rows[0].name});
    return {id};
  });
}
export async function recordReportExport(user, key, format, filters, rowCount) {
  await transaction(async (client) => {
    await client.query(
      "INSERT INTO report_exports(user_id,report_key,format,filters,row_count)VALUES($1,$2,$3,$4,$5)",
      [user.id, key, format, filters || {}, rowCount],
    );
    await audit(client, user.id, "REPORT_EXPORTED", "report", key, {
      format,
      rowCount,
    });
  });
}
export const categories = () => reportCategories;
