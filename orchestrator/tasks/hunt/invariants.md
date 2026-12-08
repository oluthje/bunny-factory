# Invariants

The invariant list: the written definition of "the numbers add up". Each invariant is a relationship between numbers that must hold across surfaces. A `hunt` takes one, named by the `**Invariant:** <id>` line of its ticket, and tries to break it. The `factory-qa-risk` skill calls this file "the invariant list" and ranks it third among the sources a defect's Expected may cite.

Seeded by a read-only pass over the api code, starting from what `Jobs::Documents::CheckMathJob` asserts. It grows by hand: a hunt turns up a new relationship, or Oscar answers an open question.

**Format.** The orchestrator parses this file, so keep to it:

- Every invariant is a level-2 heading, `## <id>`, between this heading and `# Open questions`. The id is kebab-case (`[a-z0-9]+(-[a-z0-9]+)*`), unique, and never renamed once a hunt has used it.
- Under the heading come four required fields, each on one line, in this order:
  - `**Relationship:**` the relationship, in one sentence.
  - `**Surfaces:**` the surfaces it compares, separated by `; `.
  - `**Classes:**` the classes from step 3 of the `factory-qa-risk` skill that apply, separated by `, `, each one of `time`, `arithmetic`, `repetition`, `partial-failure`, `state-order`, `boundaries-of-access`.
  - `**Source:**` where the expectation comes from, separated by `; `. `api:` is a path in the api repo, `docs:` a path in the public docs repo, `schema:` a type or field in `api/schema.graphql`; `arithmetic` and `consistency` need no authority.
- Any other line under an invariant is prose for the run, which the parser ignores.
- Nothing above the first invariant uses a level-2 heading.
- `# Open questions` ends the list. What follows it is not parsed: relationships the pass couldn't source, for Oscar to answer. An answer becomes an invariant above, or a line in one.

## document-lines-sum-to-subtotal

**Relationship:** On every layout of an invoice, credit note or quote that prints every line amount, the printed line amounts add up to the printed subtotal.
**Surfaces:** formattedInvoice html (mobile and desktop layouts); formattedCreditNote html; formattedQuote html (pricing table); portal invoice page; portal quote page; invoice PDF; credit note PDF; quote PDF
**Classes:** arithmetic, time, state-order
**Source:** api:components/application/operations/documents/validate_math.rb (rule `lines_add_up_to_subtotal`); api:components/application/lib/jobs/documents/check_math_job.rb; arithmetic

A layout tagged `data-math-skip="lines"` doesn't print every line, so the product skips it; the PDF and the portal page still print every line and are checked.

## document-subtotal-plus-tax-is-total

**Relationship:** On every layout of an invoice, credit note or quote, the printed subtotal plus the printed tax equals the printed total.
**Surfaces:** formattedInvoice html; formattedCreditNote html; formattedQuote html; portal invoice page; portal quote page; invoice PDF; credit note PDF; quote PDF
**Classes:** arithmetic
**Source:** api:components/application/operations/documents/validate_math.rb (rule `subtotal_plus_tax_is_total`); arithmetic

## document-group-lines-sum-to-group-total

**Relationship:** On a document that groups lines under "Sold to" (a reseller's end customers, a subsidiary invoiced to its parent), each group's line amounts add up to that group's printed total.
**Surfaces:** formattedInvoice html; formattedQuote html; portal invoice page; portal quote page; invoice PDF; quote PDF
**Classes:** arithmetic, boundaries-of-access
**Source:** api:components/application/operations/documents/validate_math.rb (rule `group_lines_add_up_to_group_total`); api:components/billing/operations/invoices/fetch_formatted_invoice.rb (`sold_to`, `end_customer_sort_key`); arithmetic

Boundaries of access applies because a group names another account: an end customer's lines must never appear on an invoice for an account that isn't their reseller or parent.

## document-page-matches-record

**Relationship:** The subtotal, tax and total printed on an invoice, credit note or quote equal the document's saved subtotal, tax amount and amount, rounded to the currency's decimals.
**Surfaces:** invoice API (`subtotal`, `taxAmount`, `amount`); creditNote API; quote API; formattedInvoice; formattedCreditNote; formattedQuote; portal invoice page; portal quote page; invoices table; invoice PDF; credit note PDF; quote PDF
**Classes:** arithmetic, time, state-order, repetition
**Source:** api:components/application/operations/documents/validate_math.rb (rule `page_matches_record`); api:components/billing/operations/invoices/fetch_formatted_invoice.rb (`validate_math`); consistency

State order applies to quotes: a quote document freezes when first shared, applied or undone, and thaws when returned to draft (api:GLOSSARY.md, "Quote documents"). A frozen document must still match the record it froze with.

## document-line-math

**Relationship:** Every line whose row prints a quantity and a unit price has a line amount equal to quantity × unit price × (1 − discount) × proration, within the rounding of the printed figures (flat-priced lines ignore the quantity).
**Surfaces:** formattedInvoice html; formattedCreditNote html; formattedQuote html; quote builder; portal invoice page; portal quote page; invoice PDF; credit note PDF; quote PDF
**Classes:** arithmetic, time
**Source:** api:components/application/operations/documents/validate_math.rb (rule `line_math`, `within?`); api:components/quoting/operations/charges/prorate_recurring_charge.rb; arithmetic

The product reports this rule to Sentry as a warning, not an error: it is still a defect when a customer reads the wrong line.

## quote-total-surfaces

**Relationship:** A quote's subtotal, tax and total are the same in the quote builder, the API, the portal's quote page and the quote PDF, and equal its billable charges less line discounts, recurring coupons, adjustments and the one-time coupon.
**Surfaces:** quote builder; quote API (`subtotal`, `taxAmount`, `amount`); formattedQuote; portal quote page; quote PDF; deal amount
**Classes:** arithmetic, time, state-order, repetition
**Source:** api:components/quoting/operations/quotes/update_amounts.rb (order: billable charges, line discounts, recurring coupons, adjustments, one-time coupon); api:components/quoting/operations/quotes/update_totals.rb; docs:guide/tour/quoting/quote-builder.md; consistency

Read `formattedQuote` last: it marks the quote as viewed. An edit resets the quote's tax until it is recalculated (`taxOutOfDate`), so compare after the tax settles.

## quote-first-invoice

**Relationship:** The invoice raised when a quote is accepted and applied has the subtotal, tax and total the quote showed for the periods it invoices: the first period plus the first invoice's tax (the portal's `amountDue`), or every period up to `invoiceUntil` when the quote invoices ahead.
**Surfaces:** quote builder; quote API (`amountsByPeriod`, `amountDue`); formattedQuote; portal quote page; quote PDF; invoice API (`subtotal`, `taxAmount`, `amount`); formattedInvoice; portal invoice page; invoice PDF
**Classes:** time, arithmetic, repetition, partial-failure, state-order
**Source:** api:components/quoting/operations/quotes/accept.rb; api:components/quoting/operations/quotes/apply_changes.rb (`bill_quote?`, `create_invoices`); api:components/quoting/models/quote.rb (`first_period_amount`, `invoice_period`); api:components/billing/lib/payable.rb (`amount_due`); docs:guide/tour/quoting/applying-a-quote.md; docs:guide/tour/quoting/quote-builder.md ("Invoice until"); consistency

The first hunt uses this one. The apply raises no invoice for a fully trial quote, a usage-only quote, a quantity reduction, a discount-only quote, or an account billed by an outside system; a quote holding a trial invoices its paying changes only; a backdated quote without backdated periods bills only charges due today. Each of those is a variation to try, and "no invoice" is the expected result for them. Repetition: accept twice, or accept from the portal while the app applies. Partial failure: an auto apply that fails leaves the quote accepted with no invoice.

## invoice-items-sum-to-subtotal

**Relationship:** An invoice's subtotal equals the sum of its items' subtotals, coupons and adjustments counting negative, and its amount equals the subtotal plus its tax.
**Surfaces:** invoice API (`subtotal`, `amount`, `taxAmount`); invoiceItems API; formattedInvoice (`formattedLines`); portal invoice page; invoice PDF
**Classes:** arithmetic, state-order, repetition
**Source:** api:components/billing/operations/invoices/update_amounts.rb; api:components/billing/operations/invoices/fetch_formatted_invoice.rb (`credits`, merged lines); arithmetic

State order: edit a draft invoice, add or remove a credit or coupon, regenerate it, merge it. Merged and period-collapsed lines on the formatted invoice must still sum to the record.

## invoice-amount-due

**Relationship:** An invoice's amount due equals its amount less the payments and credits applied to it plus its written-off amount (write-offs count negative), is zero once voided, and its state is paid exactly when nothing is due.
**Surfaces:** invoice API (`amountDue`, `amountPaid`, `state`); formattedInvoice (`amount_due`, `amount_paid`, printed state); paymentApplications API; portal invoice page; portal billing history; invoices table; invoice PDF
**Classes:** arithmetic, repetition, partial-failure, state-order
**Source:** api:components/billing/models/invoice.rb (`amount_paid`, `amount_due`, `amount_written_off`); docs:guide/tour/billing/credit-notes.md ("Write-off"); docs:guide/tour/billing/invoices/README.md (invoice states); arithmetic

Payments go through Manual Payment or DemoPay. Variations: partial payment then a second payment, a payment larger than the amount due, refund then pay, a credit note applied to the invoice, void after a partial payment.

## payment-applications

**Relationship:** A payment's applications to invoices add up to no more than its amount, its unapplied amount is the rest, and no invoice is paid beyond its amount.
**Surfaces:** payment API (`amount`, `paymentApplications`); invoice API (`amountPaid`, `amountDue`); account transactions page; portal billing history; payment journal entry
**Classes:** arithmetic, repetition, partial-failure, state-order
**Source:** api:components/billing/operations/payment_applications/create.rb; api:components/billing/operations/payments/apply_to_invoices.rb; api:components/billing/operations/payments/unapply_invoices.rb; arithmetic

## credit-note-limits

**Relationship:** A refund credit note is at most the invoice's amount paid less refunds already issued, a write-off equals the invoice's amount due, a credit note's tax is at most the invoice's tax, and an invoice's credit notes together never exceed what it billed.
**Surfaces:** credit note API (`amount`, `subtotal`, `taxAmount`, `kind`); formattedCreditNote; credit note PDF; invoice API (`amountDue`, `amountPaid`); portal billing history
**Classes:** arithmetic, repetition, state-order
**Source:** api:components/billing/operations/credit_notes/issue.rb (validations); api:components/billing/models/invoice.rb (`amount_refundable`); docs:guide/tour/billing/credit-notes.md ("Refund", "Write-off"); arithmetic

## account-balance

**Relationship:** An account's balance in each currency equals its issued invoices less its issued credit notes and its payments, and is the same on every surface that shows it.
**Surfaces:** accountBalances API; account page; account transactions page; portal billing details; transactions API
**Classes:** arithmetic, repetition, partial-failure, state-order
**Source:** api:components/billing/operations/transactions/create_from_transactionable.rb (Sentry "Account balance mismatch"); api:components/billing/operations/account_balances/validate.rb; docs:guide/tour/quoting/applying-a-quote.md ("the account balance is updated accordingly"); docs:guide/tour/billing/credit-notes.md; arithmetic

## journal-entries-balance

**Relationship:** Every journal entry's debits equal its credits.
**Surfaces:** journal entries table; journal entries export (CSV, XLS); journalEntries API
**Classes:** arithmetic, repetition, state-order, time
**Source:** api:components/accounting/operations/journal_entries/fetch_unbalanced.rb; api:components/accounting/lib/jobs/journal_entries/balance_check_job.rb (REC-9447); docs:guide/tour/accounting/journal-entries.md ("double-entry bookkeeping"); arithmetic

## invoice-journal-entry

**Relationship:** An issued invoice's journal entry debits accounts receivable by its total and credits revenue by its subtotal and tax payable by its tax, all in the base currency at the invoice's conversion rate; a voided invoice has none.
**Surfaces:** journal entries table and export; journalEntries API; invoice API (`subtotal`, `taxAmount`, `amount`); formattedInvoice
**Classes:** arithmetic, state-order, time
**Source:** api:components/accounting/operations/journal_entries/create_from_invoice.rb; api:components/accounting/operations/journal_entries/create_from_payment.rb; api:components/accounting/operations/journal_entries/create_from_credit_note.rb; docs:guide/tour/accounting/journal-entries.md; consistency

## revenue-recognition

**Relationship:** The revenue recognised from an invoice, earned plus still deferred, adds up to its subtotal, spread over the service periods of its lines, and a refund or write-off takes back what it credits.
**Surfaces:** revenueRecognitionTable; revenueRecognitionExport; journal entries table; invoice API (`subtotal`)
**Classes:** time, arithmetic, state-order
**Source:** api:components/accounting/operations/revenue_recognition/create_from_invoice.rb; api:components/accounting/operations/revenue_recognition/create_from_credit_note.rb; docs:guide/tour/accounting/revenue-recognition.md; arithmetic

## mrr-active-charges

**Relationship:** An account's MRR equals the sum of its active subscriptions' recurring charges, normalised to a month and net of their discounts and coupons, its ARR is 12 × its MRR, and analytics' MRR is the sum over accounts.
**Surfaces:** account API (`mrr`, `arr`); account page; analytics revenue dashboard; analyticsChartData; recurringRevenues API; subscription charges API
**Classes:** time, arithmetic, state-order
**Source:** api:components/billing/operations/subscriptions/calculate_revenue_changes.rb; api:components/analytics/operations/recurring_revenues/calculate_from_subscription.rb; api:components/analytics/graphql/resolvers/analytics_data_sources.rb (`arr` = MRR × 12); docs:guide/tour/analytics/revenue.md; schema:Account.mrr; schema:Account.arr; consistency

Analytics reads what `Jobs::RevenueMovements::CronJob` writes: after account fast forward, run it before reading.

## revenue-movements-reconcile

**Relationship:** Each month's MRR equals the previous month's plus that month's revenue movements (new business, expansion, contraction, churn, reactivation), and the movement types match what happened to the subscription.
**Surfaces:** revenueMovements API; revenue movements table and download; analytics revenue dashboard (revenue movements chart); recurringRevenues API
**Classes:** time, state-order, arithmetic
**Source:** api:components/analytics/operations/revenue_movements/compose.rb; api:components/analytics/operations/recurring_revenues/calculate_from_subscription.rb; docs:guide/tour/analytics/revenue.md ("Revenue movements"); docs:guide/tour/billing/revenue-movements.md; arithmetic

State order is the heart of this one: upgrade then downgrade in one month, cancel then reactivate, churn then return.

## proration

**Relationship:** A charge changed or added mid-period costs its period price × the days it covers ÷ the days in its full billing period × (1 − discount), and the credit for the unused part of an already billed period equals what was billed for those days.
**Surfaces:** quote builder; quote API (`amountsByPeriod`); formattedQuote; quote PDF; invoice API; formattedInvoice (proration on the line); invoice PDF; portal invoice page
**Classes:** time, arithmetic, state-order
**Source:** api:components/quoting/operations/charges/prorate_recurring_charge.rb; api:components/billing/operations/subscription_charges/calculate_adjustment.rb; docs:guide/tour/billing/proration.md; arithmetic

See the open question on counting by days or months before filing a defect on the day count alone.

## renewal-invoice

**Relationship:** The invoice raised when a subscription renews bills each renewed charge for the new term's first period at its renewed price and quantity, with discounts and coupons renewed by the renewal rules and any price adjustment applied.
**Surfaces:** renewal quote (API, formattedQuote); subscription charges API; invoice API; formattedInvoice; portal invoice page; invoice PDF
**Classes:** time, arithmetic, state-order
**Source:** api:docs/SUBSCRIPTION_RENEWAL.md ("Charge Renewal Details", "Discount and Coupon Renewal", "Price Adjustments", "Billing at Renewal"); docs:guide/tour/billing/price-adjustments.md; docs:guide/tour/billing/time-travel.md; consistency

Reached only by account fast forward past the term's end.

## usage-invoice

**Relationship:** A usage charge's invoice line bills the sum of the usage records in its billing period for that feature, priced by the charge's model and tiers, and the invoice preview for that period shows the same.
**Surfaces:** usage records table; featureUsages API; previewInvoice; invoice API; formattedInvoice; portal invoice page; invoice PDF
**Classes:** time, arithmetic, repetition
**Source:** api:components/billing/operations/invoice_items/create_from_billing_schedule.rb (`billed_feature_usages`, `quantity`); docs:guide/tour/billing/usage-records.md; docs:guide/tour/product-catalog/charges/usage-based-charges.md; arithmetic

Needs the stack to drain the `usage` queue. Repetition: the same usage record posted twice, usage at a tier's edge.

## invoice-preview-matches-issued

**Relationship:** An invoice preview for a billing period has the lines and totals of the invoice later issued for that period, when nothing changes in between.
**Surfaces:** previewInvoice; invoiceForecasts; invoice API; formattedInvoice; invoice PDF
**Classes:** time, arithmetic
**Source:** docs:guide/tour/billing/invoices/preview-invoice.md; docs:guide/tour/billing/usage-records.md ("see what the next invoice will look like"); consistency

## credit-balance-ledger

**Relationship:** An account's credit balance equals the sum of its credit ledger entries, each entry's running balance is the sum of the entries up to it, and each grant's remaining credit is the sum of its own entries.
**Surfaces:** creditBalances API; creditLedgerEntries API; creditGrants API; invoice usage credit balances (formattedInvoice); portal; invoice PDF
**Classes:** arithmetic, time, repetition, state-order
**Source:** api:components/billing/operations/credit_balances/validate.rb; api:components/billing/operations/credit_balances/summarize_for_invoice.rb; arithmetic

Time: grants expire under account fast forward. State order: a plan change transfers remaining grants to the new subscription (api:components/quoting/operations/quotes/apply_changes.rb, `transfer_credits`).

## invoice-tax

**Relationship:** With Simple Tax, each line's tax is its subtotal × the rate for the seller's and buyer's countries, the invoice's tax is the sum of its lines' tax, and a quote's tax is computed the same way.
**Surfaces:** invoice API (`taxAmount`); invoiceItems API (`taxAmount`, `taxRate`); formattedInvoice; portal invoice page; invoice PDF; quote API; formattedQuote; quote PDF
**Classes:** arithmetic, state-order
**Source:** api:components/plugins/lib/plugin_store/taxation/simple_tax/calculate_tax.rb; docs:guide/tour/billing/sales-tax-and-vat.md ("Simple Tax"); arithmetic

Arithmetic: rounding per line versus per total, currencies with 0 or 3 decimals, a capped coupon's tax recalculated.

## base-currency-conversion

**Relationship:** For an account in a fixed-rate currency, an invoice's base currency amount is its amount × the fixed rate, its journal entries are in the base currency at that rate, and a payment records the difference as conversion gain or loss.
**Surfaces:** invoice API; journal entries table and export; revenueRecognitionTable; payment API; analytics revenue dashboard
**Classes:** arithmetic, time
**Source:** docs:guide/tour/billing/currencies.md ("Fixed", "Dealing with currency conversion gain and loss"); api:components/accounting/operations/journal_entries/create_from_invoice.rb; api:components/billing/operations/payment_applications/update_conversion_gain.rb; arithmetic

# Open questions

Relationships the pass couldn't source. Each needs Oscar's answer before a hunt files a defect on it.

- **Write-off of a partly paid invoice.** The docs say a write-off clears the unpaid amount and the invoice "will move to paid or unpaid state depending on whether it has any payments on it", which implies a partly paid invoice can be written off. The code refuses a write-off once an invoice has any payment (api:components/billing/operations/credit_notes/create.rb, issue.rb). Which is intended?
- **Proration by days or by months.** The docs' example prorates an annual charge changed on April 1 for "the remaining 9 months", which reads as 9/12. The code divides by days (275/365 in a common year). Is a day count the intended rule, and is the change day itself counted?
- **What "the quote's total" is on a multi-period quote.** `Quote.amount` is the whole term; `amountDue` is the first period plus its tax; `smallUnitAmountDue` is built from `amount`, not `amountDue` (api:components/quoting/graphql/types/quote_type.rb). Which figure should a pay-to-accept checkout charge, and which should the portal's quote page call the total?
- **The first invoice of a split quote.** With `split_invoice` on, applying a quote raises one invoice per billing period up to `invoiceUntil`. Does `quote-first-invoice` compare the quote with the first of them, or with all of them together?
- **MRR and one-time discounts.** MRR nets out coupons, capped at zero. Should a one-time, first-period coupon lower MRR for that month, or not count at all?
- **Credit note limits with tax.** Issuing checks the sum of an invoice's credit notes against its subtotal, not its total (api:components/billing/operations/credit_notes/issue.rb). Should a refund be able to return the tax too, up to the invoice's total?
