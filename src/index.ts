import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectCreateRequest, type SubjectListParams, type SubjectPatch, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-github-releases";
const VERSION = "0.1.0";
const SUBJECT_KIND = "github.release";

interface Config {
  apiBaseUrl: string;
  webBaseUrl: string;
  apiVersion: string;
  token: string;
  owner: string;
  repo: string;
  draft?: string;
  prerelease?: string;
  query?: string;
}

interface GitHubUser {
  login?: string;
  html_url?: string;
}

interface GitHubReleaseAsset {
  id?: number;
  name?: string;
  label?: string | null;
  content_type?: string;
  state?: string;
  size?: number;
  download_count?: number;
  browser_download_url?: string;
  created_at?: string;
  updated_at?: string;
}

interface GitHubRelease {
  id: number;
  tag_name: string;
  target_commitish?: string;
  name?: string | null;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  immutable?: boolean;
  make_latest?: string;
  author?: GitHubUser | null;
  assets?: GitHubReleaseAsset[];
  assets_url?: string;
  html_url?: string;
  upload_url?: string;
  tarball_url?: string | null;
  zipball_url?: string | null;
  created_at?: string;
  published_at?: string | null;
  updated_at?: string;
}

interface ListResult {
  releases: GitHubRelease[];
  next_cursor: string | null;
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  return (raw ?? fallback).replace(/\/+$/, "");
}

function readConfig(): Config {
  const token = optionalEnv("GITHUB_TOKEN");
  const owner = optionalEnv("GITHUB_OWNER");
  const repo = optionalEnv("GITHUB_REPO");
  if (!token) throw new Error("GITHUB_TOKEN is required");
  if (!owner) throw new Error("GITHUB_OWNER is required");
  if (!repo) throw new Error("GITHUB_REPO is required");
  return {
    apiBaseUrl: normalizeBaseUrl(optionalEnv("GITHUB_API_URL"), "https://api.github.com"),
    webBaseUrl: normalizeBaseUrl(optionalEnv("GITHUB_WEB_URL"), "https://github.com"),
    apiVersion: optionalEnv("GITHUB_API_VERSION") ?? "2026-03-10",
    token,
    owner,
    repo,
    draft: optionalEnv("GITHUB_RELEASE_DRAFT"),
    prerelease: optionalEnv("GITHUB_RELEASE_PRERELEASE"),
    query: optionalEnv("GITHUB_RELEASE_QUERY"),
  };
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value));
}

function repoPath(config: Config): string {
  return `/repos/${encodeSegment(config.owner)}/${encodeSegment(config.repo)}`;
}

function releaseId(id: string | number): string {
  return `${SUBJECT_KIND}:${id}`;
}

function parseReleaseId(id: string): { kind: "id" | "tag"; value: string } {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  if (/^\d+$/.test(raw)) return { kind: "id", value: raw };
  if (raw.trim()) return { kind: "tag", value: raw.trim() };
  throw new Error(`expected id '${SUBJECT_KIND}:<release-id-or-tag>', got '${id}'`);
}

function toIso(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
}

function boolValue(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.toLowerCase();
    if (normalized === "true" || normalized === "1" || normalized === "yes") return true;
    if (normalized === "false" || normalized === "0" || normalized === "no") return false;
  }
  return undefined;
}

function stringValue(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function listParams(config: Config, params: SubjectListParams): Record<string, string | undefined> {
  return {
    per_page: String(Math.max(1, Math.min(params.limit ?? 100, 100))),
    page: params.cursor,
  };
}

function cursorFromLink(link: string | null): string | null {
  if (!link) return null;
  const next = link.split(",").find((part) => /rel="next"/.test(part));
  if (!next) return null;
  const url = /<([^>]+)>/.exec(next)?.[1];
  if (!url) return null;
  return new URL(url).searchParams.get("page");
}

function nativeStatus(release: GitHubRelease): string {
  if (release.immutable) return "immutable";
  if (release.draft) return "draft";
  if (release.prerelease) return "prerelease";
  return "published";
}

function statusFromRelease(release: GitHubRelease): SubjectStatus {
  if (release.draft) return "ready";
  if (release.prerelease) return "in-progress";
  if (release.immutable) return "done";
  if (release.published_at) return "done";
  return "ready";
}

function priorityFromRelease(release: GitHubRelease): number | undefined {
  if (release.draft) return 3;
  if (release.prerelease) return 2;
  if (release.published_at) return 5;
  return undefined;
}

function labelsFromRelease(config: Config, release: GitHubRelease): string[] {
  const labels = new Set<string>([config.owner, config.repo, release.tag_name, nativeStatus(release)]);
  for (const value of [
    release.target_commitish,
    release.author?.login,
    release.make_latest,
    ...(release.assets ?? []).map((asset) => asset.name),
    ...(release.assets ?? []).map((asset) => asset.content_type),
  ]) {
    if (value) labels.add(String(value));
  }
  return [...labels];
}

function subjectFromRelease(config: Config, release: GitHubRelease): Subject {
  const created = toIso(release.created_at) ?? new Date().toISOString();
  const updated = toIso(release.updated_at) ?? toIso(release.published_at) ?? created;
  return {
    id: releaseId(release.id),
    kind: SUBJECT_KIND,
    title: release.name || `GitHub release ${release.tag_name}`,
    description: release.body ?? undefined,
    status: statusFromRelease(release),
    created_at: created,
    updated_at: updated,
    labels: labelsFromRelease(config, release),
    assignee: release.author?.login,
    url: release.html_url ?? `${config.webBaseUrl}/${encodeSegment(config.owner)}/${encodeSegment(config.repo)}/releases/tag/${encodeSegment(release.tag_name)}`,
    native_status: nativeStatus(release),
    priority: priorityFromRelease(release),
    custom: {
      id: release.id,
      owner: config.owner,
      repo: config.repo,
      tag_name: release.tag_name,
      target_commitish: release.target_commitish,
      draft: release.draft,
      prerelease: release.prerelease,
      immutable: release.immutable,
      make_latest: release.make_latest,
      author: release.author,
      assets: release.assets,
      assets_url: release.assets_url,
      upload_url: release.upload_url,
      tarball_url: release.tarball_url,
      zipball_url: release.zipball_url,
      published_at: release.published_at,
    },
  };
}

function matchesFilters(config: Config, release: GitHubRelease, params: SubjectListParams): boolean {
  const subject = subjectFromRelease(config, release);
  const draft = boolValue(config.draft);
  if (draft !== undefined && Boolean(release.draft) !== draft) return false;
  const prerelease = boolValue(config.prerelease);
  if (prerelease !== undefined && Boolean(release.prerelease) !== prerelease) return false;
  if (config.query) {
    const needle = config.query.toLowerCase();
    const haystack = `${subject.title} ${subject.description ?? ""} ${(subject.labels ?? []).join(" ")}`.toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function createPayload(params: SubjectCreateRequest): Record<string, unknown> {
  const custom = params.custom ?? {};
  const tagName = stringValue(custom.tag_name) ?? stringValue(custom.tagName) ?? params.title;
  const payload: Record<string, unknown> = { tag_name: tagName };
  const name = stringValue(custom.name) ?? params.title;
  if (name) payload.name = name;
  const body = stringValue(custom.body) ?? params.description;
  if (body) payload.body = body;
  for (const [source, target] of [
    ["target_commitish", "target_commitish"],
    ["targetCommitish", "target_commitish"],
    ["make_latest", "make_latest"],
    ["discussion_category_name", "discussion_category_name"],
    ["discussionCategoryName", "discussion_category_name"],
  ] as const) {
    const value = stringValue(custom[source]);
    if (value) payload[target] = value;
  }
  const draft = boolValue(custom.draft);
  if (draft !== undefined) payload.draft = draft;
  const prerelease = boolValue(custom.prerelease);
  if (prerelease !== undefined) payload.prerelease = prerelease;
  return payload;
}

function updatePayload(patch: SubjectPatch): Record<string, unknown> {
  const custom = patch.custom ?? {};
  const payload: Record<string, unknown> = {};
  if (patch.comment) payload.body = patch.comment;
  if (patch.status === "ready") payload.draft = true;
  if (patch.status === "in-progress") {
    payload.draft = false;
    payload.prerelease = true;
  }
  if (patch.status === "done") {
    payload.draft = false;
    payload.prerelease = false;
  }
  for (const [source, target] of [
    ["tag_name", "tag_name"],
    ["tagName", "tag_name"],
    ["target_commitish", "target_commitish"],
    ["targetCommitish", "target_commitish"],
    ["name", "name"],
    ["body", "body"],
    ["make_latest", "make_latest"],
  ] as const) {
    const value = stringValue(custom[source]);
    if (value) payload[target] = value;
  }
  for (const key of ["draft", "prerelease"] as const) {
    const value = boolValue(custom[key]);
    if (value !== undefined) payload[key] = value;
  }
  return payload;
}

class GitHubReleasesClient {
  constructor(private readonly config: Config) {}

  async request<T>(path: string, init: RequestInit = {}, params: Record<string, string | undefined> = {}): Promise<{ body: T; next_cursor: string | null }> {
    const url = new URL(`${this.config.apiBaseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${this.config.token}`);
    headers.set("Accept", "application/vnd.github+json");
    headers.set("X-GitHub-Api-Version", this.config.apiVersion);
    if (init.body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const response = await fetch(url, { ...init, headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`GitHub Releases API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return {
      body: text ? JSON.parse(text) as T : undefined as T,
      next_cursor: cursorFromLink(response.headers.get("link")),
    };
  }

  async list(params: SubjectListParams): Promise<ListResult> {
    const result = await this.request<GitHubRelease[]>(`${repoPath(this.config)}/releases`, {}, listParams(this.config, params));
    return { releases: result.body, next_cursor: result.next_cursor };
  }

  async get(id: string): Promise<GitHubRelease> {
    const parsed = parseReleaseId(id);
    const suffix = parsed.kind === "id" ? `/releases/${encodeSegment(parsed.value)}` : `/releases/tags/${encodeSegment(parsed.value)}`;
    return (await this.request<GitHubRelease>(`${repoPath(this.config)}${suffix}`)).body;
  }

  async create(params: SubjectCreateRequest): Promise<GitHubRelease> {
    return (await this.request<GitHubRelease>(`${repoPath(this.config)}/releases`, {
      method: "POST",
      body: JSON.stringify(createPayload(params)),
    })).body;
  }

  async update(id: string, patch: SubjectPatch): Promise<GitHubRelease> {
    const release = await this.get(id);
    return (await this.request<GitHubRelease>(`${repoPath(this.config)}/releases/${encodeSegment(release.id)}`, {
      method: "PATCH",
      body: JSON.stringify(updatePayload(patch)),
    })).body;
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: GitHubReleasesClient; config: Config } | null = null;
  const runtime = (): { client: GitHubReleasesClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new GitHubReleasesClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const result = await client.list(params);
      return {
        subjects: result.releases.filter((release) => matchesFilters(config, release, params)).map((release) => subjectFromRelease(config, release)),
        next_cursor: result.next_cursor,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      return subjectFromRelease(config, await client.get(params.id));
    },
    async create(params) {
      const { client, config } = runtime();
      return subjectFromRelease(config, await client.create(params));
    },
    async update(params) {
      const { client, config } = runtime();
      return subjectFromRelease(config, await client.update(params.id, params.patch));
    },
    async status(params) {
      const { client, config } = runtime();
      return subjectFromRelease(config, await client.update(params.id, { status: params.status }));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: true,
        supports_pagination: true,
        native_status_values: ["draft", "prerelease", "published", "immutable"],
        status_dispatch_hints: [
          { native_status: "draft", status: "ready" },
          { native_status: "prerelease", status: "in-progress" },
          { native_status: "published", status: "done" },
          { native_status: "immutable", status: "done" },
        ],
        custom_fields: ["id", "owner", "repo", "tag_name", "target_commitish", "draft", "prerelease", "immutable", "make_latest", "author", "assets", "assets_url", "upload_url", "tarball_url", "zipball_url", "published_at"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list({ limit: 1 });
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { GitHubReleasesClient, boolValue, createPayload, cursorFromLink, labelsFromRelease, listParams, matchesFilters, nativeStatus, normalizeBaseUrl, parseReleaseId, priorityFromRelease, releaseId, statusFromRelease, subjectFromRelease, toIso, updatePayload };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "GitHub releases subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "GITHUB_TOKEN", description: "GitHub token with Releases read/write permissions.", required: true, sensitive: true },
    { name: "GITHUB_OWNER", description: "GitHub repository owner.", required: true },
    { name: "GITHUB_REPO", description: "GitHub repository name.", required: true },
    { name: "GITHUB_API_URL", description: "Optional GitHub REST API base URL. Defaults to https://api.github.com.", required: false },
    { name: "GITHUB_WEB_URL", description: "Optional GitHub web base URL. Defaults to https://github.com.", required: false },
    { name: "GITHUB_API_VERSION", description: "Optional GitHub REST API version. Defaults to 2026-03-10.", required: false },
    { name: "GITHUB_RELEASE_DRAFT", description: "Optional local draft filter, true or false.", required: false },
    { name: "GITHUB_RELEASE_PRERELEASE", description: "Optional local prerelease filter, true or false.", required: false },
    { name: "GITHUB_RELEASE_QUERY", description: "Optional local text query applied to list calls.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
