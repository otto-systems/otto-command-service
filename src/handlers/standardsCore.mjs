import { executeDataCommand } from "../../../otto-data-extension/src/data-runtime.mjs";

const REQUIRED_COLUMNS_BY_TABLE = {
  standards_catalog: [
    "standard_uid",
    "framework_family",
    "framework_name",
    "jurisdiction",
    "subject",
    "grade_band",
    "standard_text",
    "version_label",
    "status",
    "capture_date",
    "source_type",
    "created_at",
    "updated_at"
  ],
  nad_anchor: ["nad_uid", "nad_text", "subject", "grade_band", "worldview_flag", "anchor_status", "created_at", "updated_at"],
  crosswalk_matches: [
    "match_uid",
    "nad_uid",
    "external_uid",
    "match_type",
    "confidence",
    "rationale",
    "review_status",
    "source_priority_rank",
    "created_at",
    "updated_at"
  ]
};

const RANK_BY_MATCH_TYPE = {
  direct_source: 1,
  modernized_successor: 2,
  close_match: 3,
  no_match: 4
};

function norm(value) {
  return String(value ?? "").trim();
}

function readRows(input, candidates) {
  for (const key of candidates) {
    if (Array.isArray(input?.[key])) {
      return input[key];
    }
  }

  return [];
}

function readFilter(value) {
  const text = norm(value);
  return text.toLowerCase();
}

function recordIssue(issues, issue) {
  issues.push(issue);
}

async function toCsvSheet(sheetName, rows, columnOrder = []) {
  const exported = await executeDataCommand("data.records.export", {
    format: "csv",
    records: rows,
    columnOrder
  });

  return {
    name: sheetName,
    format: "csv",
    body: String(exported.body ?? ""),
    rowCount: Number(exported.count || 0)
  };
}

export async function catalogImport(input = {}) {
  const table = norm(input.table).toLowerCase();
  if (!REQUIRED_COLUMNS_BY_TABLE[table]) {
    throw new Error(`Unsupported catalog table: ${table}`);
  }

  const body = String(input.content ?? input.body ?? "");
  const format = norm(input.format || "csv").toLowerCase();
  const strict = input.strictUnknownColumns === undefined ? false : Boolean(input.strictUnknownColumns);

  const imported = await executeDataCommand("data.records.import", {
    body,
    format,
    requiredColumns: REQUIRED_COLUMNS_BY_TABLE[table],
    strictUnknownColumns: strict
  });

  return {
    table,
    mode: norm(input.mode || "validate_only") || "validate_only",
    accepted: Number(imported.count || 0),
    rejected: Number(imported.rejectedCount || 0),
    warnings: 0,
    errors: Array.isArray(imported.issues) ? imported.issues : [],
    records: Array.isArray(imported.records) ? imported.records : []
  };
}

export async function catalogValidate(input = {}) {
  const standardsCatalog = readRows(input, ["standards_catalog", "standardsCatalog"]);
  const nadAnchor = readRows(input, ["nad_anchor", "nadAnchor"]);
  const crosswalkMatches = readRows(input, ["crosswalk_matches", "crosswalkMatches"]);

  const issues = [];
  const standardsById = new Set();
  const nadById = new Set();

  standardsCatalog.forEach((row, index) => {
    const standardUid = norm(row.standard_uid);
    if (!standardUid) {
      recordIssue(issues, {
        table: "standards_catalog",
        row: index + 1,
        column: "standard_uid",
        code: "MISSING_REQUIRED_FIELD",
        message: "standard_uid is required"
      });
      return;
    }

    standardsById.add(standardUid);
  });

  nadAnchor.forEach((row, index) => {
    const nadUid = norm(row.nad_uid);
    if (!nadUid) {
      recordIssue(issues, {
        table: "nad_anchor",
        row: index + 1,
        column: "nad_uid",
        code: "MISSING_REQUIRED_FIELD",
        message: "nad_uid is required"
      });
      return;
    }

    nadById.add(nadUid);
  });

  crosswalkMatches.forEach((row, index) => {
    const nadUid = norm(row.nad_uid);
    const externalUid = norm(row.external_uid);
    const matchType = norm(row.match_type);
    const rank = Number(row.source_priority_rank);

    if (!nadById.has(nadUid)) {
      recordIssue(issues, {
        table: "crosswalk_matches",
        row: index + 1,
        column: "nad_uid",
        code: "MISSING_REFERENCE",
        message: `nad_uid does not resolve in nad_anchor: ${nadUid}`
      });
    }

    if (externalUid && !standardsById.has(externalUid)) {
      recordIssue(issues, {
        table: "crosswalk_matches",
        row: index + 1,
        column: "external_uid",
        code: "MISSING_REFERENCE",
        message: `external_uid does not resolve in standards_catalog: ${externalUid}`
      });
    }

    const expectedRank = RANK_BY_MATCH_TYPE[matchType];
    if (expectedRank && Number.isFinite(rank) && expectedRank !== rank) {
      recordIssue(issues, {
        table: "crosswalk_matches",
        row: index + 1,
        column: "source_priority_rank",
        code: "RANK_MISMATCH",
        message: `source_priority_rank ${rank} does not match match_type ${matchType} (${expectedRank})`
      });
    }
  });

  return {
    ok: issues.length === 0,
    issues,
    checkedAt: new Date().toISOString()
  };
}

export async function crosswalkRefresh(input = {}) {
  const standardsCatalog = readRows(input, ["standards_catalog", "standardsCatalog"]);
  const nadAnchor = readRows(input, ["nad_anchor", "nadAnchor"]);
  const crosswalkMatches = readRows(input, ["crosswalk_matches", "crosswalkMatches"]);
  const includeUnmatched = input.includeUnmatched === undefined ? true : Boolean(input.includeUnmatched);

  const subjectFilter = readFilter(input.subject);
  const gradeFilter = readFilter(input.grade_band ?? input.gradeBand);

  const nadRows = nadAnchor.filter((row) => {
    if (subjectFilter && readFilter(row.subject) !== subjectFilter) {
      return false;
    }

    if (gradeFilter && readFilter(row.grade_band) !== gradeFilter) {
      return false;
    }

    return true;
  });

  const nadSet = new Set(nadRows.map((row) => norm(row.nad_uid)));
  const standardsById = new Map(standardsCatalog.map((row) => [norm(row.standard_uid), row]));

  const rows = [];
  for (const match of crosswalkMatches) {
    const nadUid = norm(match.nad_uid);
    if (!nadSet.has(nadUid)) {
      continue;
    }

    const matchType = norm(match.match_type);
    if (!includeUnmatched && matchType === "no_match") {
      continue;
    }

    const externalUid = norm(match.external_uid);
    const external = standardsById.get(externalUid) || null;

    rows.push({
      nad_uid: nadUid,
      external_uid: externalUid,
      match_type: matchType,
      source_priority_rank: Number(match.source_priority_rank || 999),
      confidence: norm(match.confidence),
      rationale: norm(match.rationale),
      subject: norm(external?.subject),
      grade_band: norm(external?.grade_band)
    });
  }

  rows.sort((left, right) => {
    return (
      left.source_priority_rank - right.source_priority_rank ||
      left.nad_uid.localeCompare(right.nad_uid) ||
      left.external_uid.localeCompare(right.external_uid)
    );
  });

  return {
    count: rows.length,
    rows,
    generatedAt: new Date().toISOString()
  };
}

export async function crosswalkQuery(input = {}) {
  const crosswalkMatches = readRows(input, ["crosswalk_matches", "crosswalkMatches"]);
  const nadUid = norm(input.nad_uid || input.nadUid);
  const externalUid = norm(input.external_uid || input.externalUid);
  const matchType = norm(input.match_type || input.matchType);
  const limit = Number.isFinite(Number(input.limit)) ? Math.max(0, Number(input.limit)) : crosswalkMatches.length;

  let rows = crosswalkMatches.filter((row) => {
    if (nadUid && norm(row.nad_uid) !== nadUid) {
      return false;
    }

    if (externalUid && norm(row.external_uid) !== externalUid) {
      return false;
    }

    if (matchType && norm(row.match_type) !== matchType) {
      return false;
    }

    return true;
  });

  rows = rows.slice(0, limit);

  return {
    count: rows.length,
    matches: rows
  };
}

export async function standardsSearch(input = {}) {
  const standardsCatalog = readRows(input, ["standards_catalog", "standardsCatalog"]);
  const nadAnchor = readRows(input, ["nad_anchor", "nadAnchor"]);
  const crosswalkMatches = readRows(input, ["crosswalk_matches", "crosswalkMatches"]);

  const query = readFilter(input.query);
  if (!query) {
    return { count: 0, results: [] };
  }

  const subjectFilter = readFilter(input.subject);
  const familyFilter = readFilter(input.framework_family || input.frameworkFamily);
  const stateFilter = readFilter(input.state_code || input.stateCode);
  const limit = Number.isFinite(Number(input.limit)) ? Math.max(0, Number(input.limit)) : 100;

  const bestMatchByExternal = new Map();
  crosswalkMatches
    .slice()
    .sort((left, right) => Number(left.source_priority_rank || 999) - Number(right.source_priority_rank || 999))
    .forEach((row) => {
      const externalUid = norm(row.external_uid);
      if (!externalUid || bestMatchByExternal.has(externalUid)) {
        return;
      }

      bestMatchByExternal.set(externalUid, norm(row.nad_uid));
    });

  const results = [];

  for (const row of nadAnchor) {
    const subject = readFilter(row.subject);
    if (subjectFilter && subject !== subjectFilter) {
      continue;
    }

    const haystack = `${norm(row.nad_uid)} ${norm(row.nad_code)} ${norm(row.nad_text)}`.toLowerCase();
    if (!haystack.includes(query)) {
      continue;
    }

    results.push({
      standard_uid: norm(row.nad_uid),
      framework_family: "NAD",
      source_code: norm(row.nad_code),
      standard_text: norm(row.nad_text),
      matched_nad_uid: norm(row.nad_uid)
    });
  }

  for (const row of standardsCatalog) {
    const subject = readFilter(row.subject);
    const family = readFilter(row.framework_family);
    const state = readFilter(row.state_code);

    if (subjectFilter && subject !== subjectFilter) {
      continue;
    }

    if (familyFilter && family !== familyFilter) {
      continue;
    }

    if (stateFilter && state !== stateFilter) {
      continue;
    }

    const haystack = `${norm(row.standard_uid)} ${norm(row.source_code)} ${norm(row.standard_text)}`.toLowerCase();
    if (!haystack.includes(query)) {
      continue;
    }

    const standardUid = norm(row.standard_uid);
    results.push({
      standard_uid: standardUid,
      framework_family: norm(row.framework_family),
      source_code: norm(row.source_code),
      standard_text: norm(row.standard_text),
      matched_nad_uid: bestMatchByExternal.get(standardUid) || ""
    });
  }

  return {
    count: Math.min(results.length, limit),
    results: results.slice(0, limit)
  };
}

export async function exportReview(input = {}) {
  const standardsCatalog = readRows(input, ["standards_catalog", "standardsCatalog"]);
  const nadAnchor = readRows(input, ["nad_anchor", "nadAnchor"]);
  const crosswalkMatches = readRows(input, ["crosswalk_matches", "crosswalkMatches"]);
  const unmatchedExternal = readRows(input, ["unmatched_external", "unmatchedExternal"]);

  const subjectFilter = readFilter(input.subject);
  const gradeFilter = readFilter(input.grade_band ?? input.gradeBand);

  const nadMaster = nadAnchor.filter((row) => {
    if (subjectFilter && readFilter(row.subject) !== subjectFilter) {
      return false;
    }

    if (gradeFilter && readFilter(row.grade_band) !== gradeFilter) {
      return false;
    }

    return true;
  });

  const nadById = new Map(nadMaster.map((row) => [norm(row.nad_uid), row]));
  const standardsById = new Map(standardsCatalog.map((row) => [norm(row.standard_uid), row]));

  const scopedMatches = crosswalkMatches.filter((row) => nadById.has(norm(row.nad_uid)));

  const toReviewRow = (match) => {
    const nadUid = norm(match.nad_uid);
    const extUid = norm(match.external_uid);
    const nad = nadById.get(nadUid) || {};
    const ext = standardsById.get(extUid) || {};
    return {
      match_uid: norm(match.match_uid),
      nad_uid: nadUid,
      nad_code: norm(nad.nad_code),
      nad_text: norm(nad.nad_text),
      external_uid: extUid,
      external_code: norm(ext.source_code),
      external_text: norm(ext.standard_text),
      framework_family: norm(ext.framework_family),
      match_type: norm(match.match_type),
      confidence: norm(match.confidence),
      rationale: norm(match.rationale),
      review_status: norm(match.review_status),
      reviewer: norm(match.reviewer),
      review_date: norm(match.review_date)
    };
  };

  const directRows = scopedMatches.filter((row) => norm(row.match_type) === "direct_source").map(toReviewRow);
  const modernRows = scopedMatches.filter((row) => norm(row.match_type) === "modernized_successor").map(toReviewRow);
  const closeRows = scopedMatches.filter((row) => norm(row.match_type) === "close_match").map(toReviewRow);

  const noMatchRows = scopedMatches
    .filter((row) => norm(row.match_type) === "no_match")
    .map((row) => {
      const base = toReviewRow(row);
      return {
        ...base,
        no_match_reason: norm(row.rationale)
      };
    });

  const unmatchedRows = unmatchedExternal.map((row) => {
    const extUid = norm(row.external_uid);
    const ext = standardsById.get(extUid) || {};
    return {
      unmatched_uid: norm(row.unmatched_uid),
      external_uid: extUid,
      external_code: norm(ext.source_code),
      external_text: norm(ext.standard_text),
      framework_family: norm(ext.framework_family),
      reason_code: norm(row.reason_code),
      notes: norm(row.notes),
      review_status: norm(row.review_status)
    };
  });

  const searchIndex = [];
  for (const row of nadMaster) {
    searchIndex.push({
      record_type: "NAD",
      uid: norm(row.nad_uid),
      code: norm(row.nad_code),
      text: norm(row.nad_text),
      subject: norm(row.subject),
      grade_band: norm(row.grade_band)
    });
  }

  for (const row of standardsCatalog) {
    if (subjectFilter && readFilter(row.subject) !== subjectFilter) {
      continue;
    }
    if (gradeFilter && readFilter(row.grade_band) !== gradeFilter) {
      continue;
    }

    searchIndex.push({
      record_type: "EXTERNAL",
      uid: norm(row.standard_uid),
      code: norm(row.source_code),
      text: norm(row.standard_text),
      subject: norm(row.subject),
      grade_band: norm(row.grade_band)
    });
  }

  const reviewQueue = scopedMatches
    .filter((row) => {
      const reviewStatus = readFilter(row.review_status);
      const confidence = readFilter(row.confidence);
      const matchType = readFilter(row.match_type);
      const rationale = norm(row.rationale);
      return reviewStatus !== "approved" || confidence === "low" || matchType === "no_match" || !rationale;
    })
    .map((row) => ({
      match_uid: norm(row.match_uid),
      nad_uid: norm(row.nad_uid),
      external_uid: norm(row.external_uid),
      match_type: norm(row.match_type),
      confidence: norm(row.confidence),
      rationale: norm(row.rationale),
      review_status: norm(row.review_status),
      queue_reason: [
        readFilter(row.review_status) !== "approved" ? "review_status_not_approved" : "",
        readFilter(row.confidence) === "low" ? "low_confidence" : "",
        readFilter(row.match_type) === "no_match" ? "no_match" : "",
        !norm(row.rationale) ? "missing_rationale" : ""
      ]
        .filter(Boolean)
        .join(";")
    }));

  const sheets = [
    await toCsvSheet("NAD_Master", nadMaster),
    await toCsvSheet("Matches_Direct_Source", directRows),
    await toCsvSheet("Matches_Modern_Versions", modernRows),
    await toCsvSheet("Matches_Close", closeRows),
    await toCsvSheet("Unmatched_External", [...noMatchRows, ...unmatchedRows]),
    await toCsvSheet("Search_Index", searchIndex),
    await toCsvSheet("Review_Queue", reviewQueue)
  ];

  return {
    format: norm(input.output || "csv_bundle") || "csv_bundle",
    generatedAt: new Date().toISOString(),
    sheetCount: sheets.length,
    sheets,
    reviewQueueCount: reviewQueue.length
  };
}

export async function exportFacts(input = {}) {
  const standardsCatalog = readRows(input, ["standards_catalog", "standardsCatalog"]);
  const nadAnchor = readRows(input, ["nad_anchor", "nadAnchor"]);
  const crosswalkMatches = readRows(input, ["crosswalk_matches", "crosswalkMatches"]);

  const subjectFilters = Array.isArray(input.subjects)
    ? input.subjects.map((value) => readFilter(value))
    : [readFilter(input.subject)];
  const validSubjectFilters = subjectFilters.filter(Boolean);
  const subjectFilterSet = new Set(validSubjectFilters);
  const gradeFilter = readFilter(input.grade_band ?? input.gradeBand);
  const reviewStatusFilter = readFilter(input.review_status || "approved");
  const dedupe = input.dedupe === undefined ? true : Boolean(input.dedupe);

  const nadById = new Map(
    nadAnchor
      .filter((row) => {
        if (validSubjectFilters.length && !subjectFilterSet.has(readFilter(row.subject))) {
          return false;
        }

        if (gradeFilter && readFilter(row.grade_band) !== gradeFilter) {
          return false;
        }

        return true;
      })
      .map((row) => [norm(row.nad_uid), row])
  );

  const standardsById = new Map(standardsCatalog.map((row) => [norm(row.standard_uid), row]));

  const factsRows = crosswalkMatches
    .filter((row) => {
      const nadUid = norm(row.nad_uid);
      const externalUid = norm(row.external_uid);
      const matchType = readFilter(row.match_type);
      const reviewStatus = readFilter(row.review_status);
      const nad = nadById.get(nadUid) || {};
      const rowSubject = readFilter(nad.subject);

      if (!nadById.has(nadUid)) {
        return false;
      }

      if (validSubjectFilters.length && !subjectFilterSet.has(rowSubject)) {
        return false;
      }

      if (reviewStatusFilter && reviewStatus !== reviewStatusFilter) {
        return false;
      }

      if (!externalUid || matchType === "no_match") {
        return false;
      }

      return true;
    })
    .map((match) => {
      const nad = nadById.get(norm(match.nad_uid)) || {};
      const standard = standardsById.get(norm(match.external_uid)) || {};

      return {
        nad_uid: norm(nad.nad_uid),
        nad_code: norm(nad.nad_code),
        nad_text: norm(nad.nad_text),
        subject: norm(nad.subject || standard.subject),
        grade_band: norm(nad.grade_band || standard.grade_band),
        external_uid: norm(match.external_uid),
        external_code: norm(standard.source_code),
        external_text: norm(standard.standard_text),
        framework_family: norm(standard.framework_family),
        match_type: norm(match.match_type),
        confidence: norm(match.confidence),
        review_status: norm(match.review_status),
        rationale: norm(match.rationale),
        source_priority_rank: Number(match.source_priority_rank || 999)
      };
    })
    .sort((left, right) => {
      return (
        left.source_priority_rank - right.source_priority_rank ||
        left.nad_uid.localeCompare(right.nad_uid) ||
        left.external_uid.localeCompare(right.external_uid) ||
        left.match_type.localeCompare(right.match_type)
      );
    });

  const seenKeys = new Set();
  let duplicatesDetected = 0;
  let duplicatesSuppressed = 0;
  const exportedRows = [];

  for (const row of factsRows) {
    const key = `${row.nad_uid}|${row.external_uid}|${row.match_type}`;
    if (seenKeys.has(key)) {
      duplicatesDetected += 1;
      if (dedupe) {
        duplicatesSuppressed += 1;
        continue;
      }
    }

    seenKeys.add(key);
    exportedRows.push({
      nad_uid: row.nad_uid,
      nad_code: row.nad_code,
      nad_text: row.nad_text,
      subject: row.subject,
      grade_band: row.grade_band,
      external_uid: row.external_uid,
      external_code: row.external_code,
      external_text: row.external_text,
      framework_family: row.framework_family,
      match_type: row.match_type,
      confidence: row.confidence,
      review_status: row.review_status,
      rationale: row.rationale
    });
  }

  const requiredColumns = [
    "nad_uid",
    "nad_code",
    "nad_text",
    "subject",
    "grade_band",
    "external_uid",
    "external_code",
    "external_text",
    "framework_family",
    "match_type",
    "confidence",
    "review_status",
    "rationale"
  ];

  const exported = await executeDataCommand("data.records.export", {
    format: "csv",
    records: exportedRows,
    columnOrder: requiredColumns
  });

  const qaChecklist = [
    {
      id: "approved_only",
      passed: exportedRows.every((row) => readFilter(row.review_status) === "approved"),
      detail: "All exported rows use approved review_status"
    },
    {
      id: "duplicate_free",
      passed: dedupe ? duplicatesSuppressed === duplicatesDetected : duplicatesDetected === 0,
      detail: dedupe
        ? "Duplicate rows were suppressed from final output"
        : "No duplicate rows were present while dedupe was disabled"
    },
    {
      id: "required_columns_present",
      passed: exportedRows.every((row) => requiredColumns.every((column) => Object.prototype.hasOwnProperty.call(row, column))),
      detail: "All FACTS adapter columns are present"
    },
    {
      id: "sample_non_empty",
      passed: exportedRows.length > 0,
      detail: "Pilot sample produced at least one row"
    }
  ];

  const subjectCoverage = Array.from(
    new Set(exportedRows.map((row) => row.subject).filter(Boolean).map((value) => String(value).trim()))
  ).sort();

  return {
    format: "csv",
    generatedAt: new Date().toISOString(),
    rowCount: Number(exported.count || 0),
    body: String(exported.body || ""),
    subjectCoverage,
    duplicateSummary: {
      dedupeEnabled: dedupe,
      duplicatesDetected,
      duplicatesSuppressed,
      remainingDuplicates: Math.max(0, duplicatesDetected - duplicatesSuppressed)
    },
    qaChecklist,
    qaPassed: qaChecklist.every((item) => item.passed)
  };
}

export async function reviewWriteback(input = {}) {
  const crosswalkMatches = readRows(input, ["crosswalk_matches", "crosswalkMatches"]);
  const decisions = readRows(input, ["decisions"]);

  const indexByMatch = new Map(crosswalkMatches.map((row, idx) => [norm(row.match_uid), idx]));
  const updated = crosswalkMatches.map((row) => ({ ...row }));
  let applied = 0;
  const skipped = [];

  for (const decision of decisions) {
    const matchUid = norm(decision.match_uid);
    const rowIndex = indexByMatch.get(matchUid);
    if (rowIndex === undefined) {
      skipped.push({
        match_uid: matchUid,
        reason: "match_not_found"
      });
      continue;
    }

    const target = updated[rowIndex];
    if (decision.review_status !== undefined) {
      target.review_status = norm(decision.review_status);
    }

    if (decision.reviewer !== undefined) {
      target.reviewer = norm(decision.reviewer);
    }

    if (decision.review_date !== undefined) {
      target.review_date = norm(decision.review_date);
    }

    if (decision.rationale !== undefined) {
      target.rationale = norm(decision.rationale);
    }

    target.updated_at = norm(decision.updated_at || new Date().toISOString());
    applied += 1;
  }

  return {
    applied,
    skipped,
    crosswalk_matches: updated
  };
}
