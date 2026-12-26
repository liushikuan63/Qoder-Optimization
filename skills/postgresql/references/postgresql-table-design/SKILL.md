---
name: postgresql-table-design
description: Design a PostgreSQL-specific schema. Covers best-practices, data types, indexing, constraints, performance patterns, and advanced features
---

# PostgreSQL Table Design

## Core Rules

- Define a **PRIMARY KEY** for reference tables (users, orders, etc.). Not always needed for time-series/event/log data. When used, prefer `BIGINT GENERATED ALWAYS AS IDENTITY`; use `UUID` only when global uniqueness/opacity is needed.
- **Normalize first (to 3NF)** to eliminate data redundancy and update anomalies; denormalize **only** for measured, high-ROI reads where join performance is proven problematic. Premature denormalization creates maintenance burden.
- Add **NOT NULL** everywhere it’s semantically required; use **DEFAULT**s for common values.
- Create **indexes for access paths you actually query**: PK/unique (auto), **FK columns (manual!)**, frequent filters/sorts, and join keys.
- Prefer **TIMESTAMPTZ** for event time; **NUMERIC** for money; **TEXT** for strings; **BIGINT** for integer values, **DOUBLE PRECISION** for floats (or `NUMERIC` for exact decimal arithmetic).

## PostgreSQL “Gotchas”

- **Identifiers**: unquoted → lowercased. Avoid quoted/mixed-case names. Convention: use `snake_case` for table/column names.
- **Unique + NULLs**: PostgreSQL allows multiple NULLs by default. In PG15+, `UNIQUE NULLS NOT DISTINCT (tenant_id, code)` treats NULLs as equal when checking the whole key.
- **FK indexes**: PostgreSQL **does not** auto-index FK columns. Add them.
- **Precision**: `NUMERIC(p,s)` rounds to the requested scale, then checks for overflow. For example, inserting 999 into `NUMERIC(2,0)` fails.
- **Sequences/identity have gaps** (normal; don't "fix"). Rollbacks, crashes, and concurrent transactions create gaps in ID sequences (1, 2, 5, 6...). This is expected behavior—don't try to make IDs consecutive.
- **Heap storage**: `CLUSTER` performs a one-time reordering. Use `ORDER BY` when results need a stable order.
- **MVCC**: updates/deletes leave dead tuples; vacuum handles them—design to avoid hot wide-row churn.

## Data Types

See the [data type catalog](../table-design-details.md#data-type-catalog) for identity generation, TOAST storage, collations, arrays, ranges, full-text search, JSONB, and other specialized types.

### Do not use the following data types
- DO NOT use `timestamp` (without time zone); DO use `timestamptz` instead.
- DO NOT use `char(n)` or `varchar(n)`; DO use `text` instead.
- DO NOT use `money` type; DO use `numeric` instead.
- DO NOT use `timetz` type; DO use `timestamptz` instead.
- DO NOT use `timestamptz(0)` or any other precision specification; DO use `timestamptz` instead
- DO NOT use `serial` type; DO use `generated always as identity` instead.


## Table Types

Choose [regular, temporary, or unlogged tables](../table-design-details.md#table-types) according to lifetime and crash recovery needs.

## Row-Level Security

See [row-level security](../table-design-details.md#row-level-security) for role and application identity policies. Test access with the application role.

## Constraints

- **PK**: implicit UNIQUE + NOT NULL; creates a B-tree index.
- **FK**: specify `ON DELETE/UPDATE` action (`CASCADE`, `RESTRICT`, `SET NULL`, `SET DEFAULT`). Add explicit index on referencing column—speeds up joins and prevents locking issues on parent deletes/updates. Use `DEFERRABLE INITIALLY DEFERRED` for circular FK dependencies checked at transaction end.
- **UNIQUE**: creates a B-tree index; allows multiple NULLs unless `NULLS NOT DISTINCT` (PG15+). Standard behavior: `(1, NULL)` and `(1, NULL)` are allowed. With `NULLS NOT DISTINCT`: only one `(1, NULL)` allowed. Prefer `NULLS NOT DISTINCT` unless you specifically need duplicate NULLs.
- **CHECK**: row-local constraints; NULL values pass the check (three-valued logic). Example: `CHECK (price > 0)` allows NULL prices. Combine with `NOT NULL` to enforce: `price NUMERIC NOT NULL CHECK (price > 0)`.
- **EXCLUDE**: prevents overlapping values using operators. `EXCLUDE USING gist (room_id WITH =, booking_period WITH &&)` prevents double-booking rooms. Requires appropriate index type (often GiST).

## Indexing

- **B-tree**: default for equality/range queries (`=`, `<`, `>`, `BETWEEN`, `ORDER BY`)
- **Composite**: place leading equality keys before range keys for common B-tree queries. Check the actual plan for other predicates.
- **Covering**: `CREATE INDEX ON tbl (id) INCLUDE (name, email)` permits index-only plans. Visibility checks can still require heap access.
- **Partial and expression indexes**: see [predicate and expression matching](../table-design-details.md#constraint-and-index-notes).
- **GIN**: JSONB containment/existence, arrays (`@>`, `?`), full-text search (`@@`)
- **GiST**: ranges, geometry, exclusion constraints
- **BRIN**: very large, naturally ordered data (time-series)—minimal storage overhead. Effective when row order on disk correlates with indexed column (insertion order or after `CLUSTER`).

## Partitioning

Prefer declarative partitions or a hypertable when the workload benefits. Use [partitioning details](../table-design-details.md#partitioning-details) to choose a key, assess pruning, and check uniqueness and foreign-key support.

## Special Considerations

### Update-Heavy Tables

See [HOT updates, fillfactor and vacuum tuning](../table-design-details.md#update-heavy-tables).

### Insert-Heavy Workloads

See [bulk ingestion and indexing](../table-design-details.md#insert-heavy-workloads).

### Upsert-Friendly Design

See [conflict targets and updates](../table-design-details.md#upsert-friendly-design).

### Safe Schema Evolution

See [lock-aware changes and index creation](../table-design-details.md#safe-schema-evolution).

## Generated Columns

Compare [stored and virtual generated columns](../table-design-details.md#generated-columns).

## Extensions

Check [extension availability and use cases](../table-design-details.md#extensions).

## JSONB Guidance

Choose [GIN operator classes and extracted fields](../table-design-details.md#jsonb-guidance) according to query operators.

## Examples

### Users

[Identity and case-insensitive email uniqueness](../table-design-details.md#users)

### Orders

[Foreign keys, amount checks, and indexes](../table-design-details.md#orders)

### JSONB

[Profiles with a generated field and a GIN index](../table-design-details.md#jsonb)
