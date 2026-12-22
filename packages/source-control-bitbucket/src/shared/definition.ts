import {
  makeProviderSettingsSchema,
  SettingsSecretValue,
  SourceControlProviderKind,
  TrimmedString,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  buildCommitUrl,
  changeRequestUrlBelow,
  defineSourceControl,
  isChangeRequestInProjectRepository,
  isChangeRequestOnProjectHost,
  parseChangeRequestPath,
  parseCommitPath,
  repositoryUrlFromPagePath,
  projectChangeRequestHost,
  remoteWebOrigin,
  type ParsedChangeRequestUrl,
} from "@t3tools/source-control-core/shared/definition";
import { canonicalRepositoryPath } from "@t3tools/shared/git";
import { parseUrl } from "@t3tools/shared/url";
import { icon } from "./icon.ts";

const safeShellArgument = /^[A-Za-z0-9._/@+=,-]+$/;
const repositoryName = /^[A-Za-z0-9._~-]+\/[A-Za-z0-9._-]+$/;

const CHANGE_REQUEST_PATH = /^\/([^/]+\/[^/]+)\/pull-requests\/(\d+)(?:\/|$)/u;
const DC_PROJECT_CHANGE_REQUEST_PATH =
  /^\/projects\/([^/]+)\/repos\/([^/]+)\/pull-requests\/(\d+)(?:\/|$)/u;
const DC_USER_CHANGE_REQUEST_PATH =
  /^\/users\/([^/]+)\/repos\/([^/]+)\/pull-requests\/(\d+)(?:\/|$)/u;
const COMMIT_PATH = /^\/([^/]+\/[^/]+)\/(?:commits|pull-requests\/\d+\/commits)\/([0-9a-f]+)\/?$/iu;
const DC_PROJECT_COMMIT_PATH =
  /^\/projects\/([^/]+)\/repos\/([^/]+)\/(?:commits|pull-requests\/\d+\/commits)\/([0-9a-f]+)\/?$/iu;
const DC_USER_COMMIT_PATH =
  /^\/users\/([^/]+)\/repos\/([^/]+)\/(?:commits|pull-requests\/\d+\/commits)\/([0-9a-f]+)\/?$/iu;
const REPOSITORY_PAGE_PATH = /^\/([^/]+\/[^/]+)\/(?:src|pull-requests|commits)\/[^/]/u;
const DC_REPOSITORY_PAGE_PATH = /^\/(?:projects|users)\/([^/]+)\/repos\/([^/]+)(?:\/|$)/u;
const DC_SCM_REMOTE_PATH = /^\/scm\/([^/]+\/[^/]+?)(?:\.git)?\/?$/iu;
const DC_SSH_PORT_KEY = /^([^/]+):7999\/([^/]+\/[^/]+)$/u;
const DC_SCM_KEY = /^([^/]+)\/scm\/([^/]+\/[^/]+)$/iu;

const KIND = SourceControlProviderKind.make("bitbucket");

// Bitbucket Cloud clones over SSH from these hosts but names every repository on `bitbucket.org`.
const CLOUD_SSH_HOST_KEY = /^(?:alt)?ssh\.bitbucket\.org\/([^/]+\/[^/]+)$/u;

function canonicalRepositoryKey(key: string): string | null {
  const cloudRepository = CLOUD_SSH_HOST_KEY.exec(key)?.[1];
  if (cloudRepository !== undefined) return `bitbucket.org/${cloudRepository}`;
  const dcSshMatch = DC_SSH_PORT_KEY.exec(key);
  if (dcSshMatch?.[1] && dcSshMatch[2]) {
    return `${dcSshMatch[1].toLowerCase()}/${dcSshMatch[2]}`;
  }
  const dcScmMatch = DC_SCM_KEY.exec(key);
  if (dcScmMatch?.[1] && dcScmMatch[2]) {
    return `${dcScmMatch[1].toLowerCase()}/${dcScmMatch[2]}`;
  }
  return null;
}

function repositoryKeyFromRemote(key: string): string | null {
  return canonicalRepositoryKey(key)?.replace(/\.git$/u, "") ?? null;
}

// Saved identities reach the predicates as written, so a key from before this mapping still matches.
function withCanonicalKey<Identity extends { readonly canonicalKey: string }>(
  identity: Identity,
): Identity {
  const canonicalKey = canonicalRepositoryKey(identity.canonicalKey);
  return canonicalKey === null ? identity : { ...identity, canonicalKey };
}

function isBitbucketCloudHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "bitbucket.org" || host.endsWith(".bitbucket.org");
}

function isBitbucketHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return isBitbucketCloudHost(host) || host.split(".").includes("bitbucket");
}

function parseDataCenterChangeRequestUrl(url: URL): ParsedChangeRequestUrl | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const projectMatch = DC_PROJECT_CHANGE_REQUEST_PATH.exec(url.pathname);
  if (projectMatch?.[1] && projectMatch[2] && projectMatch[3]) {
    const number = Number(projectMatch[3]);
    if (!Number.isSafeInteger(number) || number <= 0) return null;
    const projectKey = projectMatch[1];
    const repoSlug = projectMatch[2];
    return {
      host: url.hostname.toLowerCase(),
      repository: canonicalRepositoryPath(`${projectKey}/${repoSlug}`),
      number,
      repositoryUrl: `${url.origin}/projects/${projectKey}/repos/${repoSlug}`,
    };
  }
  const userMatch = DC_USER_CHANGE_REQUEST_PATH.exec(url.pathname);
  if (userMatch?.[1] && userMatch[2] && userMatch[3]) {
    const number = Number(userMatch[3]);
    if (!Number.isSafeInteger(number) || number <= 0) return null;
    const userSlug = userMatch[1];
    const repoSlug = userMatch[2];
    return {
      host: url.hostname.toLowerCase(),
      repository: canonicalRepositoryPath(`~${userSlug}/${repoSlug}`),
      number,
      repositoryUrl: `${url.origin}/users/${userSlug}/repos/${repoSlug}`,
    };
  }
  return null;
}

function parseDataCenterCommitUrl(url: URL) {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const projectMatch = DC_PROJECT_COMMIT_PATH.exec(url.pathname);
  if (projectMatch?.[1] && projectMatch[2] && projectMatch[3]) {
    return parseCommitPath(
      new URL(`/${projectMatch[1]}/${projectMatch[2]}/commits/${projectMatch[3]}`, url.origin),
      COMMIT_PATH,
    );
  }
  const userMatch = DC_USER_COMMIT_PATH.exec(url.pathname);
  if (userMatch?.[1] && userMatch[2] && userMatch[3]) {
    return parseCommitPath(
      new URL(`/~${userMatch[1]}/${userMatch[2]}/commits/${userMatch[3]}`, url.origin),
      COMMIT_PATH,
    );
  }
  return null;
}

function isBitbucketDataCenterRemote(remoteUrl: string): boolean {
  const trimmed = remoteUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "ssh:" && parsed.port === "7999") {
      return /^\/[^/]+\/[^/]+/u.test(parsed.pathname);
    }
    if (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      DC_SCM_REMOTE_PATH.test(parsed.pathname)
    ) {
      return true;
    }
  } catch {
    // SCP-style remote URLs do not parse with `new URL`.
  }
  return false;
}

function dataCenterRepositoryUrl(origin: string, repository: string): string {
  const [owner, repo] = repository.split("/");
  if (!owner || !repo) return `${origin}/${repository}`;
  if (owner.startsWith("~")) {
    return `${origin}/users/${owner.slice(1)}/repos/${repo}`;
  }
  return `${origin}/projects/${owner.toUpperCase()}/repos/${repo}`;
}

const apiTokenScopes = [
  "read:user:bitbucket",
  "read:workspace:bitbucket",
  "read:repository:bitbucket",
  "write:repository:bitbucket",
  "admin:repository:bitbucket",
  "read:pullrequest:bitbucket",
  "write:pullrequest:bitbucket",
  "read:pipeline:bitbucket",
  "write:pipeline:bitbucket",
];

const apiTokenCreationUrl = `https://id.atlassian.com/manage-profile/security/api-tokens?${new URLSearchParams(
  {
    autofillToken: "",
    appId: "bitbucket",
    selectedScopes: JSON.stringify(apiTokenScopes),
    expiryDays: "30",
  },
)}`;

const text = (annotations: Schema.Annotations.Key<string>) =>
  TrimmedString.pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
    Schema.annotateKey(annotations),
  );

const secret = (annotations: Schema.Annotations.Key<SettingsSecretValue>) =>
  SettingsSecretValue.pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
    Schema.annotateKey({
      ...annotations,
      providerSettingsForm: { ...annotations.providerSettingsForm, control: "password" },
    }),
  );

export const settings = makeProviderSettingsSchema(
  {
    serverUrl: text({
      title: "Data Center server URL",
      description:
        "Optional self-hosted Bitbucket Data Center base URL (for example https://git.example.com). Leave empty for Bitbucket Cloud.",
      providerSettingsForm: { placeholder: "https://git.example.com" },
    }),
    accessToken: secret({
      title: "Access token",
      description:
        "Personal / HTTP access token. Used as a Bearer token on Bitbucket Cloud or Bitbucket Data Center.",
    }),
    username: text({
      title: "Data Center username",
      description:
        "Optional username for Bitbucket Data Center Basic authentication (paired with API token).",
      providerSettingsForm: { placeholder: "alice" },
    }),
    email: text({
      title: "Atlassian account email",
      description: "With an API token instead of an access token on Bitbucket Cloud.",
      providerSettingsForm: { placeholder: "you@example.com" },
    }),
    apiToken: secret({
      title: "API token",
      description: "Reaches every repository your Atlassian account can.",
      providerSettingsForm: {
        descriptionLink: { label: "Create an API token", href: apiTokenCreationUrl },
      },
    }),
    cookie: secret({
      title: "Session cookie",
      description:
        "Optional Cookie header for SSO-gated Bitbucket Data Center instances when HTTP access tokens are unavailable.",
    }),
  },
  { order: ["serverUrl", "accessToken", "username", "email", "apiToken", "cookie"] },
);
export type BitbucketSettings = typeof settings.Type;

export const definition = defineSourceControl({
  kind: KIND,
  label: "Bitbucket",
  pickerLabel: "Bitbucket",
  icon,
  changeRequest: {
    shortLabel: "PR",
    shortLabelWithArticle: "a PR",
    singular: "pull request",
    plural: "pull requests",
  },
  repositoryPathHint: "workspace/repository",
  publicHost: "bitbucket.org",
  publishDescription: "bitbucket.org",
  publishHost: () => "bitbucket.org",
  // The signed-in account does not identify a workspace.
  newRepositoryOwner: () => null,
  defaultCloneTransport: "ssh",
  changeRequestUrl: ({ host, repository, number, remoteUrl, webUrl }) => {
    if (webUrl) return changeRequestUrlBelow(webUrl, `pull-requests/${number}`);
    if (isBitbucketCloudHost(host)) {
      return `https://${host}/${repository}/pull-requests/${number}`;
    }
    if (isBitbucketHost(host) && !remoteUrl?.includes("/scm/") && !remoteUrl?.includes(":7999/")) {
      return `https://${host}/${repository}/pull-requests/${number}`;
    }
    const origin = remoteWebOrigin(host, remoteUrl);
    return `${dataCenterRepositoryUrl(origin, repository)}/pull-requests/${number}`;
  },
  parseChangeRequestUrl: (url) =>
    parseDataCenterChangeRequestUrl(url) ??
    (isBitbucketHost(url.hostname) ? parseChangeRequestPath(url, CHANGE_REQUEST_PATH) : null),
  commitUrl: (input) => buildCommitUrl(input, "commits"),
  parseCommitUrl: (url) =>
    parseDataCenterCommitUrl(url) ??
    (isBitbucketHost(url.hostname) ? parseCommitPath(url, COMMIT_PATH) : null),
  repositoryUrlFromPage: (url) => {
    if (DC_REPOSITORY_PAGE_PATH.test(url.pathname)) {
      const match = DC_REPOSITORY_PAGE_PATH.exec(url.pathname);
      if (match?.[1] && match[2]) {
        const prefix = url.pathname.startsWith("/users/") ? "users" : "projects";
        return `${url.origin}/${prefix}/${match[1]}/repos/${match[2]}`;
      }
    }
    return isBitbucketHost(url.hostname)
      ? repositoryUrlFromPagePath(url, REPOSITORY_PAGE_PATH)
      : null;
  },
  changeRequestUrlFromReferenceAutolink: () => null,
  // No endpoint reopens a declined pull request, and nothing documented moves one in or out of
  // draft, so neither is offered rather than failing when pressed.
  changeRequestActions: new Set(["merge", "close"] as const),
  // Bitbucket has no checkout CLI.
  checkoutCommand: ({ number, headBranch, headRepositoryNameWithOwner }) =>
    headRepositoryNameWithOwner &&
    repositoryName.test(headRepositoryNameWithOwner) &&
    safeShellArgument.test(headBranch)
      ? `git clone --single-branch --branch ${headBranch} https://bitbucket.org/${headRepositoryNameWithOwner}.git t3code-pr-${number}`
      : null,
  authorProfileUrl: () => null,
  reviewSummaryRequired: () => false,
  checkoutCommandArgument: () => null,
  isChangeRequestReference: (reference) => {
    const url = parseUrl(reference);
    if (url === null) return false;
    return (
      parseDataCenterChangeRequestUrl(url) !== null ||
      (isBitbucketHost(url.hostname) && parseChangeRequestPath(url, CHANGE_REQUEST_PATH) !== null)
    );
  },
  checkoutChangeRequestHost: () => null,
  // Cloud also clones from `ssh.bitbucket.org` and `altssh.bitbucket.org`.
  recognizeRemote: ({ remoteUrl, hostname }) =>
    isBitbucketCloudHost(hostname)
      ? { kind: KIND, name: "Bitbucket", baseUrl: "https://bitbucket.org" }
      : hostname.split(".").includes("bitbucket") || isBitbucketDataCenterRemote(remoteUrl)
        ? {
            kind: KIND,
            name: "Bitbucket Self-Hosted",
            baseUrl: /^https?:/iu.test(remoteUrl)
              ? new URL(remoteUrl).origin
              : `https://${hostname}`,
          }
        : null,
  repositoryKeyFromRemote,
  canonicalRepositoryKey,
  isChangeRequestInRepository: (saved, link) => {
    const identity = withCanonicalKey(saved);
    return isChangeRequestInProjectRepository(
      projectChangeRequestHost(identity, KIND),
      identity,
      link,
    );
  },
  canReadChangeRequestOnHost: (saved, link) => {
    const identity = withCanonicalKey(saved);
    return isChangeRequestOnProjectHost(projectChangeRequestHost(identity, KIND), identity, link);
  },
  settings,
});
