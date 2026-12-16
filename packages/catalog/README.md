# Catalog schemas

[@webmcp-market/catalog](src/index.ts) exports the schemas for catalog records, site configuration and the public search index. Build scripts and browser code share the same environment-independent implementation.

The [pinned AgentTabset contract](../contracts/agent-tabset.lock.json) supplies the adapter manifest and bundle schemas. Maintainers manage the allowed tag vocabulary in [config/tags.json](../../config/tags.json). See the [submission guide](../../docs/adapter-authoring.md) for record layout and validation.
