# ADR-082: Validate release versions before publishing

- Status: Proposed
- Date: 2026-12-31
- Deciders: Dan

## Context

Release tags need stricter validation than GitHub Actions tag globs provide,
and Docker image tags cannot contain SemVer's `+` metadata separator.

## Options considered

- Depend on a version parsing package and maintain a new dependency.
- Reuse Node.js and validate the SemVer grammar locally before publication.

## Decision

Use Node.js, already required by the repository, to validate semantic versions
and map `+` to `_` in the Docker tag. Reject versions that exceed Docker's
image tag length limit. A human decision on the image itself remains open.

## Consequences

The validator has no new dependency and requires focused tests. The release
workflow must use its result before any publishing or release creation.
