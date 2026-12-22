import {
  makeSourceControlDefinitionRegistry,
  recognizeRemoteWith,
} from "@t3tools/source-control-core/shared/definition";
import { describe, expect, it } from "vite-plus/test";

import { definition } from "./definition.ts";

const parse = (url: string) => definition.parseChangeRequestUrl(new URL(url));

describe("Bitbucket change request URLs", () => {
  it("reads a pull request on Bitbucket hosts", () => {
    expect(
      definition.isChangeRequestReference(
        "https://bitbucket.org/workspace/repo/pull-requests/5/diff",
      ),
    ).toBe(true);
    expect(parse("https://bitbucket.org/workspace/repo/pull-requests/5/diff")).toEqual({
      host: "bitbucket.org",
      repository: "workspace/repo",
      number: 5,
      repositoryUrl: "https://bitbucket.org/workspace/repo",
    });
    expect(parse("https://code.bitbucket.example.test/team/repo/pull-requests/6")).toMatchObject({
      host: "code.bitbucket.example.test",
      number: 6,
    });
  });

  it("reads Bitbucket Data Center pull requests on any custom hostname", () => {
    expect(
      definition.isChangeRequestReference(
        "https://git.example.com/projects/TEAM/repos/sample-plugin/pull-requests/101/overview",
      ),
    ).toBe(true);
    expect(
      parse("https://git.example.com/projects/TEAM/repos/sample-plugin/pull-requests/101/overview"),
    ).toEqual({
      host: "git.example.com",
      repository: "team/sample-plugin",
      number: 101,
      repositoryUrl: "https://git.example.com/projects/TEAM/repos/sample-plugin",
    });
    expect(
      parse("https://git.example.com/users/alice/repos/sample-plugin/pull-requests/7/diff"),
    ).toEqual({
      host: "git.example.com",
      repository: "~alice/sample-plugin",
      number: 7,
      repositoryUrl: "https://git.example.com/users/alice/repos/sample-plugin",
    });
    expect(
      definition.changeRequestUrl({
        host: "git.example.com",
        repository: "team/sample-plugin",
        number: 101,
      }),
    ).toBe("https://git.example.com/projects/TEAM/repos/sample-plugin/pull-requests/101");
  });
});

describe("Bitbucket commit URLs", () => {
  const sha = "a".repeat(40);
  const parseCommit = (url: string) => definition.parseCommitUrl(new URL(url));

  it("reads pull request commit URLs and rejects ranges or non-Bitbucket hosts", () => {
    expect(
      parseCommit(`https://bitbucket.org/Workspace/Repo/pull-requests/5/commits/${sha}`),
    ).toEqual({
      host: "bitbucket.org",
      repository: "workspace/repo",
      sha,
    });
    for (const url of [
      `https://bitbucket.org/workspace/repo/pull-requests/5/commits/${sha}..${sha}`,
      `https://bitbucket.org/workspace/repo/pull-requests/5/commits`,
      `https://example.test/workspace/repo/pull-requests/5/commits/${sha}`,
    ]) {
      expect(parseCommit(url), url).toBeNull();
    }
  });
});

describe("Bitbucket remotes", () => {
  const recognize = (url: string) => recognizeRemoteWith(definition, url);

  it("recognises bitbucket.org and hosts with a bitbucket label", () => {
    expect(recognize("git@bitbucket.org:workspace/repo.git")).toEqual({
      kind: "bitbucket",
      name: "Bitbucket",
      baseUrl: "https://bitbucket.org",
    });
    expect(recognize("https://bitbucket.example.com/workspace/repo.git")?.name).toBe(
      "Bitbucket Self-Hosted",
    );
    expect(recognize("https://notbitbucket.example.com/workspace/repo.git")).toBeNull();
  });

  it("recognises Bitbucket Data Center SSH:7999 and /scm/ HTTPS remotes", () => {
    expect(recognize("ssh://git@git.example.com:7999/team/sample-plugin.git")).toEqual({
      kind: "bitbucket",
      name: "Bitbucket Self-Hosted",
      baseUrl: "https://git.example.com",
    });
    expect(recognize("https://git.example.com/scm/team/sample-plugin.git")).toEqual({
      kind: "bitbucket",
      name: "Bitbucket Self-Hosted",
      baseUrl: "https://git.example.com",
    });
    expect(recognize("ssh://git@git.example.com:7999/~alice/sample-plugin.git")).toEqual({
      kind: "bitbucket",
      name: "Bitbucket Self-Hosted",
      baseUrl: "https://git.example.com",
    });
  });

  it.each(["git@ssh.bitbucket.org:workspace/repo.git"])(
    "recognises Bitbucket Cloud's SSH host in %s",
    (url) => {
      expect(recognize(url)).toEqual({
        kind: "bitbucket",
        name: "Bitbucket",
        baseUrl: "https://bitbucket.org",
      });
    },
  );
});

describe("Bitbucket repository keys", () => {
  const registry = makeSourceControlDefinitionRegistry([definition]);

  it.each(["git@bitbucket.org:Workspace/Repo.git", "git@ssh.bitbucket.org:Workspace/Repo.git"])(
    "names %s on bitbucket.org, where its pull requests live",
    (remoteUrl) => {
      const canonicalKey = registry.repositoryKeyFromRemote(remoteUrl);
      expect(canonicalKey).toBe("bitbucket.org/workspace/repo");
      const link = parse("https://bitbucket.org/workspace/repo/pull-requests/5")!;
      expect(
        definition.isChangeRequestInRepository(
          {
            canonicalKey,
            displayName: "workspace/repo",
            locator: { source: "git-remote", remoteName: "origin", remoteUrl },
          },
          link,
        ),
      ).toBe(true);
    },
  );
});
