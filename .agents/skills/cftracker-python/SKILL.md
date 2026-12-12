---
name: cftracker-python
description: Write, edit, refactor, or review Python code in CFTracker, including deployment tools and tests. Require explicit type annotations and descriptive type aliases.
---

# Develop CFTracker Python

- Annotate parameters and return values for new or substantially changed functions and methods, including tests and helpers. Leave `self` and `cls` implicit.
- Annotate attributes and local variables when their types cannot be inferred clearly.
- Use descriptive type aliases when a primitive or collection type obscures what its values represent. For example, use `dict[DatabaseRowKey, EncodedRow]` for a table snapshot.
- Use named fields when readers need to distinguish the elements of a positional record, such as inserted, updated, and removed counts.
- Limit `Any` to dynamic boundaries. Use syntax supported by the project's Python version and run the project's type checker when available.
