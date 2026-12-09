/**
 * A small, strict Google Ads Query Language builder.
 * Field names are validated against an identifier pattern and literal values are escaped, so
 * user-provided filters can never inject arbitrary GAQL.
 * https://developers.google.com/google-ads/api/docs/query/overview
 */
const FIELD_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
const RESOURCE_RE = /^[a-z][a-z0-9_]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ENUM_RE = /^[A-Z][A-Z0-9_]*$/;

export type GaqlOperator = "=" | "!=" | ">" | ">=" | "<" | "<=" | "IN" | "NOT IN" | "LIKE" | "NOT LIKE" | "CONTAINS ANY" | "IS NULL" | "IS NOT NULL" | "BETWEEN";

export class GaqlError extends Error {}

function assertField(f: string) {
  if (!FIELD_RE.test(f)) throw new GaqlError(`Invalid GAQL field: ${f}`);
}

export function gaqlString(v: string): string {
  return `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

function literal(v: string | number | boolean): string {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new GaqlError("Invalid numeric literal");
    return String(v);
  }
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (ENUM_RE.test(v)) return v; // enum constant
  return gaqlString(v);
}

export class GaqlQuery {
  private fields: string[] = [];
  private resource = "";
  private conditions: string[] = [];
  private orderings: string[] = [];
  private limitValue?: number;
  private params: string[] = [];

  select(...fields: string[]) {
    fields.forEach(assertField);
    this.fields.push(...fields);
    return this;
  }

  from(resource: string) {
    if (!RESOURCE_RE.test(resource)) throw new GaqlError(`Invalid GAQL resource: ${resource}`);
    this.resource = resource;
    return this;
  }

  where(field: string, op: GaqlOperator, value?: string | number | boolean | (string | number)[]) {
    assertField(field);
    if (op === "IS NULL" || op === "IS NOT NULL") {
      this.conditions.push(`${field} ${op}`);
      return this;
    }
    if (op === "IN" || op === "NOT IN" || op === "CONTAINS ANY") {
      if (!Array.isArray(value) || value.length === 0) throw new GaqlError(`${op} needs a non-empty list`);
      this.conditions.push(`${field} ${op} (${value.map((v) => literal(v)).join(", ")})`);
      return this;
    }
    if (value === undefined || Array.isArray(value)) throw new GaqlError(`Operator ${op} needs a single value`);
    this.conditions.push(`${field} ${op} ${literal(value)}`);
    return this;
  }

  /** segments.date BETWEEN 'from' AND 'to' */
  dateRange(from: string, to: string, field = "segments.date") {
    assertField(field);
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) throw new GaqlError("Dates must be YYYY-MM-DD");
    this.conditions.push(`${field} BETWEEN '${from}' AND '${to}'`);
    return this;
  }

  during(preset: "TODAY" | "YESTERDAY" | "LAST_7_DAYS" | "LAST_14_DAYS" | "LAST_30_DAYS" | "THIS_MONTH" | "LAST_MONTH", field = "segments.date") {
    assertField(field);
    this.conditions.push(`${field} DURING ${preset}`);
    return this;
  }

  orderBy(field: string, dir: "ASC" | "DESC" = "ASC") {
    assertField(field);
    this.orderings.push(`${field} ${dir}`);
    return this;
  }

  limit(n: number) {
    if (!Number.isInteger(n) || n <= 0) throw new GaqlError("Invalid limit");
    this.limitValue = n;
    return this;
  }

  /** PARAMETERS include_drafts=true / omit_unselected_resource_names=true */
  parameter(name: "include_drafts" | "omit_unselected_resource_names", value: boolean) {
    this.params.push(`${name}=${value ? "true" : "false"}`);
    return this;
  }

  build(): string {
    if (!this.resource) throw new GaqlError("FROM resource is required");
    if (this.fields.length === 0) throw new GaqlError("SELECT needs at least one field");
    const parts = [`SELECT ${[...new Set(this.fields)].join(", ")}`, `FROM ${this.resource}`];
    if (this.conditions.length) parts.push(`WHERE ${this.conditions.join(" AND ")}`);
    if (this.orderings.length) parts.push(`ORDER BY ${this.orderings.join(", ")}`);
    if (this.limitValue) parts.push(`LIMIT ${this.limitValue}`);
    if (this.params.length) parts.push(`PARAMETERS ${this.params.join(", ")}`);
    return parts.join(" ");
  }

  toString() {
    return this.build();
  }
}

export const gaql = () => new GaqlQuery();

/** Light structural validation for hand-written query templates. */
export function validateGaql(query: string): void {
  const q = query.trim();
  if (!/^SELECT\s+.+\s+FROM\s+[a-z_]+/is.test(q)) throw new GaqlError("GAQL must have the form SELECT … FROM resource …");
  if (/;/.test(q)) throw new GaqlError("GAQL must not contain semicolons");
  const select = /^SELECT\s+(.+?)\s+FROM\s/is.exec(q)?.[1] ?? "";
  for (const f of select.split(",").map((s) => s.trim())) assertField(f);
}

/** Metrics that cannot be selected together with segments.date at some levels are handled by templates. */
export const CORE_METRICS = [
  "metrics.cost_micros",
  "metrics.impressions",
  "metrics.clicks",
  "metrics.ctr",
  "metrics.average_cpc",
  "metrics.average_cpm",
  "metrics.conversions",
  "metrics.all_conversions",
  "metrics.conversions_value",
  "metrics.all_conversions_value",
  "metrics.cost_per_conversion",
  "metrics.conversions_from_interactions_rate",
  "metrics.value_per_conversion",
];

/**
 * asset_group (Performance Max) rejects metrics.average_cpm with PROHIBITED_METRIC_IN_SELECT_OR_WHERE_CLAUSE.
 * CPM is derived from spend and impressions anyway, so asset-group rows simply omit the platform's own value.
 */
export const ASSET_GROUP_METRICS = CORE_METRICS.filter((m) => m !== "metrics.average_cpm");

export const CAMPAIGN_IS_METRICS = [
  "metrics.search_impression_share",
  "metrics.search_budget_lost_impression_share",
  "metrics.search_rank_lost_impression_share",
  "metrics.search_top_impression_share",
  "metrics.search_absolute_top_impression_share",
];
