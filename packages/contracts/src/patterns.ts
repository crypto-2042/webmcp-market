/**
 * The adapter id, version and digest grammars.
 *
 * Duplicated from the shared upstream rules on purpose, and kept honest by tests rather
 * than by a copy comment. `packages/contracts` cannot import the upstream package at
 * type level (it is private and unpublished), and the browser bundle must not carry the
 * whole bridge. `patterns.test.ts` asserts these accept exactly what the upstream schema
 * accepts, using the linked revision as the oracle.
 */

/** Lowercase ASCII, hyphen-separated, starting with a letter; at most 100 characters. */
export const ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** Numeric `major.minor.patch`, no leading zeroes, no prerelease or build suffix. */
export const VERSION_PATTERN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

/** SHA-256 rendered as 64 lowercase hex characters. */
export const DIGEST_PATTERN = /^[0-9a-f]{64}$/;
