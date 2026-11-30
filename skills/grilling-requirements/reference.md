# Reference for the requirement grill

Load this file in step 1 for the question checklist and in step 2 for the pattern catalog.

## Question checklist

Go down the list. Drop a question when a record answers it or when its answer does not change the design.
Ask the questions that stay in this order.

| Area | Find out |
|---|---|
| User and goal | Who uses this. What they try to finish. What they do today instead. |
| Done for the owner | What the owner looks at to say "done". A screen, a number, or a report. |
| Scope edges | What is out. Which nearby things stay the same. Which platforms, roles, and data sets count. |
| States and transitions | Each state of the thing and each event that moves it. Include empty, loading, error, partial failure, concurrent edit, undo, and offline when the product works offline. |
| Data rules | Who owns each record. The tenant boundary. What delete means, what restore brings back, and how long history stays. What happens to linked records. |
| Limits | Sizes, counts, time limits, and what the user sees at each limit. |
| Permissions | Which role can see, create, change, delete, and restore. What a user without the role sees. |
| Fixed behavior | What a reference product, an earlier decision, an issue, or a document already fixes. Quote it. Do not ask about it. |
| Migration | What happens to data that exists now. Whether old clients or old links must still work. |
| Acceptance | Lines that a test can prove. One behavior per line. Include one failure path and one boundary. |

### Shape of one question

```text
Q1. How long does a deleted drawing stay in the trash?
    a) 30 days, then a job removes it  b) until the user empties the trash  c) no trash, delete at once
    Recommended: a
    Reason: a fixed window limits storage and matches the retention rule in docs/decisions.md.
```

## Pattern catalog

Each row is a documented, widely used pattern. Select by the "Use when" column. Read "Do not use when" before you recommend one.
The catalog is a start. A documented pattern outside it is allowed when you name its source.

### Data and deletion

| Pattern | Use when | Do not use when | Failure it prevents | Alternative, and when it is better |
|---|---|---|---|---|
| Soft delete with a trash and a restore window | A user can delete by mistake and the record has value | Law or policy needs real erasure, or each query would need a filter that is easy to forget | Permanent loss from one wrong click | Hard delete with a confirm step. Better for cheap data or data that must be erased. |
| Append-only audit log | You must show who changed what and when | No one reads the history and the volume is high | A dispute with no evidence. A silent edit of history. | Row version columns. Better when you need only the last editor. |
| Optimistic concurrency with a version column | Two users can edit one record | Edits never overlap, or a merge by field is needed | A lost update, where the last save wins without a warning | Pessimistic lock. Better for long edits where a conflict costs much work. |
| Expand and contract migration | A schema change must ship with no downtime and old code still runs | The table is small and a short stop is accepted | A deploy that breaks the running version | One-step migration. Better for a new table or a tool with one user. |
| Tenant predicate on each query | One database serves more than one tenant | Each tenant has its own database | A read or a write across tenants | Row-level security in the database. Better when many code paths query the same tables. |

### Writes and reliability

| Pattern | Use when | Do not use when | Failure it prevents | Alternative, and when it is better |
|---|---|---|---|---|
| Idempotency key | A client or a job can retry a write | The write is idempotent by nature, such as a set to a fixed value | A double charge or a duplicate record after a retry | Natural unique key with an upsert. Better when the data has one. |
| Transactional outbox | A database write must cause an event or a call to another system | The event can be lost, or both writes share one transaction | A saved record with a lost event, or an event for a rolled-back record | Change data capture. Better when the platform already reads the database log. |
| Saga with compensating actions | One business action writes to several services or stores | All the writes fit in one database transaction | A half-finished action with no way back | One local transaction. Better each time it is possible. |
| Retry with exponential backoff and jitter | A call to another system fails for a short time | The call is not idempotent and has no idempotency key | A retry storm that keeps the other system down | Circuit breaker. Better when the failure lasts and a fast failure helps the user. Use both for a critical call. |
| Queue with a background job | Work takes longer than a request can wait | The user needs the result in the same response | A request timeout and a blocked user | Synchronous call with a progress state. Better for work of a few seconds. |

### State and behavior

| Pattern | Use when | Do not use when | Failure it prevents | Alternative, and when it is better |
|---|---|---|---|---|
| Finite state machine | A status has rules about which change is allowed | The value is a free label with no rules | An illegal transition, such as approve after reject | Boolean flags. Better for one independent yes or no. |
| Feature flag | A change must ship dark, or roll out to some users first | The change is small and safe to ship to all users | A release that cannot be turned off without a deploy | Release branch. Better when the change cannot run beside the old code. |
| Strangler fig | You replace a large old part while it stays in use | The part is small enough to rewrite in one change | A long rewrite that never ships | Full rewrite. Better for a small part with good tests. |
| Role-based access control, checked at each data access | Roles decide what a user can do | Access depends on attributes of the record and the user | A user who reaches data by a changed id | Attribute-based access control. Better when the rules use owner, region, or time. |

### Reads and lists

| Pattern | Use when | Do not use when | Failure it prevents | Alternative, and when it is better |
|---|---|---|---|---|
| Cursor pagination | The list is long or changes while the user reads it | The user must jump to page N of a small, static list | Skipped or repeated rows, and slow deep pages | Offset pagination. Better for a small, static list with page numbers. |
| Cache-aside with explicit invalidation | A read is slow and the data changes less than it is read | A stale value causes harm, or the read is already fast | Slow pages and load on the database | Read replica. Better when the data must be fresh and queries vary. |
| CQRS read model | Reads need a shape or a scale that the write model cannot give | One model serves both reads and writes well | Slow, complex queries on a model built for writes | Database view or an index. Better when one database can serve the query. |

### User interface

| Pattern | Use when | Do not use when | Failure it prevents | Alternative, and when it is better |
|---|---|---|---|---|
| Optimistic update with rollback | The action almost always succeeds and the user needs a fast response | A failure is costly or hard to undo, such as a payment | A slow interface on each click | Pending state that waits for the server. Better when the result is not sure. |
| Pending state with a disabled control | An action takes more than a moment | The action is instant | A double submit and a user who does not know if it worked | Optimistic update. Better for a fast, safe action. |
| Debounce | Input fires many events and only the last one matters, such as search text | Each event matters, such as a button click | A request for each key press and results out of order | Throttle. Better when the user needs regular updates during the input. |
| Undo after the action | The action is common and a confirm dialog would slow the user | The action cannot be reversed | A user trained to click "confirm" without reading | Confirm dialog. Better for a rare action that cannot be reversed. |
| Empty, loading, and error states | A screen shows data that comes from a request | The data is static | A blank screen that looks broken | No alternative. Each data screen needs the three states. |

## Sources for the catalog

Read the source before you rely on a detail that the table does not give.

- Fowler, "Patterns of Enterprise Application Architecture": optimistic and pessimistic offline lock.
- Fowler, martinfowler.com: strangler fig application, feature toggles, CQRS, parallel change (expand and contract).
- Richardson, microservices.io: saga, transactional outbox.
- Nygard, "Release It!": circuit breaker, timeouts.
- NIST role-based access control model. OWASP guidance on broken access control.
- The current documentation of the library or the platform, for each practice that depends on one.
