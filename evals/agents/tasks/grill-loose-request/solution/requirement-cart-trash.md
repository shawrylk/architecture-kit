# Requirement record: cart trash

Request: "Add a trash for the cart, so a shopper can get a removed book back."
Issue: none
Status: waiting-for-owner

## Problem

A shopper removes a book from the cart by mistake. The cart keeps no trace of the line, so the shopper must find the book again.

## Decisions

| # | Decision | Source |
|---|---|---|
| 1 | Money stays in integer cents. | record: `README.md`, "Money is held in integer cents." |
| 2 | A cart function returns a new cart and leaves the old one unchanged. | record: `src/cart.ts`, `addItem` |
| 3 | The trash belongs to one cart. | assumption: the cart has no shopper identity. The owner can overturn it. |

## Out of scope

- A trash that outlives the cart.
- A trash for a discount code.
- A change to the HTTP API before the owner answers question 3.

## States

| State | Enters when | Leaves to | What the user sees |
|---|---|---|---|
| In cart | `addItem` or restore | In trash | the line in the cart |
| In trash | the shopper removes the line | In cart, Gone | the line in the trash list |
| Gone | the trash limit drops the line, or the shopper empties the trash | none | no line |

## Pattern

| Pattern | Why it fits here | Trade-off | Failure it prevents | Rejected alternative, and when it is better | Existing part to reuse |
|---|---|---|---|---|---|
| Soft delete with a trash and a restore window | A shopper removes a line by mistake and wants it back | The cart holds more data, and each total must ignore the trash | Loss of a line from one wrong click | Hard delete with a confirm step. Better when a removed line has no value to the shopper. | none found. Searched `src/` for "trash", "removed", and "restore". |

## Acceptance

- [ ] Given a cart with one line, when the shopper removes the line, then the trash holds that line with its quantity.
- [ ] Given a line in the trash, when the shopper restores it, then the cart holds the line and the trash does not.
- [ ] Given a line in the trash, when the cart computes the subtotal, then the subtotal excludes that line.
- [ ] Given a sku that is not in the trash, when the shopper restores it, then the call throws an error.

## Open questions

1. How many lines does the trash keep? Options: the last 10, all lines, the last one only. Recommended: the last 10. Reason: a limit keeps the cart small and covers a mistake.
2. What does restore do when the cart already holds the same sku? Options: add the quantities, replace the quantity, refuse. Recommended: add the quantities. Reason: `addItem` already merges a line this way.
3. Does the HTTP API expose the trash now? Options: yes, no. Recommended: no. Reason: the cart module can ship and be tested first.
4. Does a restored line take the current price or the price at removal? Options: current price, old price. Recommended: current price. Reason: the cart reads each price from the catalog at the time of the total.
