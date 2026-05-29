import { describe, expect, it } from "vitest";
import { boolValue, createPayload, cursorFromLink, labelsFromRelease, listParams, matchesFilters, nativeStatus, normalizeBaseUrl, parseReleaseId, priorityFromRelease, releaseId, statusFromRelease, subjectFromRelease, toIso, updatePayload } from "./index.js";

const config = {
  apiBaseUrl: "https://api.github.com",
  webBaseUrl: "https://github.com",
  apiVersion: "2026-03-10",
  token: "token",
  owner: "launchapp-dev",
  repo: "animus-cli",
  draft: "false",
  prerelease: "false",
  query: "animus",
};

const release = {
  id: 42,
  tag_name: "v1.2.3",
  target_commitish: "main",
  name: "Animus v1.2.3",
  body: "Release notes for Animus.",
  draft: false,
  prerelease: false,
  immutable: false,
  make_latest: "true",
  author: { login: "octocat" },
  assets: [
    { id: 1, name: "animus-cli-aarch64-apple-darwin.tar.gz", content_type: "application/gzip", state: "uploaded", size: 1234 },
  ],
  html_url: "https://github.com/launchapp-dev/animus-cli/releases/tag/v1.2.3",
  created_at: "2026-01-01T00:00:00Z",
  published_at: "2026-01-01T00:02:00Z",
  updated_at: "2026-01-01T00:03:00Z",
};

describe("GitHub release subject mapping", () => {
  it("normalizes URLs and parses ids", () => {
    expect(normalizeBaseUrl(undefined, "https://api.github.com")).toBe("https://api.github.com");
    expect(normalizeBaseUrl("https://github.example/api/v3/", "x")).toBe("https://github.example/api/v3");
    expect(releaseId(42)).toBe("github.release:42");
    expect(parseReleaseId("github.release:42")).toEqual({ kind: "id", value: "42" });
    expect(parseReleaseId("v1.2.3")).toEqual({ kind: "tag", value: "v1.2.3" });
    expect(() => parseReleaseId("")).toThrow(/expected id/);
  });

  it("maps statuses, labels, and priority", () => {
    expect(nativeStatus(release)).toBe("published");
    expect(statusFromRelease(release)).toBe("done");
    expect(statusFromRelease({ ...release, draft: true })).toBe("ready");
    expect(statusFromRelease({ ...release, prerelease: true })).toBe("in-progress");
    expect(priorityFromRelease(release)).toBe(5);
    expect(labelsFromRelease(config, release)).toEqual(["launchapp-dev", "animus-cli", "v1.2.3", "published", "main", "octocat", "true", "animus-cli-aarch64-apple-darwin.tar.gz", "application/gzip"]);
  });

  it("builds list/create/update helpers and parses cursors", () => {
    expect(boolValue("yes")).toBe(true);
    expect(boolValue("0")).toBe(false);
    expect(listParams(config, { limit: 250, cursor: "2" })).toEqual({ per_page: "100", page: "2" });
    expect(createPayload({ kind: "github.release", title: "v1.2.4", description: "notes", custom: { name: "Release", targetCommitish: "main", draft: "true" } })).toEqual({
      tag_name: "v1.2.4",
      name: "Release",
      body: "notes",
      target_commitish: "main",
      draft: true,
    });
    expect(updatePayload({ status: "in-progress", comment: "beta", custom: { make_latest: "legacy" } })).toEqual({
      body: "beta",
      draft: false,
      prerelease: true,
      make_latest: "legacy",
    });
    expect(cursorFromLink('<https://api.github.com/repos/o/r/releases?page=3>; rel="next"')).toBe("3");
  });

  it("applies filters and dates", () => {
    expect(toIso("2026-01-01T00:00:00Z")).toBe("2026-01-01T00:00:00.000Z");
    expect(matchesFilters(config, release, { labels_all: ["published"], status: ["done"], assignee: ["octocat"] })).toBe(true);
    expect(matchesFilters(config, release, { labels_all: ["draft"] })).toBe(false);
    expect(matchesFilters(config, release, { status: ["ready"] })).toBe(false);
    expect(matchesFilters(config, release, { updated_since: "2026-02-01T00:00:00.000Z" })).toBe(false);
  });

  it("emits required Animus subject fields", () => {
    expect(subjectFromRelease(config, release)).toMatchObject({
      id: "github.release:42",
      kind: "github.release",
      title: "Animus v1.2.3",
      description: "Release notes for Animus.",
      native_status: "published",
      status: "done",
      priority: 5,
      assignee: "octocat",
      labels: ["launchapp-dev", "animus-cli", "v1.2.3", "published", "main", "octocat", "true", "animus-cli-aarch64-apple-darwin.tar.gz", "application/gzip"],
      url: "https://github.com/launchapp-dev/animus-cli/releases/tag/v1.2.3",
    });
  });
});
