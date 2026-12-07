import { describe, expect, it } from "vitest";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

import { executeCommand, loadCommandSchemas } from "../src/index.js";

describe("command service schemas", () => {
  it("loads extracted command schemas", async () => {
    const schemas = await loadCommandSchemas();
    expect(schemas.length).toBeGreaterThan(0);
    expect(schemas.some((schema) => schema.name === "ai.discovery.scan")).toBe(true);
    expect(schemas.some((schema) => schema.name === "ai.discovery.inventory")).toBe(true);
    expect(schemas.some((schema) => schema.name === "config.show")).toBe(true);
    expect(schemas.some((schema) => schema.name === "data.records.import")).toBe(true);
    expect(schemas.some((schema) => schema.name === "standards.search")).toBe(true);
    expect(schemas.some((schema) => schema.name === "standards.export.review")).toBe(true);
    expect(schemas.some((schema) => schema.name === "standards.review.writeback")).toBe(true);
    expect(schemas.some((schema) => schema.name === "standards.export.facts")).toBe(true);
  });

  it("executes extracted config.show command", async () => {
    const result = await executeCommand("config.show", {
      path: "./tests/fixtures/missing-server.toml"
    });

    expect(result).toEqual({
      bind: "127.0.0.1:7430",
      bearer_token: null
    });
  });

  it("routes local AI discovery through the Otto command service", async () => {
    const maestroRoot = process.env.OTTO_MAESTRO_ROOT ?? path.resolve(process.cwd(), "../Maestro");
    process.env.OTTO_MAESTRO_ROOT = maestroRoot;
    const scan = await executeCommand("ai.discovery.scan", {
      rootPath: maestroRoot
    });
    expect(scan).toMatchObject({
      ok: true,
      registryCount: expect.any(Number),
      graphNodeCount: expect.any(Number),
      nodes: expect.any(Array)
    });

    const inventory = await executeCommand("ai.discovery.inventory", {});
    expect(inventory).toMatchObject({
      ok: true,
      nodes: expect.any(Array)
    });

    await expect(executeCommand("ai.discovery.inventory", { unexpected: true })).rejects.toThrow(
      "Unexpected parameter"
    );
  });

  it("routes Maestro repair and update lifecycle commands", async () => {
    const maestroRoot = process.env.OTTO_MAESTRO_ROOT ?? path.resolve(process.cwd(), "../Maestro");
    process.env.OTTO_MAESTRO_ROOT = maestroRoot;

    await expect(executeCommand("maestro.repair", { verifyOnly: true })).resolves.toMatchObject({
      ok: expect.any(Boolean)
    });

    await expect(executeCommand("maestro.update", { channel: "stable", dryRun: true })).resolves.toMatchObject({
      ok: true
    });
  });

  it("Maestro repair reports missing install artifacts for verifyOnly", async () => {
    const brokenRoot = fs.mkdtempSync(path.join(os.tmpdir(), "otto-broken-maestro-"));
    process.env.OTTO_MAESTRO_ROOT = brokenRoot;

    const result = await executeCommand("maestro.repair", { verifyOnly: true });
    expect(result).toMatchObject({
      ok: false,
      mode: "verify",
      missing: expect.any(Array)
    });
  });

  it("Otto notification commands persist and return feedback entries", async () => {
    const maestroRoot = process.env.OTTO_MAESTRO_ROOT ?? path.resolve(process.cwd(), "../Maestro");
    process.env.OTTO_MAESTRO_ROOT = maestroRoot;

    const emitted = await executeCommand("otto.notification.emit", {
      level: "success",
      source: "ai-center",
      title: "Scan complete",
      message: "Local AI scan completed"
    });
    expect(emitted).toMatchObject({ ok: true, entryId: expect.any(String) });

    const entries = await executeCommand("otto.notification.list", { limit: 20 });
    expect(entries).toMatchObject({ ok: true, entries: expect.any(Array) });
    expect(entries.entries.some((entry) => entry.title === "Scan complete")).toBe(true);

    await expect(executeCommand("otto.notification.emit", {
      level: "info",
      source: "test",
      title: "Missing message"
    })).rejects.toThrow("Missing required parameter 'message'");
  });

  it("Otto layout commands save, load, and reset user layout", async () => {
    const maestroRoot = process.env.OTTO_MAESTRO_ROOT ?? path.resolve(process.cwd(), "../Maestro");
    process.env.OTTO_MAESTRO_ROOT = maestroRoot;

    const saved = await executeCommand("otto.layout.save", {
      layout: {
        aiCenterCollapsed: true,
        panelOrder: ["runtime-health", "node-graph"]
      }
    });
    expect(saved).toMatchObject({ ok: true });

    const loaded = await executeCommand("otto.layout.get", {});
    expect(loaded).toMatchObject({
      ok: true,
      layout: {
        aiCenterCollapsed: true,
        panelOrder: ["runtime-health", "node-graph"]
      }
    });

    const reset = await executeCommand("otto.layout.reset", {});
    expect(reset).toMatchObject({ ok: true, layout: {} });
  });

  it("executes routed data.records.import csv command", async () => {
    const result = await executeCommand("data.records.import", {
      format: "csv",
      body: "id,title\nsci-1,Cell Structure\n",
      requiredColumns: ["id", "title"]
    });

    expect(result).toMatchObject({
      format: "csv",
      count: 1,
      rejectedCount: 0
    });
  });

  it("executes Science pilot standards flow from ingest to query", async () => {
    const now = "2026-09-28T00:00:00.000Z";
    const standardsCsv = [
      "standard_uid,framework_family,framework_name,jurisdiction,state_code,subject,grade_band,source_code,standard_text,version_label,status,capture_date,source_type,created_at,updated_at",
      "STD-STATE-OK-SCI-6-0001,STATE,Oklahoma Academic Standards,Oklahoma,OK,Science,6,OK.SCI.6.1,Analyze cell structures,2026,active,2026-09-28,official_live," + now + "," + now,
      "STD-NGSS-NAT-SCI-6-0001,NGSS,NGSS,National,,Science,6,MS-LS1-1,Conduct investigation for living things,2013,active,2026-09-28,official_live," + now + "," + now,
      "STD-STATE-OK-SCI-6-9999,STATE,Oklahoma Academic Standards,Oklahoma,OK,Science,6,OK.SCI.6.99,Non-aligned geology strand,2026,active,2026-09-28,official_live," + now + "," + now,
      "STD-STATE-OK-ELA-6-0001,STATE,Oklahoma Academic Standards,Oklahoma,OK,English Language Arts,6,OK.ELA.6.1,Read and analyze literature texts,2026,active,2026-09-28,official_live," + now + "," + now
    ].join("\n");

    const nadCsv = [
      "nad_uid,nad_code,nad_text,subject,grade_band,worldview_flag,anchor_status,created_at,updated_at",
      "NAD-SCI-6-0001,NAD.SCI.6.1,Explain structure and function of living cells,Science,6,no,active," + now + "," + now,
      "NAD-SCI-6-0002,NAD.SCI.6.2,Compare ecosystems and energy flow,Science,6,no,active," + now + "," + now,
      "NAD-ELA-6-0001,NAD.ELA.6.1,Read and analyze literature texts,English Language Arts,6,no,active," + now + "," + now
    ].join("\n");

    const crosswalkCsv = [
      "match_uid,nad_uid,external_uid,match_type,confidence,rationale,review_status,source_priority_rank,created_at,updated_at",
      "MAT-NAD-SCI-6-0001-a1,NAD-SCI-6-0001,STD-STATE-OK-SCI-6-0001,direct_source,high,Original NAD source alignment,approved,1," + now + "," + now,
      "MAT-NAD-SCI-6-0001-a2,NAD-SCI-6-0001,STD-NGSS-NAT-SCI-6-0001,modernized_successor,medium,Modern successor link,approved,2," + now + "," + now,
      "MAT-NAD-SCI-6-0002-a3,NAD-SCI-6-0002,STD-STATE-OK-SCI-6-9999,close_match,low,Closest available strand,approved,3," + now + "," + now,
      "MAT-NAD-SCI-6-0002-a4,NAD-SCI-6-0002,,no_match,low,No direct modern equivalent,pending,4," + now + "," + now,
      "MAT-NAD-ELA-6-0001-a1,NAD-ELA-6-0001,STD-STATE-OK-ELA-6-0001,direct_source,high,ELA direct match,approved,1," + now + "," + now
    ].join("\n");

    const standardsImport = await executeCommand("standards.catalog.import", {
      table: "standards_catalog",
      format: "csv",
      mode: "validate_only",
      content: `${standardsCsv}\n`
    });

    const nadImport = await executeCommand("standards.catalog.import", {
      table: "nad_anchor",
      format: "csv",
      mode: "validate_only",
      content: `${nadCsv}\n`
    });

    const crosswalkImport = await executeCommand("standards.catalog.import", {
      table: "crosswalk_matches",
      format: "csv",
      mode: "validate_only",
      content: `${crosswalkCsv}\n`
    });

    expect(standardsImport).toMatchObject({ accepted: 4, rejected: 0 });
    expect(nadImport).toMatchObject({ accepted: 3, rejected: 0 });
    expect(crosswalkImport).toMatchObject({ accepted: 5, rejected: 0 });

    const validation = await executeCommand("standards.catalog.validate", {
      standards_catalog: standardsImport.records,
      nad_anchor: nadImport.records,
      crosswalk_matches: crosswalkImport.records
    });

    expect(validation).toMatchObject({ ok: true });

    const refreshed = await executeCommand("standards.crosswalk.refresh", {
      subject: "Science",
      grade_band: "6",
      includeUnmatched: true,
      standards_catalog: standardsImport.records,
      nad_anchor: nadImport.records,
      crosswalk_matches: crosswalkImport.records
    });

    expect(refreshed.count).toBe(4);
    expect(refreshed.rows[0].source_priority_rank).toBe(1);

    const queried = await executeCommand("standards.crosswalk.query", {
      nad_uid: "NAD-SCI-6-0001",
      crosswalk_matches: crosswalkImport.records
    });

    expect(queried.count).toBe(2);

    const searched = await executeCommand("standards.search", {
      query: "cell",
      subject: "Science",
      limit: 10,
      standards_catalog: standardsImport.records,
      nad_anchor: nadImport.records,
      crosswalk_matches: crosswalkImport.records
    });

    expect(searched.count).toBeGreaterThanOrEqual(2);

    const reviewExport = await executeCommand("standards.export.review", {
      output: "csv_bundle",
      subject: "Science",
      grade_band: "6",
      standards_catalog: standardsImport.records,
      nad_anchor: nadImport.records,
      crosswalk_matches: crosswalkImport.records,
      unmatched_external: []
    });

    expect(reviewExport.sheetCount).toBe(7);
    expect(reviewExport.sheets.some((sheet) => sheet.name === "Review_Queue")).toBe(true);
    expect(reviewExport.reviewQueueCount).toBeGreaterThanOrEqual(1);

    const writeback = await executeCommand("standards.review.writeback", {
      crosswalk_matches: crosswalkImport.records,
      decisions: [
        {
          match_uid: "MAT-NAD-SCI-6-0002-a4",
          review_status: "approved",
          reviewer: "science-lead",
          review_date: "2026-09-28",
          rationale: "Accepted as intentional no-match"
        }
      ]
    });

    expect(writeback.applied).toBe(1);
    const updated = writeback.crosswalk_matches.find((row) => row.match_uid === "MAT-NAD-SCI-6-0002-a4");
    expect(updated.review_status).toBe("approved");
    expect(updated.reviewer).toBe("science-lead");

    const duplicateApproved = {
      ...crosswalkImport.records[1],
      match_uid: "MAT-NAD-SCI-6-0001-a2-dup"
    };

    const factsExport = await executeCommand("standards.export.facts", {
      subject: "Science",
      grade_band: "6",
      review_status: "approved",
      dedupe: true,
      standards_catalog: standardsImport.records,
      nad_anchor: nadImport.records,
      crosswalk_matches: [...writeback.crosswalk_matches, duplicateApproved]
    });

    expect(factsExport.qaPassed).toBe(true);
    expect(factsExport.duplicateSummary.duplicatesDetected).toBe(1);
    expect(factsExport.duplicateSummary.duplicatesSuppressed).toBe(1);
    expect(factsExport.duplicateSummary.remainingDuplicates).toBe(0);
    expect(factsExport.rowCount).toBeGreaterThanOrEqual(3);
    expect(factsExport.body.split("\n")[0]).toContain("nad_uid");

    const multiSubjectFacts = await executeCommand("standards.export.facts", {
      subjects: ["Science", "English Language Arts"],
      review_status: "approved",
      dedupe: true,
      standards_catalog: standardsImport.records,
      nad_anchor: nadImport.records,
      crosswalk_matches: writeback.crosswalk_matches
    });

    expect(multiSubjectFacts.qaPassed).toBe(true);
    expect(multiSubjectFacts.rowCount).toBeGreaterThan(0);
    expect(multiSubjectFacts.subjectCoverage).toEqual(["English Language Arts", "Science"]);
  });

  it("executes Mathematics subject expansion using the same generic subject-array export pattern", async () => {
    const now = "2026-09-28T00:00:00.000Z";
    const standardsCsv = [
      "standard_uid,framework_family,framework_name,jurisdiction,state_code,subject,grade_band,source_code,standard_text,version_label,status,capture_date,source_type,created_at,updated_at",
      "STD-STATE-OK-MATH-6-0001,STATE,Oklahoma Academic Standards,Oklahoma,OK,Mathematics,6,OK.MATH.6.1,Apply arithmetic properties to solve problems,2026,active,2026-09-28,official_live," + now + "," + now,
      "STD-STATE-OK-MATH-6-0002,STATE,Oklahoma Academic Standards,Oklahoma,OK,Mathematics,6,OK.MATH.6.2,Interpret ratios and unit rates,2026,active,2026-09-28,official_live," + now + "," + now
    ].join("\n");

    const nadCsv = [
      "nad_uid,nad_code,nad_text,subject,grade_band,worldview_flag,anchor_status,created_at,updated_at",
      "NAD-MATH-6-0001,NAD.MATH.6.1,Use arithmetic properties to solve problems,Mathematics,6,no,active," + now + "," + now,
      "NAD-MATH-6-0002,NAD.MATH.6.2,Interpret ratios and unit rates,Mathematics,6,no,active," + now + "," + now
    ].join("\n");

    const crosswalkCsv = [
      "match_uid,nad_uid,external_uid,match_type,confidence,rationale,review_status,source_priority_rank,created_at,updated_at",
      "MAT-NAD-MATH-6-0001-a1,NAD-MATH-6-0001,STD-STATE-OK-MATH-6-0001,direct_source,high,Mathematics direct source,approved,1," + now + "," + now,
      "MAT-NAD-MATH-6-0002-a1,NAD-MATH-6-0002,STD-STATE-OK-MATH-6-0002,direct_source,high,Mathematics direct source,approved,1," + now + "," + now
    ].join("\n");

    const standardsImport = await executeCommand("standards.catalog.import", {
      table: "standards_catalog",
      format: "csv",
      mode: "validate_only",
      content: `${standardsCsv}\n`
    });

    const nadImport = await executeCommand("standards.catalog.import", {
      table: "nad_anchor",
      format: "csv",
      mode: "validate_only",
      content: `${nadCsv}\n`
    });

    const crosswalkImport = await executeCommand("standards.catalog.import", {
      table: "crosswalk_matches",
      format: "csv",
      mode: "validate_only",
      content: `${crosswalkCsv}\n`
    });

    expect(standardsImport).toMatchObject({ accepted: 2, rejected: 0 });
    expect(nadImport).toMatchObject({ accepted: 2, rejected: 0 });
    expect(crosswalkImport).toMatchObject({ accepted: 2, rejected: 0 });

    const validation = await executeCommand("standards.catalog.validate", {
      standards_catalog: standardsImport.records,
      nad_anchor: nadImport.records,
      crosswalk_matches: crosswalkImport.records
    });

    expect(validation).toMatchObject({ ok: true });

    const factsExport = await executeCommand("standards.export.facts", {
      subjects: ["Science", "English Language Arts", "Mathematics"],
      review_status: "approved",
      dedupe: true,
      standards_catalog: [
        ...standardsImport.records,
        {
          standard_uid: "STD-STATE-OK-SCI-6-0001",
          framework_family: "STATE",
          framework_name: "Oklahoma Academic Standards",
          jurisdiction: "Oklahoma",
          state_code: "OK",
          subject: "Science",
          grade_band: "6",
          source_code: "OK.SCI.6.1",
          standard_text: "Analyze cell structures",
          version_label: "2026",
          status: "active",
          capture_date: "2026-09-28",
          source_type: "official_live",
          created_at: now,
          updated_at: now
        },
        {
          standard_uid: "STD-STATE-OK-ELA-6-0001",
          framework_family: "STATE",
          framework_name: "Oklahoma Academic Standards",
          jurisdiction: "Oklahoma",
          state_code: "OK",
          subject: "English Language Arts",
          grade_band: "6",
          source_code: "OK.ELA.6.1",
          standard_text: "Read and analyze literature texts",
          version_label: "2026",
          status: "active",
          capture_date: "2026-09-28",
          source_type: "official_live",
          created_at: now,
          updated_at: now
        }
      ],
      nad_anchor: [
        ...nadImport.records,
        {
          nad_uid: "NAD-SCI-6-0001",
          nad_code: "NAD.SCI.6.1",
          nad_text: "Explain structure and function of living cells",
          subject: "Science",
          grade_band: "6",
          worldview_flag: "no",
          anchor_status: "active",
          created_at: now,
          updated_at: now
        },
        {
          nad_uid: "NAD-ELA-6-0001",
          nad_code: "NAD.ELA.6.1",
          nad_text: "Read and analyze literature texts",
          subject: "English Language Arts",
          grade_band: "6",
          worldview_flag: "no",
          anchor_status: "active",
          created_at: now,
          updated_at: now
        }
      ],
      crosswalk_matches: [
        ...crosswalkImport.records,
        {
          match_uid: "MAT-NAD-SCI-6-0001-a1",
          nad_uid: "NAD-SCI-6-0001",
          external_uid: "STD-STATE-OK-SCI-6-0001",
          match_type: "direct_source",
          confidence: "high",
          rationale: "Science direct source",
          review_status: "approved",
          source_priority_rank: 1,
          created_at: now,
          updated_at: now
        },
        {
          match_uid: "MAT-NAD-ELA-6-0001-a1",
          nad_uid: "NAD-ELA-6-0001",
          external_uid: "STD-STATE-OK-ELA-6-0001",
          match_type: "direct_source",
          confidence: "high",
          rationale: "ELA direct source",
          review_status: "approved",
          source_priority_rank: 1,
          created_at: now,
          updated_at: now
        }
      ]
    });

    expect(factsExport.qaPassed).toBe(true);
    expect(factsExport.subjectCoverage).toEqual(["English Language Arts", "Mathematics", "Science"]);
    expect(factsExport.rowCount).toBeGreaterThan(0);
  });

  it("executes Social Studies subject expansion using the same generic subject-array export pattern", async () => {
    const now = "2026-09-28T00:00:00.000Z";
    const standardsCsv = [
      "standard_uid,framework_family,framework_name,jurisdiction,state_code,subject,grade_band,source_code,standard_text,version_label,status,capture_date,source_type,created_at,updated_at",
      "STD-STATE-OK-SS-6-0001,STATE,Oklahoma Academic Standards,Oklahoma,OK,Social Studies,6,OK.SS.6.1,Compare historical perspectives,2026,active,2026-09-28,official_live," + now + "," + now,
      "STD-STATE-OK-SS-6-0002,STATE,Oklahoma Academic Standards,Oklahoma,OK,Social Studies,6,OK.SS.6.2,Analyze civic participation,2026,active,2026-09-28,official_live," + now + "," + now
    ].join("\n");

    const nadCsv = [
      "nad_uid,nad_code,nad_text,subject,grade_band,worldview_flag,anchor_status,created_at,updated_at",
      "NAD-SS-6-0001,NAD.SS.6.1,Compare historical perspectives,Social Studies,6,no,active," + now + "," + now,
      "NAD-SS-6-0002,NAD.SS.6.2,Analyze civic participation,Social Studies,6,no,active," + now + "," + now
    ].join("\n");

    const crosswalkCsv = [
      "match_uid,nad_uid,external_uid,match_type,confidence,rationale,review_status,source_priority_rank,created_at,updated_at",
      "MAT-NAD-SS-6-0001-a1,NAD-SS-6-0001,STD-STATE-OK-SS-6-0001,direct_source,high,Social Studies direct source,approved,1," + now + "," + now,
      "MAT-NAD-SS-6-0002-a1,NAD-SS-6-0002,STD-STATE-OK-SS-6-0002,direct_source,high,Social Studies direct source,approved,1," + now + "," + now
    ].join("\n");

    const standardsImport = await executeCommand("standards.catalog.import", {
      table: "standards_catalog",
      format: "csv",
      mode: "validate_only",
      content: `${standardsCsv}\n`
    });

    const nadImport = await executeCommand("standards.catalog.import", {
      table: "nad_anchor",
      format: "csv",
      mode: "validate_only",
      content: `${nadCsv}\n`
    });

    const crosswalkImport = await executeCommand("standards.catalog.import", {
      table: "crosswalk_matches",
      format: "csv",
      mode: "validate_only",
      content: `${crosswalkCsv}\n`
    });

    expect(standardsImport).toMatchObject({ accepted: 2, rejected: 0 });
    expect(nadImport).toMatchObject({ accepted: 2, rejected: 0 });
    expect(crosswalkImport).toMatchObject({ accepted: 2, rejected: 0 });

    const validation = await executeCommand("standards.catalog.validate", {
      standards_catalog: standardsImport.records,
      nad_anchor: nadImport.records,
      crosswalk_matches: crosswalkImport.records
    });

    expect(validation).toMatchObject({ ok: true });

    const factsExport = await executeCommand("standards.export.facts", {
      subjects: ["Science", "English Language Arts", "Mathematics", "Social Studies"],
      review_status: "approved",
      dedupe: true,
      standards_catalog: [
        ...standardsImport.records,
        {
          standard_uid: "STD-STATE-OK-SCI-6-0001",
          framework_family: "STATE",
          framework_name: "Oklahoma Academic Standards",
          jurisdiction: "Oklahoma",
          state_code: "OK",
          subject: "Science",
          grade_band: "6",
          source_code: "OK.SCI.6.1",
          standard_text: "Analyze cell structures",
          version_label: "2026",
          status: "active",
          capture_date: "2026-09-28",
          source_type: "official_live",
          created_at: now,
          updated_at: now
        },
        {
          standard_uid: "STD-STATE-OK-ELA-6-0001",
          framework_family: "STATE",
          framework_name: "Oklahoma Academic Standards",
          jurisdiction: "Oklahoma",
          state_code: "OK",
          subject: "English Language Arts",
          grade_band: "6",
          source_code: "OK.ELA.6.1",
          standard_text: "Read and analyze literature texts",
          version_label: "2026",
          status: "active",
          capture_date: "2026-09-28",
          source_type: "official_live",
          created_at: now,
          updated_at: now
        },
        {
          standard_uid: "STD-STATE-OK-MATH-6-0001",
          framework_family: "STATE",
          framework_name: "Oklahoma Academic Standards",
          jurisdiction: "Oklahoma",
          state_code: "OK",
          subject: "Mathematics",
          grade_band: "6",
          source_code: "OK.MATH.6.1",
          standard_text: "Apply arithmetic properties to solve problems",
          version_label: "2026",
          status: "active",
          capture_date: "2026-09-28",
          source_type: "official_live",
          created_at: now,
          updated_at: now
        }
      ],
      nad_anchor: [
        ...nadImport.records,
        {
          nad_uid: "NAD-SCI-6-0001",
          nad_code: "NAD.SCI.6.1",
          nad_text: "Explain structure and function of living cells",
          subject: "Science",
          grade_band: "6",
          worldview_flag: "no",
          anchor_status: "active",
          created_at: now,
          updated_at: now
        },
        {
          nad_uid: "NAD-ELA-6-0001",
          nad_code: "NAD.ELA.6.1",
          nad_text: "Read and analyze literature texts",
          subject: "English Language Arts",
          grade_band: "6",
          worldview_flag: "no",
          anchor_status: "active",
          created_at: now,
          updated_at: now
        },
        {
          nad_uid: "NAD-MATH-6-0001",
          nad_code: "NAD.MATH.6.1",
          nad_text: "Use arithmetic properties to solve problems",
          subject: "Mathematics",
          grade_band: "6",
          worldview_flag: "no",
          anchor_status: "active",
          created_at: now,
          updated_at: now
        }
      ],
      crosswalk_matches: [
        ...crosswalkImport.records,
        {
          match_uid: "MAT-NAD-SCI-6-0001-a1",
          nad_uid: "NAD-SCI-6-0001",
          external_uid: "STD-STATE-OK-SCI-6-0001",
          match_type: "direct_source",
          confidence: "high",
          rationale: "Science direct source",
          review_status: "approved",
          source_priority_rank: 1,
          created_at: now,
          updated_at: now
        },
        {
          match_uid: "MAT-NAD-ELA-6-0001-a1",
          nad_uid: "NAD-ELA-6-0001",
          external_uid: "STD-STATE-OK-ELA-6-0001",
          match_type: "direct_source",
          confidence: "high",
          rationale: "ELA direct source",
          review_status: "approved",
          source_priority_rank: 1,
          created_at: now,
          updated_at: now
        },
        {
          match_uid: "MAT-NAD-MATH-6-0001-a1",
          nad_uid: "NAD-MATH-6-0001",
          external_uid: "STD-STATE-OK-MATH-6-0001",
          match_type: "direct_source",
          confidence: "high",
          rationale: "Math direct source",
          review_status: "approved",
          source_priority_rank: 1,
          created_at: now,
          updated_at: now
        }
      ]
    });

    expect(factsExport.qaPassed).toBe(true);
    expect(factsExport.subjectCoverage).toEqual(["English Language Arts", "Mathematics", "Science", "Social Studies"]);
    expect(factsExport.rowCount).toBeGreaterThan(0);
  });

  it("executes elective-domain expansion using the same generic subject-array export pattern", async () => {
    const now = "2026-09-28T00:00:00.000Z";
    const standardsCsv = [
      "standard_uid,framework_family,framework_name,jurisdiction,state_code,subject,grade_band,source_code,standard_text,version_label,status,capture_date,source_type,created_at,updated_at",
      "STD-STATE-OK-FA-6-0001,STATE,Oklahoma Academic Standards,Oklahoma,OK,Fine Arts,6,OK.FA.6.1,Create visual compositions,2026,active,2026-09-28,official_live," + now + "," + now,
      "STD-STATE-OK-FA-6-0002,STATE,Oklahoma Academic Standards,Oklahoma,OK,Fine Arts,6,OK.FA.6.2,Respond to works of art,2026,active,2026-09-28,official_live," + now + "," + now
    ].join("\n");

    const nadCsv = [
      "nad_uid,nad_code,nad_text,subject,grade_band,worldview_flag,anchor_status,created_at,updated_at",
      "NAD-FA-6-0001,NAD.FA.6.1,Create visual compositions,Fine Arts,6,no,active," + now + "," + now,
      "NAD-FA-6-0002,NAD.FA.6.2,Respond to works of art,Fine Arts,6,no,active," + now + "," + now
    ].join("\n");

    const crosswalkCsv = [
      "match_uid,nad_uid,external_uid,match_type,confidence,rationale,review_status,source_priority_rank,created_at,updated_at",
      "MAT-NAD-FA-6-0001-a1,NAD-FA-6-0001,STD-STATE-OK-FA-6-0001,direct_source,high,Fine arts direct source,approved,1," + now + "," + now,
      "MAT-NAD-FA-6-0002-a1,NAD-FA-6-0002,STD-STATE-OK-FA-6-0002,direct_source,high,Fine arts direct source,approved,1," + now + "," + now
    ].join("\n");

    const standardsImport = await executeCommand("standards.catalog.import", {
      table: "standards_catalog",
      format: "csv",
      mode: "validate_only",
      content: `${standardsCsv}\n`
    });

    const nadImport = await executeCommand("standards.catalog.import", {
      table: "nad_anchor",
      format: "csv",
      mode: "validate_only",
      content: `${nadCsv}\n`
    });

    const crosswalkImport = await executeCommand("standards.catalog.import", {
      table: "crosswalk_matches",
      format: "csv",
      mode: "validate_only",
      content: `${crosswalkCsv}\n`
    });

    expect(standardsImport).toMatchObject({ accepted: 2, rejected: 0 });
    expect(nadImport).toMatchObject({ accepted: 2, rejected: 0 });
    expect(crosswalkImport).toMatchObject({ accepted: 2, rejected: 0 });

    const validation = await executeCommand("standards.catalog.validate", {
      standards_catalog: standardsImport.records,
      nad_anchor: nadImport.records,
      crosswalk_matches: crosswalkImport.records
    });

    expect(validation).toMatchObject({ ok: true });

    const factsExport = await executeCommand("standards.export.facts", {
      subjects: ["Science", "English Language Arts", "Mathematics", "Social Studies", "Fine Arts"],
      review_status: "approved",
      dedupe: true,
      standards_catalog: [
        ...standardsImport.records,
        {
          standard_uid: "STD-STATE-OK-SCI-6-0001",
          framework_family: "STATE",
          framework_name: "Oklahoma Academic Standards",
          jurisdiction: "Oklahoma",
          state_code: "OK",
          subject: "Science",
          grade_band: "6",
          source_code: "OK.SCI.6.1",
          standard_text: "Analyze cell structures",
          version_label: "2026",
          status: "active",
          capture_date: "2026-09-28",
          source_type: "official_live",
          created_at: now,
          updated_at: now
        },
        {
          standard_uid: "STD-STATE-OK-ELA-6-0001",
          framework_family: "STATE",
          framework_name: "Oklahoma Academic Standards",
          jurisdiction: "Oklahoma",
          state_code: "OK",
          subject: "English Language Arts",
          grade_band: "6",
          source_code: "OK.ELA.6.1",
          standard_text: "Read and analyze literature texts",
          version_label: "2026",
          status: "active",
          capture_date: "2026-09-28",
          source_type: "official_live",
          created_at: now,
          updated_at: now
        },
        {
          standard_uid: "STD-STATE-OK-MATH-6-0001",
          framework_family: "STATE",
          framework_name: "Oklahoma Academic Standards",
          jurisdiction: "Oklahoma",
          state_code: "OK",
          subject: "Mathematics",
          grade_band: "6",
          source_code: "OK.MATH.6.1",
          standard_text: "Apply arithmetic properties to solve problems",
          version_label: "2026",
          status: "active",
          capture_date: "2026-09-28",
          source_type: "official_live",
          created_at: now,
          updated_at: now
        },
        {
          standard_uid: "STD-STATE-OK-SS-6-0001",
          framework_family: "STATE",
          framework_name: "Oklahoma Academic Standards",
          jurisdiction: "Oklahoma",
          state_code: "OK",
          subject: "Social Studies",
          grade_band: "6",
          source_code: "OK.SS.6.1",
          standard_text: "Compare historical perspectives",
          version_label: "2026",
          status: "active",
          capture_date: "2026-09-28",
          source_type: "official_live",
          created_at: now,
          updated_at: now
        }
      ],
      nad_anchor: [
        ...nadImport.records,
        {
          nad_uid: "NAD-SCI-6-0001",
          nad_code: "NAD.SCI.6.1",
          nad_text: "Explain structure and function of living cells",
          subject: "Science",
          grade_band: "6",
          worldview_flag: "no",
          anchor_status: "active",
          created_at: now,
          updated_at: now
        },
        {
          nad_uid: "NAD-ELA-6-0001",
          nad_code: "NAD.ELA.6.1",
          nad_text: "Read and analyze literature texts",
          subject: "English Language Arts",
          grade_band: "6",
          worldview_flag: "no",
          anchor_status: "active",
          created_at: now,
          updated_at: now
        },
        {
          nad_uid: "NAD-MATH-6-0001",
          nad_code: "NAD.MATH.6.1",
          nad_text: "Use arithmetic properties to solve problems",
          subject: "Mathematics",
          grade_band: "6",
          worldview_flag: "no",
          anchor_status: "active",
          created_at: now,
          updated_at: now
        },
        {
          nad_uid: "NAD-SS-6-0001",
          nad_code: "NAD.SS.6.1",
          nad_text: "Compare historical perspectives",
          subject: "Social Studies",
          grade_band: "6",
          worldview_flag: "no",
          anchor_status: "active",
          created_at: now,
          updated_at: now
        }
      ],
      crosswalk_matches: [
        ...crosswalkImport.records,
        {
          match_uid: "MAT-NAD-SCI-6-0001-a1",
          nad_uid: "NAD-SCI-6-0001",
          external_uid: "STD-STATE-OK-SCI-6-0001",
          match_type: "direct_source",
          confidence: "high",
          rationale: "Science direct source",
          review_status: "approved",
          source_priority_rank: 1,
          created_at: now,
          updated_at: now
        },
        {
          match_uid: "MAT-NAD-ELA-6-0001-a1",
          nad_uid: "NAD-ELA-6-0001",
          external_uid: "STD-STATE-OK-ELA-6-0001",
          match_type: "direct_source",
          confidence: "high",
          rationale: "ELA direct source",
          review_status: "approved",
          source_priority_rank: 1,
          created_at: now,
          updated_at: now
        },
        {
          match_uid: "MAT-NAD-MATH-6-0001-a1",
          nad_uid: "NAD-MATH-6-0001",
          external_uid: "STD-STATE-OK-MATH-6-0001",
          match_type: "direct_source",
          confidence: "high",
          rationale: "Math direct source",
          review_status: "approved",
          source_priority_rank: 1,
          created_at: now,
          updated_at: now
        },
        {
          match_uid: "MAT-NAD-SS-6-0001-a1",
          nad_uid: "NAD-SS-6-0001",
          external_uid: "STD-STATE-OK-SS-6-0001",
          match_type: "direct_source",
          confidence: "high",
          rationale: "Social studies direct source",
          review_status: "approved",
          source_priority_rank: 1,
          created_at: now,
          updated_at: now
        }
      ]
    });

    expect(factsExport.qaPassed).toBe(true);
    expect(factsExport.subjectCoverage).toEqual(["English Language Arts", "Fine Arts", "Mathematics", "Science", "Social Studies"]);
    expect(factsExport.rowCount).toBeGreaterThan(0);
  });

  it("executes the broader all-subject bundle export without subject-specific code paths", async () => {
    const now = "2026-09-28T00:00:00.000Z";
    const subjects = ["Science", "English Language Arts", "Mathematics", "Social Studies", "Fine Arts"];

    const standardsCsv = [
      "standard_uid,framework_family,framework_name,jurisdiction,state_code,subject,grade_band,source_code,standard_text,version_label,status,capture_date,source_type,created_at,updated_at",
      "STD-STATE-OK-SCI-6-0001,STATE,Oklahoma Academic Standards,Oklahoma,OK,Science,6,OK.SCI.6.1,Analyze cell structures,2026,active,2026-09-28,official_live," + now + "," + now,
      "STD-STATE-OK-ELA-6-0001,STATE,Oklahoma Academic Standards,Oklahoma,OK,English Language Arts,6,OK.ELA.6.1,Read and analyze literature texts,2026,active,2026-09-28,official_live," + now + "," + now,
      "STD-STATE-OK-MATH-6-0001,STATE,Oklahoma Academic Standards,Oklahoma,OK,Mathematics,6,OK.MATH.6.1,Apply arithmetic properties to solve problems,2026,active,2026-09-28,official_live," + now + "," + now,
      "STD-STATE-OK-SS-6-0001,STATE,Oklahoma Academic Standards,Oklahoma,OK,Social Studies,6,OK.SS.6.1,Compare historical perspectives,2026,active,2026-09-28,official_live," + now + "," + now,
      "STD-STATE-OK-FA-6-0001,STATE,Oklahoma Academic Standards,Oklahoma,OK,Fine Arts,6,OK.FA.6.1,Create visual compositions,2026,active,2026-09-28,official_live," + now + "," + now
    ].join("\n");

    const nadCsv = [
      "nad_uid,nad_code,nad_text,subject,grade_band,worldview_flag,anchor_status,created_at,updated_at",
      "NAD-SCI-6-0001,NAD.SCI.6.1,Explain structure and function of living cells,Science,6,no,active," + now + "," + now,
      "NAD-ELA-6-0001,NAD.ELA.6.1,Read and analyze literature texts,English Language Arts,6,no,active," + now + "," + now,
      "NAD-MATH-6-0001,NAD.MATH.6.1,Use arithmetic properties to solve problems,Mathematics,6,no,active," + now + "," + now,
      "NAD-SS-6-0001,NAD.SS.6.1,Compare historical perspectives,Social Studies,6,no,active," + now + "," + now,
      "NAD-FA-6-0001,NAD.FA.6.1,Create visual compositions,Fine Arts,6,no,active," + now + "," + now
    ].join("\n");

    const crosswalkCsv = [
      "match_uid,nad_uid,external_uid,match_type,confidence,rationale,review_status,source_priority_rank,created_at,updated_at",
      "MAT-NAD-SCI-6-0001-a1,NAD-SCI-6-0001,STD-STATE-OK-SCI-6-0001,direct_source,high,Science direct source,approved,1," + now + "," + now,
      "MAT-NAD-ELA-6-0001-a1,NAD-ELA-6-0001,STD-STATE-OK-ELA-6-0001,direct_source,high,ELA direct source,approved,1," + now + "," + now,
      "MAT-NAD-MATH-6-0001-a1,NAD-MATH-6-0001,STD-STATE-OK-MATH-6-0001,direct_source,high,Math direct source,approved,1," + now + "," + now,
      "MAT-NAD-SS-6-0001-a1,NAD-SS-6-0001,STD-STATE-OK-SS-6-0001,direct_source,high,Social studies direct source,approved,1," + now + "," + now,
      "MAT-NAD-FA-6-0001-a1,NAD-FA-6-0001,STD-STATE-OK-FA-6-0001,direct_source,high,Fine arts direct source,approved,1," + now + "," + now
    ].join("\n");

    const standardsImport = await executeCommand("standards.catalog.import", {
      table: "standards_catalog",
      format: "csv",
      mode: "validate_only",
      content: `${standardsCsv}\n`
    });

    const nadImport = await executeCommand("standards.catalog.import", {
      table: "nad_anchor",
      format: "csv",
      mode: "validate_only",
      content: `${nadCsv}\n`
    });

    const crosswalkImport = await executeCommand("standards.catalog.import", {
      table: "crosswalk_matches",
      format: "csv",
      mode: "validate_only",
      content: `${crosswalkCsv}\n`
    });

    const validation = await executeCommand("standards.catalog.validate", {
      standards_catalog: standardsImport.records,
      nad_anchor: nadImport.records,
      crosswalk_matches: crosswalkImport.records
    });

    expect(standardsImport).toMatchObject({ accepted: 5, rejected: 0 });
    expect(nadImport).toMatchObject({ accepted: 5, rejected: 0 });
    expect(crosswalkImport).toMatchObject({ accepted: 5, rejected: 0 });
    expect(validation).toMatchObject({ ok: true });

    const factsExport = await executeCommand("standards.export.facts", {
      subjects,
      review_status: "approved",
      dedupe: true,
      standards_catalog: standardsImport.records,
      nad_anchor: nadImport.records,
      crosswalk_matches: crosswalkImport.records
    });

    expect(factsExport.qaPassed).toBe(true);
    expect(factsExport.subjectCoverage).toEqual(["English Language Arts", "Fine Arts", "Mathematics", "Science", "Social Studies"]);
    expect(factsExport.rowCount).toBe(5);
  });
});
