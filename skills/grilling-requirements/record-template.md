# Requirement record: <topic>

Request: "<the owner's words, verbatim>"
Issue: #<issue>
Status: draft | waiting-for-owner | agreed

## Problem

<Who has the problem, what they try to do, and what stops them. Two or three sentences.>

## Decisions

| # | Decision | Source |
|---|---|---|
| 1 | <one rule> | owner |
| 2 | <one rule> | record: <link or file:line>, "<quote>" |
| 3 | <one rule> | assumption: <reason>. The owner can overturn it. |

## Out of scope

- <each thing a reader could expect and this change does not do>

## States

Use this table only when the thing has states. Include empty, loading, error, concurrent edit, and undo when they apply.

| State | Enters when | Leaves to | What the user sees |
|---|---|---|---|
| <state> | <event> | <next states> | <screen or message> |

## Pattern

| Pattern | Why it fits here | Trade-off | Failure it prevents | Rejected alternative, and when it is better | Existing part to reuse |
|---|---|---|---|---|---|
| <catalog name> | <reason> | <cost> | <failure> | <alternative and its case> | <file:line, or "none found" and the search> |

## Acceptance

Each line is one behavior that one test can prove.

- [ ] <Given a state, when an action, then a result that a test can read.>

## Open questions

Use this section only while `Status` is `waiting-for-owner`.

1. <question> Options: <a>, <b>. Recommended: <a>. Reason: <one sentence>.
