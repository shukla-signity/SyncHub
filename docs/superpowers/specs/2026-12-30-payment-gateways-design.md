# Payment gateways per Shopify store: design

- **Status:** Approved (2026-12-30). Not built. Decision record: [ADR-031](../../DECISIONS.md).
- **Depends on:** outbox relay (M2 slice 7), ingestion (M2 slice 6), order backfill (M3).

## Intent

A Shopify store can take money through several gateways plus cash on delivery. SyncHub finds out which ones a store uses, lets the owner connect them, and shows how each order was paid along with fees, payouts and disputes.

**Goals:** several gateways per store; correct attribution when stores share a gateway account; value before any gateway is connected.

**Non-goals:** courier data for COD (label and paid/pending status only); detecting payments made outside the store and its gateways.

**Must never happen:** a payment counted in the wrong store. An unassigned payment is acceptable; a wrong one is not.

## The design

### 1. Find a store's gateways

The Shopify pages checked show no list of _configured_ gateways, only the gateway _used_ on each order.

- After `connection.activated`, a worker reads recent orders, asking only for payment fields and no customer data. Shopify returns the last 60 days by default.
- Later order webhooks keep the list current, so a new gateway appears after its first order.
- The owner can add a gateway manually or skip. A failed detection never affects the store connection.

### 2. Connect a gateway

```
my-shop.myshopify.com
  Razorpay           last used today          [Connect]
  Stripe             last used 50 days ago    [Connected]
  Cash on delivery   last used today          nothing to connect
  "Pay at counter"   last used 3 days ago     [What is this?]
```

- Each gateway account is a normal row in `connections`, linked to one or more stores. Disconnecting a store removes the link, not the gateway.
- Both fit the shared-app rule (ADR-030): Razorpay through Technology Partner OAuth with `read_only` scope; Stripe through a Stripe App with OAuth, since its normal Connect OAuth no longer offers read-only access to new platforms.
- Shopify Payments has no separate account to connect. Its **fees** come with each Shopify transaction, so they are in M4a. Its **payouts** need an extra Shopify scope and come later.

**Which ID connects what**

| Level            | Key                                                                                        | Example                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Store            | `connections.account_ref` (shop domain)                                                    | `my-shop.myshopify.com`                                                                                            |
| Gateway account  | `connections.account_ref` (the gateway's own account ID, returned when the owner approves) | Stripe `acct_…`, Razorpay `acc_…` (Razorpay's format, and that it returns the ID on approval, are not yet checked) |
| Store to gateway | `store_gateway_links`: our two connection IDs                                              | store C1 to gateway C2                                                                                             |
| Payment          | `(tenant_id, source, external_id)`, plus the gateway connection it came from               | Razorpay `pay_…`                                                                                                   |

Shopify gives the gateway's **name**, not its account ID, so the owner's approval creates the link. A gateway returns payments for the whole account; matching to orders (section 5) decides which store each payment belongs to.

**How SyncHub knows which store a gateway is for**

1. The owner clicks Connect on a gateway **inside a store's page**, so the request names that `store_gateways` row (store C1, "Razorpay").
2. The API checks that the row belongs to the current company, then saves its ID in the one-time state. This is a new nullable column, `oauth_states.store_gateway_id`; today the table holds company, user, provider and account.
3. The owner approves on the gateway's site. The callback brings back the state, and `consumeState` in `apps/api/src/connections/oauth.service.ts` returns the saved row. The store is read from there, never from the callback URL.
4. `save()` in the same file writes the gateway connection **and** the `store_gateway_links` row in one transaction, so there is never a connected gateway with a missing link.
5. If the gateway account is already connected in this company (used by another store), the owner picks "Use existing account" and only the link is added.

The link says "this store uses this account". It does not prove that every payment in the account is from this store; section 5 decides that.

### 3. Recognise the payment method

| Method           | Rule                                                                                |
| ---------------- | ----------------------------------------------------------------------------------- |
| COD              | Shopify `manualPaymentGateway` is true and the name is a known COD name             |
| Other manual     | Same flag, unknown name: shown as "Manual" until the owner labels it once per store |
| UPI              | Razorpay `method = upi`                                                             |
| UPI QR           | UPI, and Razorpay's QR lookup by payment ID returns a QR code                       |
| Anything unclear | `unknown`, never guessed                                                            |

COD paid/pending comes from the order's financial status in Shopify. A personal QR outside Razorpay cannot be detected.

### 4. Data model (all with `tenant_id`, RLS, minor units, idempotent keys)

| Table                                        | Holds                                                                             |
| -------------------------------------------- | --------------------------------------------------------------------------------- |
| `store_gateways` (new)                       | Store connection, raw gateway name, our gateway code, how it was found, last used |
| `payment_matches` (new)                      | Which order and store a payment belongs to, with evidence and state (section 5)   |
| `store_gateway_links` (new)                  | Which gateway connection serves which store gateway                               |
| `order_transactions` (new)                   | What Shopify says: order, gateway, method, amount, status, its payment ID         |
| `payments`, `refunds` (planned in PLAN §4.5) | What the gateway says, plus `gateway` and `method`                                |
| `balance_entries` (new)                      | One line per money movement: gross, fee, tax, net, payout                         |
| `payouts`, `disputes` (new)                  | Payout with bank reference; dispute with status and amount                        |

`order_transactions` and `payments` stay separate because they are two reports of the **same** money. Totals count each payment once.

### 5. Match a payment to its store and order

**Case to survive:** two stores share one Razorpay account and both have an order `#1001`.

**Facts ([request reference](https://shopify.dev/docs/apps/build/payments/request-reference), [Order](https://shopify.dev/docs/api/admin-graphql/latest/objects/Order)):** the order `name` "isn't unique across multiple stores". `Order.id` is "globally-unique". Shopify does not send the order ID to the gateway; it sends a **payment session ID**, unique per attempt, plus the shop domain. That ID can be used to find the order in the Shopify admin. Razorpay's Shopify pages do not say where, or whether, its app stores the session ID.

**Rules**

- An order number is for display. It is **never** used alone to match.
- Candidates come from **every** store linked to the account, never only the store being viewed.
- A payment gets a store only through its matched order, never because the account is linked.

| Level | Evidence                                                                                                                                       | Result                                                       |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| A     | A shared unique reference (Shopify's `paymentId` equals the gateway payment ID or a session ID the gateway stored), found in exactly one store | Automatic, if currency and amount agree                      |
| B     | The gateway record holds the shop domain **and** an order reference                                                                            | Automatic, same checks                                       |
| C     | Amount, currency and time fit exactly one order across all linked stores                                                                       | Suggestion only; a person confirms                           |
| D     | Nothing, several candidates, or evidence that disagrees                                                                                        | `unmatched`, `ambiguous` or `conflict`; in no store's totals |

**States:** `pending` → `matched` / `suggested` / `ambiguous` / `conflict` / `unmatched` / `external` ("not from this store"). A payment stays `pending` until every linked store has synced past its time, so a slow store cannot cause a wrong answer. It is checked again when a new order, payment or store link arrives.

**Database protection**

- Add `connection_id` to `orders`, `order_transactions` and `payments`. PLAN §4.5 has only `source`, so two Shopify stores in one company cannot be told apart. The idempotency key `(tenant_id, source, external_id)` stays, with Shopify's global order ID as `external_id`, never the order number.
- New table `payment_matches`: payment, order, store connection, level, evidence, state, confirmed by. A partial unique index allows **one active match per payment**. An order may have several payments.
- Composite foreign keys include `tenant_id` and the store connection, so a match cannot name store A with an order from store B.
- Corrections close the old match and add a new one, with an audit row. Nothing is overwritten.

**Totals**

- Store **sales** come from Shopify's own transactions, which already belong to one store, so a matching problem can never move sales between stores.
- Only gateway fees, refunds, disputes and payout shares need a match. Refunds and disputes follow their payment.
- A payout belongs to the **account**. Its store split is calculated from its lines, with a visible "not assigned" amount.

**Edge cases**

| Case                                              | Handling                                                                                            |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| The second store is not connected to SyncHub      | Its payments stay unmatched. Level C stays manual, because such a payment could fit the wrong store |
| Payment arrives before the order                  | `pending`, checked again when the order arrives                                                     |
| Customer retries                                  | Each attempt has its own ID; failed attempts are not money                                          |
| Authorise, then capture                           | Both Shopify rows count as one payment                                                              |
| Split or partial payment                          | Several payments per order; each is compared with its own transaction, not the order total          |
| ID matches but amount or currency differs         | `conflict`, for review                                                                              |
| Two workers match at once                         | The unique index lets one win; the other re-reads                                                   |
| A store is unlinked                               | Old matches stay; new payments are not matched to it                                                |
| Test payments                                     | Never mixed with live ones                                                                          |
| Stores in two SyncHub companies share one account | Second connect is refused (ADR-026), without naming the other company                               |

**If tests show no shared reference:** do not lower the bar. Recommend one Razorpay account per store, and keep shared accounts at level C.

After a gateway is connected, a sample of recent payments is matched. If almost none match, the page warns that this may be the wrong account.

Fees and payouts come from Stripe balance transactions (filtered by payout) and Razorpay settlement recon. On a Razorpay recon _payment_ line the payment ID is in `entity_id`; `payment_id` is null. For each payout, the lines must add up to the payout amount; if not, it is flagged instead of shown as correct. Recent days are read again on a schedule, because settlements and disputes change later.

## Failure cases and how the design handles them

| #   | Case                                                       | What would go wrong                 | Change                                                                                                                                                                     |
| --- | ---------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The payment IDs in Shopify and the gateway differ          | Most payments need matching by hand | **Test this first.** If fewer than about 95% of test payments match automatically, or even one matches wrongly, stop and redesign before M4b (95% is a proposed threshold) |
| 2   | Razorpay or Stripe approval is slow or refused             | The whole feature waits             | The gateways share one contract but **ship separately**. Fallback: import the gateway's settlement file                                                                    |
| 3   | Everything useful arrives at the end                       | Months of work with nothing to show | **M4a is useful alone:** gateways, COD, methods, and Shopify Payments fees, which Shopify already returns on each transaction                                              |
| 4   | New store, or a gateway unused for 60 days                 | Detection misses it                 | Manual add, and the page says "based on the last 60 days"                                                                                                                  |
| 5   | The owner connects the wrong gateway account               | Everything shows as unmatched       | Sample check after connecting                                                                                                                                              |
| 6   | The same amount is paid many times a day                   | A wrong order gets matched          | Suggest only when exactly one order fits                                                                                                                                   |
| 7   | The gateway also takes payments outside the store          | Permanent false "unmatched" alarms  | "Not from this store" label                                                                                                                                                |
| 8   | A dispute or correction arrives weeks later                | Old numbers stay wrong              | Scheduled re-read, and payout totals are checked                                                                                                                           |
| 9   | COD is renamed or in another language                      | Shown as "Manual"                   | The owner labels it once, and past orders update too                                                                                                                       |
| 10  | The new tables are built before they are needed            | Slow, hard to change                | Each table is created only in the step that uses it                                                                                                                        |
| 11  | Two stores share an account and have the same order number | A payment goes to the wrong store   | Order numbers never match alone; all linked stores are compared; anything unclear stays out of totals                                                                      |

Also covered by tests: duplicate and late webhooks, refunds through an old gateway, split and partial payments, mixed currencies, revoked access.

### What it still cannot do

- See a personal QR payment that goes straight to a bank or UPI app.
- Know that COD cash was really received. It shows "marked as paid in Shopify", not "money received".
- Connect one gateway account to two SyncHub companies at once (existing rule, ADR-026).

## Why this approach

| Option                                     | Good                                                                                                                      | Why not                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Detect, suggest, then connect (chosen)** | The owner sees what the store really uses, gives access only where needed, and gets value before any gateway is connected | Needs order data first                                                        |
| Owner picks gateways from a list           | Simplest                                                                                                                  | Owners forget old gateways, and nothing shows what is missing                 |
| Shopify order data only                    | No approvals, fast                                                                                                        | No fees, payouts or disputes for Razorpay or Stripe, which this feature needs |
| One store = one gateway                    | Smallest database                                                                                                         | Wrong for real stores: several gateways, COD and gateway changes              |

The chosen option contains the third one as its first step. If a gateway approval fails, M4a still works.

## To test before building (not confirmed by the docs)

1. **Which value do both sides hold?** Compare Shopify's `paymentId` with the gateway's payment ID, order ID, `receipt`, `notes` and `description`. Use **two dev stores on one gateway account, both with order #1001**, paying the same amount within a minute. **Pass: at least 95% matched automatically and zero wrong matches.**
2. Does Razorpay's settlement recon accept an OAuth token, and does it need the `X-Razorpay-Account` header?
3. Are payment and dispute webhooks available for Razorpay accounts connected by OAuth? If not, we poll.
4. Which read permissions does a Stripe App need, and how can it be tested before publication? Its public install links only work once published.
5. What gateway names do real stores show for COD?

## Build order

| Step | Work                                                                                                                        | Needs                                                            |
| ---- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Now  | Slice 7, then slice 6, then M3                                                                                              | —                                                                |
| Test | Answer the five questions above with test accounts, about ten test payments per gateway. Throwaway scripts, no product code | A Shopify dev store and gateway test accounts. Can run before M3 |
| M4a  | Detection, COD and method labels, Shopify Payments fees                                                                     | M3                                                               |
| M4b  | Razorpay and Stripe connectors behind one contract, each released when ready                                                | Test passed, and that gateway's approval                         |
| M4c  | Payouts, disputes, matching and the screens                                                                                 | M4b for at least one gateway                                     |

Identity resolution and the timeline stay in M4, after M4b.

**The repo owner can start early, because outside approval may take time:** ask Razorpay support to register as a Technology Partner, and create a Stripe account for the Stripe App.

## Sources

Read on 2026-12-30. Provider APIs change, so check these again before building.

| Topic                                                | Page                                                                                                                                                                                                                |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shopify gateway, payment ID and fees per transaction | [OrderTransaction](https://shopify.dev/docs/api/admin-graphql/latest/objects/OrderTransaction)                                                                                                                      |
| Order name is not unique across stores               | [Order](https://shopify.dev/docs/api/admin-graphql/latest/objects/Order)                                                                                                                                            |
| No list of configured gateways found                 | [Shop](https://shopify.dev/docs/api/admin-graphql/latest/objects/Shop), [PaymentSettings](https://shopify.dev/docs/api/admin-graphql/latest/objects/PaymentSettings)                                                |
| Payment session ID and shop domain sent to gateways  | [Request reference](https://shopify.dev/docs/apps/build/payments/request-reference)                                                                                                                                 |
| Razorpay payment, order and Shopify plugin           | [Payments](https://razorpay.com/docs/api/payments/entity/), [Orders](https://razorpay.com/docs/api/orders/entity/), [Shopify plugin](https://razorpay.com/docs/payments/payment-gateway/ecommerce-plugins/shopify/) |
| Razorpay QR codes, settlements, disputes             | [QR codes](https://razorpay.com/docs/api/qr-codes/), [Settlement recon](https://razorpay.com/docs/api/settlements/fetch-recon/), [Disputes](https://razorpay.com/docs/api/disputes/)                                |
| Razorpay OAuth                                       | [Technology Partner OAuth](https://razorpay.com/docs/partners/technology-partners/onboard-businesses/integrate-oauth/)                                                                                              |
| Stripe OAuth                                         | [Stripe Apps OAuth](https://docs.stripe.com/stripe-apps/api-authentication/oauth), [Connect OAuth](https://docs.stripe.com/connect/oauth-standard-accounts)                                                         |
| Stripe fees, payouts, disputes                       | [Balance transactions](https://docs.stripe.com/api/balance_transactions/list), [Payouts](https://docs.stripe.com/api/payouts), [Disputes](https://docs.stripe.com/api/disputes)                                     |
