import type {
  FineSkillDoctorIssue,
  FineSkillDoctorIssueKind,
  FineSkillTarget,
} from "@t3tools/contracts";
import { msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";

const BROKEN_SYMLINK_TARGET_PATTERN = /pointing to (.+)\.$/;
const SHADOWED_SOURCE_PATTERN = / via ([^;]+);/;

export function formatDoctorIssueKind(
  kind: FineSkillDoctorIssueKind,
  resolve: MessageResolver,
): string {
  switch (kind) {
    case "broken-symlink":
      return resolve(msg("Broken symlink"));
    case "duplicate-copy":
      return resolve(msg("Duplicate copy"));
    case "copy-drift":
      return resolve(msg("Drifted copy"));
    case "malformed-skill":
      return resolve(msg("Invalid SKILL.md"));
    case "shadowed-duplicate":
      return resolve(msg("Shadowed duplicate"));
  }
}

export function formatDoctorIssueMessage(
  issue: FineSkillDoctorIssue,
  targets: ReadonlyArray<FineSkillTarget>,
  resolve: MessageResolver,
): string {
  const targetLabel =
    (issue.targetId ? targets.find((t) => t.id === issue.targetId)?.label : null) ??
    issue.targetId ??
    resolve(msg("Target tool"));

  switch (issue.kind) {
    case "broken-symlink": {
      const linkTarget = BROKEN_SYMLINK_TARGET_PATTERN.exec(issue.message)?.[1];
      if (linkTarget && linkTarget !== "unknown target") {
        return resolve(
          msg`${{ target: targetLabel }} contains a broken symlink pointing to ${{ linkTarget }}.`,
        );
      }
      return resolve(msg`${{ target: targetLabel }} contains a broken symlink.`);
    }
    case "duplicate-copy":
      return resolve(
        msg`${{ target: targetLabel }} holds a duplicated directory copy of '${{ slug: issue.slug }}' instead of a symlink.`,
      );
    case "copy-drift":
      return resolve(
        msg`${{ target: targetLabel }} has a local copy of '${{ slug: issue.slug }}' that drifted from the central store.`,
      );
    case "shadowed-duplicate": {
      const source = SHADOWED_SOURCE_PATTERN.exec(issue.message)?.[1];
      if (source) {
        return resolve(
          msg`${{ target: targetLabel }} already sees '${{ slug: issue.slug }}' via ${{ source }}; having a separate link in ${{ target: targetLabel }} may cause duplicate entries.`,
        );
      }
      return resolve(
        msg`${{ target: targetLabel }} already sees '${{ slug: issue.slug }}' via a compatible root; having a separate link may cause duplicate entries.`,
      );
    }
    case "malformed-skill":
      switch (issue.message) {
        case "Missing SKILL.md file.":
          return resolve(msg("Missing SKILL.md file."));
        case "Unable to read SKILL.md.":
          return resolve(msg("Unable to read SKILL.md."));
        case "Missing YAML frontmatter block (--- ... ---).":
          return resolve(msg("Missing YAML frontmatter block (--- ... ---)."));
        case "Malformed YAML frontmatter.":
          return resolve(msg("Malformed YAML frontmatter."));
        case "YAML frontmatter must be a mapping object.":
          return resolve(msg("YAML frontmatter must be a mapping object."));
        case "Frontmatter is missing required 'name' field.":
          return resolve(msg("Frontmatter is missing required 'name' field."));
        case "Invalid SKILL.md frontmatter.":
          return resolve(msg("Invalid SKILL.md frontmatter."));
        default:
          return issue.message;
      }
  }
}
