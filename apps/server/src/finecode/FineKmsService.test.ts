import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import {
  buildConfluenceDiffUrl,
  createFineKmsClient,
  type FineKmsClient,
  isScanDueAtMillis,
  isValidScanTime,
  normalizeKmsBaseUrl,
  parseLocalDateBounds,
} from "./FineKmsClient.ts";
import { FineKmsService, makeFineKmsService } from "./FineKmsService.ts";

function makeMemorySecretStore() {
  const store = new Map<string, Uint8Array>();
  return {
    store,
    layer: Layer.succeed(
      ServerSecretStore.ServerSecretStore,
      ServerSecretStore.ServerSecretStore.of({
        get: (name) => Effect.succeed(Option.fromUndefinedOr(store.get(name))),
        set: (name, value) =>
          Effect.sync(() => {
            store.set(name, value);
          }),
        create: (name, value) =>
          Effect.sync(() => {
            if (store.has(name)) return false;
            store.set(name, value);
            return true;
          }),
        getOrCreateRandom: (name, bytes) =>
          Effect.sync(() => {
            const existing = store.get(name);
            if (existing) return existing;
            const created = new Uint8Array(bytes).fill(7);
            store.set(name, created);
            return created;
          }),
        remove: (name) =>
          Effect.sync(() => {
            store.delete(name);
          }),
      }),
    ),
  };
}

function makeServiceLayer(client: FineKmsClient, baseDir: string) {
  const secrets = makeMemorySecretStore();
  const configLayer = ServerConfig.ServerConfig.layerTest(baseDir, baseDir);
  const serviceLayer = Layer.effect(FineKmsService, makeFineKmsService(client)).pipe(
    Layer.provide(
      Layer.mergeAll(configLayer, secrets.layer).pipe(Layer.provideMerge(NodeServices.layer)),
    ),
  );
  return { layer: serviceLayer, secrets };
}

describe("FineKmsClient helpers", () => {
  it("normalizes Confluence URLs and builds native diff URLs", () => {
    expect(normalizeKmsBaseUrl("kms.company.com/confluence/")).toBe(
      "https://kms.company.com/confluence",
    );
    expect(buildConfluenceDiffUrl("https://kms.company.com/wiki/", "12345", 4, 7)).toBe(
      "https://kms.company.com/wiki/pages/diffpagesbyversion.action?pageId=12345&selectedPageVersions=4&selectedPageVersions=7",
    );
  });

  it("validates scan times and local date bounds accurately", () => {
    expect(isValidScanTime("09:30")).toBe(true);
    expect(isValidScanTime("23:59")).toBe(true);
    expect(isValidScanTime("24:00")).toBe(false);
    expect(isValidScanTime("9:30")).toBe(false);

    const bounds = parseLocalDateBounds("2026-12-07");
    expect(bounds).not.toBeNull();
    expect(bounds!.cqlSinceDateKey).toBe("2026-12-06");
    expect(bounds!.endMs - bounds!.startMs).toBe(24 * 60 * 60 * 1000);

    const localZone = DateTime.zoneMakeLocal();
    const morningBefore = DateTime.toEpochMillis(
      DateTime.makeZonedUnsafe(
        { year: 2026, month: 12, day: 8, hour: 9, minute: 15 },
        { timeZone: localZone, adjustForTimeZone: true },
      ),
    );
    const morningAfter = DateTime.toEpochMillis(
      DateTime.makeZonedUnsafe(
        { year: 2026, month: 12, day: 8, hour: 9, minute: 30 },
        { timeZone: localZone, adjustForTimeZone: true },
      ),
    );
    expect(isScanDueAtMillis(morningBefore, "09:30")).toBe(false);
    expect(isScanDueAtMillis(morningAfter, "09:30")).toBe(true);
  });
});

describe("FineKmsClient Confluence 7.19 REST integration", () => {
  it.effect(
    "filters versions strictly by watched user and target local date, merging multi-edits and ignoring other editors",
    () =>
      Effect.gen(function* () {
        const targetDate = "2026-12-07";
        const bounds = parseLocalDateBounds(targetDate)!;
        const t1 = DateTime.formatIso(DateTime.makeUnsafe(bounds.startMs + 2 * 3600_000));
        const t2 = DateTime.formatIso(DateTime.makeUnsafe(bounds.startMs + 5 * 3600_000));
        const tOtherDay = DateTime.formatIso(DateTime.makeUnsafe(bounds.startMs - 3600_000));

        const fakeFetch: typeof fetch = async (input) => {
          const url = String(input);
          const jsonResponse = (body: unknown) =>
            new Response(JSON.stringify(body), {
              status: 200,
              headers: { "content-type": "application/json" },
            });

          if (url.includes("/rest/api/content/search") && url.includes("type%20in%20(page")) {
            return jsonResponse({
              size: 3,
              results: [
                {
                  id: "100",
                  title: "Architecture RFC",
                  space: { key: "ENG", name: "Engineering" },
                  _links: { webui: "/display/ENG/Architecture+RFC" },
                },
                {
                  id: "200",
                  title: "Historical Page Edited By Bob",
                  space: { key: "ENG", name: "Engineering" },
                  _links: { webui: "/display/ENG/Historical" },
                },
                {
                  id: "300",
                  title: "New Onboarding Guide",
                  space: { key: "TEAM", name: "Team" },
                  _links: { webui: "/pages/viewpage.action?pageId=300" },
                },
              ],
            });
          }

          if (url.includes("/rest/experimental/content/100/version")) {
            return jsonResponse({
              results: [
                {
                  number: 6,
                  when: t2,
                  message: "Add rollout checklist",
                  by: { username: "alice", userKey: "key-alice", displayName: "Alice" },
                },
                {
                  number: 5,
                  when: t1,
                  message: "Update metrics table",
                  by: { username: "alice", userKey: "key-alice", displayName: "Alice" },
                },
                {
                  number: 4,
                  when: tOtherDay,
                  message: "Older edit",
                  by: { username: "alice", userKey: "key-alice", displayName: "Alice" },
                },
              ],
            });
          }

          if (url.includes("/rest/experimental/content/200/version")) {
            return jsonResponse({
              results: [
                // Edited on target date by Bob (NOT watched) — Alice only edited earlier.
                {
                  number: 9,
                  when: t2,
                  message: "Bob tweak",
                  by: { username: "bob", userKey: "key-bob", displayName: "Bob" },
                },
                {
                  number: 8,
                  when: tOtherDay,
                  message: "Alice older edit",
                  by: { username: "alice", userKey: "key-alice", displayName: "Alice" },
                },
              ],
            });
          }

          if (url.includes("/rest/experimental/content/300/version")) {
            return jsonResponse({
              results: [
                {
                  number: 1,
                  when: t1,
                  message: "",
                  by: { username: "alice", userKey: "key-alice", displayName: "Alice" },
                },
              ],
            });
          }

          if (url.includes("/rest/api/content/search") && url.includes("type%20%3D%20comment")) {
            return jsonResponse({
              size: 1,
              results: [
                {
                  id: "901",
                  title: "Re: Architecture RFC",
                  container: {
                    id: "100",
                    title: "Architecture RFC",
                    _links: { webui: "/display/ENG/Architecture+RFC" },
                  },
                  space: { key: "ENG", name: "Engineering" },
                  history: {
                    createdDate: t2,
                    createdBy: { username: "alice", userKey: "key-alice", displayName: "Alice" },
                  },
                  body: { view: { value: "<p>Looks <b>great</b>, let's ship it!</p>" } },
                  _links: { webui: "/display/ENG/Architecture+RFC?focusedCommentId=901" },
                },
              ],
            });
          }

          return new Response("Not found", { status: 404 });
        };

        const client = createFineKmsClient(fakeFetch);
        const scan = yield* client.scanChangesForDate({
          auth: { baseUrl: "https://kms.company.com", token: "secret-pat" },
          watchedUsers: [
            { username: "alice", userKey: "key-alice", displayName: "Alice" },
            { username: "charlie", userKey: "key-charlie", displayName: "Charlie" },
          ],
          dateKey: targetDate,
          includeComments: true,
        });

        expect(scan.totalChanges).toBe(3);
        expect(scan.pageCreatedCount).toBe(1);
        expect(scan.pageUpdatedCount).toBe(1);
        expect(scan.commentCount).toBe(1);
        expect(scan.users).toHaveLength(2);

        const alice = scan.users[0]!;
        expect(alice.username).toBe("alice");
        expect(alice.changes).toHaveLength(3);

        const updatedPage = alice.changes.find((c) => c.kind === "updated")!;
        expect(updatedPage.title).toBe("Architecture RFC");
        expect(updatedPage.fromVersion).toBe(4);
        expect(updatedPage.toVersion).toBe(6);
        expect(updatedPage.editCount).toBe(2);
        expect(updatedPage.versionMessages).toEqual([
          "Update metrics table",
          "Add rollout checklist",
        ]);
        expect(updatedPage.diffUrl).toBe(
          "https://kms.company.com/pages/diffpagesbyversion.action?pageId=100&selectedPageVersions=4&selectedPageVersions=6",
        );

        const createdPage = alice.changes.find((c) => c.kind === "created")!;
        expect(createdPage.title).toBe("New Onboarding Guide");
        expect(createdPage.fromVersion).toBeNull();
        expect(createdPage.diffUrl).toBeNull();

        const comment = alice.changes.find((c) => c.kind === "commented")!;
        expect(comment.commentExcerpt).toBe("Looks great , let's ship it!");

        // Bob's edit on page 200 must NOT appear under Alice
        expect(alice.changes.some((c) => c.title.includes("Historical"))).toBe(false);

        // Charlie has 0 changes but is still preserved in the digest
        const charlie = scan.users[1]!;
        expect(charlie.username).toBe("charlie");
        expect(charlie.changes).toHaveLength(0);
      }),
  );

  it.effect("scans multi-day ranges from startDate through endDate/now", () =>
    Effect.gen(function* () {
      const startBounds = parseLocalDateBounds("2026-12-01")!;
      const endBounds = parseLocalDateBounds("2026-12-08")!;
      const day1 = DateTime.formatIso(DateTime.makeUnsafe(startBounds.startMs + 10 * 3600_000));
      const day8 = DateTime.formatIso(DateTime.makeUnsafe(endBounds.startMs + 9 * 3600_000));
      const beforeRange = DateTime.formatIso(DateTime.makeUnsafe(startBounds.startMs - 3600_000));

      const fakeFetch: typeof fetch = async (input) => {
        const url = String(input);
        const jsonResponse = (body: unknown) =>
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        if (url.includes("/rest/api/content/search") && url.includes("type%20in%20(page")) {
          return jsonResponse({
            size: 1,
            results: [
              {
                id: "500",
                title: "Weekly Design Doc",
                space: { key: "ENG", name: "Engineering" },
                _links: { webui: "/display/ENG/Weekly+Design+Doc" },
              },
            ],
          });
        }
        if (url.includes("/rest/experimental/content/500/version")) {
          return jsonResponse({
            results: [
              {
                number: 5,
                when: day8,
                message: "Day 8 polish",
                by: { username: "alice", userKey: "k1", displayName: "Alice" },
              },
              {
                number: 4,
                when: day1,
                message: "Day 1 draft",
                by: { username: "alice", userKey: "k1", displayName: "Alice" },
              },
              {
                number: 3,
                when: beforeRange,
                message: "Older",
                by: { username: "alice", userKey: "k1", displayName: "Alice" },
              },
            ],
          });
        }
        return jsonResponse({ size: 0, results: [] });
      };

      const client = createFineKmsClient(fakeFetch);
      const scan = yield* client.scanChangesForDate({
        auth: { baseUrl: "https://kms.company.com", token: "pat" },
        watchedUsers: [{ username: "alice", userKey: "k1", displayName: "Alice" }],
        dateKey: "2026-12-01",
        endDateKey: "2026-12-08",
        upperBoundMs: endBounds.startMs + 12 * 3600_000,
        includeComments: false,
      });

      expect(scan.endDateKey).toBe("2026-12-08");
      expect(scan.totalChanges).toBe(1);
      const item = scan.users[0]!.changes[0]!;
      expect(item.fromVersion).toBe(3);
      expect(item.toVersion).toBe(5);
      expect(item.editCount).toBe(2);
      expect(item.versionMessages).toEqual(["Day 1 draft", "Day 8 polish"]);
    }),
  );
});

describe("FineKmsService lifecycle & daily scheduler", () => {
  it.effect(
    "stores PAT securely, runs due daily scan once, tracks unread count, and marks read",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const tmpDir = yield* fs.makeTempDirectoryScoped();
        let scanCalls = 0;

        const stubClient: FineKmsClient = {
          probe: () =>
            Effect.succeed({
              username: "me",
              userKey: "key-me",
              displayName: "Me",
            }),
          searchUsers: () =>
            Effect.succeed([{ username: "alice", userKey: "key-alice", displayName: "Alice" }]),
          scanChangesForDate: ({ dateKey, endDateKey }) =>
            Effect.sync(() => {
              scanCalls += 1;
              return {
                dateKey,
                endDateKey: endDateKey ?? null,
                totalChanges: 1,
                pageCreatedCount: 0,
                pageUpdatedCount: 1,
                commentCount: 0,
                users: [
                  {
                    username: "alice",
                    displayName: "Alice",
                    changes: [
                      {
                        id: "100:updated:5",
                        kind: "updated",
                        title: "API Design",
                        spaceKey: "ENG",
                        spaceName: "Engineering",
                        fromVersion: 4,
                        toVersion: 5,
                        editCount: 1,
                        versionMessages: ["Clarify auth header"],
                        commentExcerpt: null,
                        lastEditedAt: "2026-12-07T08:00:00.000Z",
                        pageUrl: "https://kms.company.com/pages/viewpage.action?pageId=100",
                        diffUrl:
                          "https://kms.company.com/pages/diffpagesbyversion.action?pageId=100&selectedPageVersions=4&selectedPageVersions=5",
                      },
                    ],
                  },
                ],
              };
            }),
        };

        const { layer, secrets } = makeServiceLayer(stubClient, tmpDir);

        yield* Effect.gen(function* () {
          const service = yield* FineKmsService;

          // Configure with scanTime "00:00" so it is always due in tests
          const saved = yield* service.updateConfig({
            baseUrl: "https://kms.company.com",
            token: "my-secret-pat",
            enabled: true,
            scanTime: "00:00",
            includeComments: true,
            watchedUsers: [{ username: "alice", userKey: "key-alice", displayName: "Alice" }],
          });

          expect(saved.config.hasToken).toBe(true);
          expect(secrets.store.has("finecode.kms.pat")).toBe(true);
          expect(saved.unreadCount).toBe(0);

          // First poller tick runs yesterday's scan and marks unread
          yield* service.runDueScanCycle;
          expect(scanCalls).toBe(1);

          const afterAuto = yield* service.getOverview({});
          expect(afterAuto.unreadCount).toBe(1);
          expect(afterAuto.digests).toHaveLength(1);
          expect(afterAuto.digests[0]!.dateKey).toBe(afterAuto.yesterdayDateKey);
          expect(afterAuto.digests[0]!.isUnread).toBe(true);

          // Second poller tick should NOT re-scan yesterday
          yield* service.runDueScanCycle;
          expect(scanCalls).toBe(1);

          // Mark all read clears unread count
          const afterRead = yield* service.markRead({ markAll: true });
          expect(afterRead.unreadCount).toBe(0);
          expect(afterRead.digests[0]!.isUnread).toBe(false);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
