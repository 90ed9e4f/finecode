import { describe, expect, it } from "@effect/vitest";

import {
  decodeFineAuthJwt,
  extractCrmBiReportId,
  flattenDatasetCatalog,
  flattenReportCatalog,
  isSafeCrmBiQueryPath,
  normalizeCrmBiBaseUrl,
  parseCrmBiCredential,
  parseDashboardViewHtml,
  parseDatasetPreviewPayload,
} from "./FineCrmBiClient.ts";

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.signature`;
}

describe("FineCrmBiClient helpers", () => {
  it("normalizes CRM-BI server URLs from bare host or full dashboard links", () => {
    expect(normalizeCrmBiBaseUrl("bi.example.com")).toBe("https://bi.example.com/webroot/decision");
    expect(normalizeCrmBiBaseUrl("https://bi.example.com/webroot/decision/")).toBe(
      "https://bi.example.com/webroot/decision",
    );
    expect(
      normalizeCrmBiBaseUrl(
        "https://bi.example.com/webroot/decision/v5/design/report/4b2d0b688e5a44c7b60fecfd9bc24e0e/view",
      ),
    ).toBe("https://bi.example.com/webroot/decision");
  });

  it("parses raw JWT, prefixed token, and full SSO Cookie headers", () => {
    const jwt = makeJwt({
      sub: "Alice",
      description: "[team](Alice)",
      iat: 1_700_000_000,
      exp: 1_700_086_400,
    });
    const decoded = decodeFineAuthJwt(jwt);
    expect(decoded?.username).toBe("Alice");
    expect(decoded?.description).toBe("[team](Alice)");
    expect(decoded?.expiresAtMs).toBe(1_700_086_400_000);

    const fromRaw = parseCrmBiCredential(jwt);
    expect(fromRaw.cookieHeader).toBe(`fine_auth_token=${jwt}`);
    expect(fromRaw.fineAuthToken).toBe(jwt);
    expect(fromRaw.jwt?.username).toBe("Alice");

    const fromHeader = parseCrmBiCredential(`JSESSIONID=abc; fine_auth_token=${jwt}; lang=zh`);
    expect(fromHeader.fineAuthToken).toBe(jwt);
    expect(fromHeader.cookieHeader).toContain("JSESSIONID=abc");
    expect(fromHeader.jwt?.username).toBe("Alice");
  });

  it("extracts reportId and enforces safe relative CRM-BI query paths", () => {
    expect(
      extractCrmBiReportId(
        "https://bi.example.com/webroot/decision/v5/design/report/4b2d0b688e5a44c7b60fecfd9bc24e0e/view",
      ),
    ).toBe("4b2d0b688e5a44c7b60fecfd9bc24e0e");
    expect(extractCrmBiReportId("4b2d0b688e5a44c7b60fecfd9bc24e0e")).toBe(
      "4b2d0b688e5a44c7b60fecfd9bc24e0e",
    );

    expect(isSafeCrmBiQueryPath("/v10/entry/access/entries")).toBe(true);
    expect(isSafeCrmBiQueryPath("/v5/design/widget/data")).toBe(true);
    expect(isSafeCrmBiQueryPath("/directory?op=fs_manage")).toBe(true);
    expect(isSafeCrmBiQueryPath("https://evil.example.com/v5/foo")).toBe(false);
    expect(isSafeCrmBiQueryPath("/v5/../secret")).toBe(false);
    expect(isSafeCrmBiQueryPath("/etc/passwd")).toBe(false);
  });

  it("parses embedded BI.designConfigure from FineBI dashboard HTML", () => {
    const config = {
      reportWidgets: {
        w_date: {
          type: "2",
          title: "<p><strong>签到日期周期</strong></p>",
          widgetBean: {
            type: 48,
            dimensions: { d1: { name: "签到日期" } },
          },
        },
        w_name: {
          type: "2",
          title: "<p>姓名</p>",
          widgetBean: {
            type: 32,
            dimensions: { d2: { name: "中英文名" } },
          },
        },
        w_detail: {
          type: "1",
          title: "<p>个人签到明细</p>",
          realWidgetId: "real_detail_1",
        },
      },
    };
    const html = `
      <script>
        BI.reportName = JSON.parse('${JSON.stringify({ name: "考勤数据看板" })}');
        BI.sessionId = "sess-123";
        BI.designConfigure = JSON.parse('${JSON.stringify(config).replace(/'/g, "\\'")}');
      </script>
    `;
    const parsed = parseDashboardViewHtml(
      html,
      "https://bi.example.com/webroot/decision",
      "4b2d0b688e5a44c7b60fecfd9bc24e0e",
    );
    expect(parsed.reportName).toBe("考勤数据看板");
    expect(parsed.sessionId).toBe("sess-123");
    expect(parsed.filters).toHaveLength(2);
    expect(parsed.filters.map((f) => f.title)).toContain("签到日期周期");
    expect(parsed.widgets).toHaveLength(1);
    expect(parsed.widgets[0]?.realWidgetId).toBe("real_detail_1");
  });

  it("flattens nested report and dataset catalogs and parses dataset preview", () => {
    const reports = flattenReportCatalog(
      {
        data: [
          {
            id: "dir-hr",
            text: "人力与考勤",
            isParent: true,
            children: [
              {
                id: "entry-1",
                text: "考勤数据看板",
                path: "/webroot/decision/v5/design/report/4b2d0b688e5a44c7b60fecfd9bc24e0e/view",
              },
            ],
          },
        ],
      },
      "https://bi.example.com/webroot/decision",
    );
    expect(reports).toHaveLength(2);
    expect(reports[1]?.path).toBe("人力与考勤 / 考勤数据看板");
    expect(reports[1]?.reportId).toBe("4b2d0b688e5a44c7b60fecfd9bc24e0e");

    const datasets = flattenDatasetCatalog({
      data: [
        {
          id: "pack-1",
          name: "公共考勤数据",
          tables: [{ tableId: "tbl-1", name: "人员考勤打卡明细" }],
        },
      ],
    });
    expect(datasets).toHaveLength(2);
    expect(datasets[1]?.kind).toBe("table");
    expect(datasets[1]?.path).toBe("公共考勤数据 / 人员考勤打卡明细");

    const preview = parseDatasetPreviewPayload(
      "tbl-1",
      {
        data: {
          name: "人员考勤打卡明细",
          fields: [
            { id: "f1", name: "签到日期", type: "date" },
            { id: "f2", name: "中英文名", type: "string" },
          ],
          rows: [["2026-12-09", "Alice"]],
          total: 1,
        },
      },
      "/v5/conf/tables/tbl-1/preview",
      50,
    );
    expect(preview?.fields).toHaveLength(2);
    expect(preview?.rows[0]).toEqual(["2026-12-09", "Alice"]);
  });

  it("parses FineBI 6.x /v10/entries/all, /v5/conf/packs, and /v5/api/tables/data/page payloads", () => {
    const reports = flattenReportCatalog(
      {
        data: [
          {
            id: "decision-directory-root",
            text: "Dec-Entry_Management",
            entryType: 3,
            isParent: true,
          },
          {
            id: "folder-1",
            pId: "decision-directory-root",
            text: "考勤分析",
            entryType: 3,
            isParent: true,
            parentNames: ["职能与支撑团队"],
          },
          {
            id: "entry-201",
            pId: "folder-1",
            text: "全员考勤看板",
            entryType: 201,
            isParent: false,
            templateId: "0b42bc7beaee4632bdfc7359578d18bf",
            parentNames: ["职能与支撑团队", "考勤分析"],
          },
        ],
      },
      "https://bi.example.com/webroot/decision",
    );
    expect(reports).toHaveLength(2);
    expect(reports[0]?.kind).toBe("folder");
    expect(reports[0]?.reportId).toBeNull();
    expect(reports[1]?.kind).toBe("dashboard");
    expect(reports[1]?.reportId).toBe("0b42bc7beaee4632bdfc7359578d18bf");
    expect(reports[1]?.path).toBe("职能与支撑团队 / 考勤分析 / 全员考勤看板");

    const datasets = flattenDatasetCatalog({
      success: true,
      data: {
        id: "pack-jira",
        name: "基础数据-JIRA",
        position: "数据目录/基础数据-JIRA",
        folders: [{ id: "sub-1", name: "JIRA子包", parentId: "pack-jira" }],
        tables: {
          availableTables: [
            {
              name: "P@@@abc123",
              transferName: "客户BUG明细表",
              parentId: "pack-jira",
              position: "数据目录/基础数据-JIRA",
            },
          ],
        },
      },
    });
    expect(datasets).toHaveLength(2);
    expect(datasets[0]?.kind).toBe("package");
    expect(datasets[1]?.kind).toBe("table");
    expect(datasets[1]?.id).toBe("P@@@abc123");
    expect(datasets[1]?.name).toBe("客户BUG明细表");

    const preview = parseDatasetPreviewPayload(
      "P@@@abc123",
      {
        success: true,
        data: {
          fields: [
            { id: "f1", name: "SUMMARY", transferName: "标题", type: 16 },
            { id: "f2", name: "ID", transferName: "主键", type: 32 },
          ],
          data: [["示例标题", "1001"]],
          pageInfo: { totalRows: 5000, pageSize: 5, pageIndex: 1 },
          updateStatus: { table: { transferName: "客户BUG明细表" } },
        },
      },
      "/v5/api/tables/data/page",
      5,
    );
    expect(preview?.tableName).toBe("客户BUG明细表");
    expect(preview?.totalRows).toBe(5000);
    expect(preview?.fields[0]?.name).toBe("标题");
    expect(preview?.fields[0]?.type).toBe("text");
    expect(preview?.fields[1]?.type).toBe("number");
  });
});
