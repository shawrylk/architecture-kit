---
name: grilling-requirements
description: "Use when the user gives a short or loose feature or change request, before you plan, write a brief, open an issue, or edit code. Finds what the request does not say, asks the owner sharp questions with a recommended answer, names the established design pattern that fits, and writes one requirement record that the plan or brief starts from. A trivial change skips it with one sentence."
---

# Grill the requirement, then name the pattern

A loose request hides rules. An agent that guesses them builds more or less than the owner meant.
Do the two steps below before any plan, brief, issue body, or code. The result is one requirement record.

## Step 0: size the request

Skip the grill, and say why in one sentence, when one of these is true:

- The change is a typo, a rename, a copy edit, or a one-line fix with one clear result.
- The request already has acceptance lines that a test can prove.
- A requirement record or an approved plan already covers the request.
- The owner says "skip grill". Quote the words in the plan or brief.

All other requests are non-trivial. Never skip because the request looks clear to you.

## Step 1: grill

1. **Search first.** Read the issue tracker, the decision records, the docs, and the code for each rule the request touches.
   Quote each rule that a record already fixes, with its source. Never ask the owner a question that a record answers.
2. **List the unknowns.** Use the question checklist in `reference.md`. Keep an unknown only when its answer changes the design, the data, or a test.
3. **Ask the owner.** Ask at most four questions in one message, most important first. Give each question this shape:
   the question, two to four options, `Recommended:` one option, and `Reason:` one sentence. The owner can answer "yes" or pick an option.
4. **Repeat** with the next most important unknowns. Stop when the remaining unknowns do not change the design.
5. **"Decide yourself."** Decide each open item. Record each one as an assumption with its reason. Tell the owner that each assumption can be overturned.
6. **No owner in the run.** Write the record with `Status: waiting-for-owner`, list the questions with the recommended answers, and stop. Write no code.

## Step 2: name the pattern

1. Open the pattern catalog in `reference.md`. Select each pattern that fits the clarified requirement.
2. Use only a documented, widely used pattern. Never invent a pattern name. If no pattern fits, write "no named pattern" and the reason.
3. For each selected pattern, state: why it fits here, the trade-offs, the failure it prevents, and the well-known alternative with the case where that alternative is better.
4. **Map it onto this codebase.** Search for the module or shared part that already implements the pattern. Name it with `file:line`. Reuse it. Add a new part only when the search finds no match, and say what you searched.
5. **Check that the practice is current.** If you are not sure that a practice is current for a library or a platform, read its current documentation before you recommend it. Name the page you read.

## Step 3: write the requirement record

Copy `record-template.md`. Save it as `docs/requirements/<issue>-<topic>.md`, or where the repository keeps such records.
Keep it to one page. Mark each decision with its source: `owner`, `record` with a link or `file:line`, or `assumption` with the reason.
Each acceptance line names one behavior that one test can prove. Show the record to the owner and set `Status: agreed` after the owner accepts it.

## Hand over

The plan, the brief, or the issue starts from the record. Name the record path in it.
Copy the decisions into `## Product decisions` and the acceptance lines into the test steps.
Out-of-scope items stay out. A new request during the build gets its own grill or a skip sentence.
