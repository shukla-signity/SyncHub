import { createHmac } from 'node:crypto';
import {
  type ConnectionContext,
  type ConnectorWebhooks,
  type InboundWebhook,
  type RawEvent,
  rawEventSchema,
  safeEqual,
  type WebhookSubscription,
} from '@synchub/connector-sdk';
import { z } from 'zod';
import type { ShopifyClient } from './client';
import { shopifyError } from './errors';
import { normalizeShop } from './shop';

/**
 * Topics as webhook headers spell them, with the GraphQL name for each. The GDPR topics are not
 * here: Shopify only accepts those in the app's own configuration.
 */
const TOPICS = {
  'app/uninstalled': 'APP_UNINSTALLED',
  'orders/create': 'ORDERS_CREATE',
  'orders/updated': 'ORDERS_UPDATED',
  'customers/create': 'CUSTOMERS_CREATE',
  'customers/update': 'CUSTOMERS_UPDATE',
  'customers/delete': 'CUSTOMERS_DELETE',
  'products/create': 'PRODUCTS_CREATE',
  'products/update': 'PRODUCTS_UPDATE',
  'products/delete': 'PRODUCTS_DELETE',
} as const;
const ENUM_BY_TOPIC = new Map<string, string>(Object.entries(TOPICS));
const TOPIC_BY_ENUM = new Map<string, string>(Object.entries(TOPICS).map(([t, e]) => [e, t]));

export const WEBHOOK_TOPICS: readonly string[] = Object.keys(TOPICS);

const LIST = `query ($after: String) {
  webhookSubscriptions(first: 100, after: $after) {
    nodes { id topic uri }
    pageInfo { hasNextPage endCursor }
  }
}`;
const CREATE = `mutation ($topic: WebhookSubscriptionTopic!, $input: WebhookSubscriptionInput!) {
  webhookSubscriptionCreate(topic: $topic, webhookSubscription: $input) {
    webhookSubscription { id }
    userErrors { message }
  }
}`;
const DELETE = `mutation ($id: ID!) {
  webhookSubscriptionDelete(id: $id) { userErrors { message } }
}`;

const userErrors = z.array(z.object({ message: z.string() }));
const listSchema = z.object({
  webhookSubscriptions: z.object({
    nodes: z.array(z.object({ id: z.string(), topic: z.string(), uri: z.string() })),
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  }),
});
const createSchema = z.object({
  webhookSubscriptionCreate: z.object({
    webhookSubscription: z.object({ id: z.string() }).nullable(),
    userErrors,
  }),
});
const deleteSchema = z.object({ webhookSubscriptionDelete: z.object({ userErrors }) });

export function createWebhooks(clientSecret: string, client: ShopifyClient): ConnectorWebhooks {
  async function list(ctx: ConnectionContext): Promise<WebhookSubscription[]> {
    const found: WebhookSubscription[] = [];
    let after: string | null = null;
    do {
      const page: z.infer<typeof listSchema> = await client.graphql(
        ctx,
        LIST,
        { after },
        listSchema,
      );
      const { nodes, pageInfo } = page.webhookSubscriptions;
      for (const n of nodes) {
        found.push({
          externalId: n.id,
          topic: TOPIC_BY_ENUM.get(n.topic) ?? n.topic,
          address: n.uri,
        });
      }
      after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
    } while (after);
    return found;
  }

  async function create(
    ctx: ConnectionContext,
    topic: string,
    address: string,
  ): Promise<WebhookSubscription> {
    const { webhookSubscriptionCreate: result } = await client.graphql(
      ctx,
      CREATE,
      { topic: ENUM_BY_TOPIC.get(topic), input: { uri: address } },
      createSchema,
    );
    const [error] = result.userErrors;
    if (error || !result.webhookSubscription) {
      const message = `${topic}: ${error?.message ?? 'no subscription returned'}`;
      // Another run created it after we listed. A retry lists again and finds it.
      const raced = /already been taken/i.test(message);
      throw shopifyError(raced ? 'retryable' : 'permanent', 'webhook_create_failed', message);
    }
    return { externalId: result.webhookSubscription.id, topic, address };
  }

  async function unregister(ctx: ConnectionContext, externalId: string): Promise<void> {
    const { webhookSubscriptionDelete: result } = await client.graphql(
      ctx,
      DELETE,
      { id: externalId },
      deleteSchema,
    );
    // Already gone is what we wanted.
    const error = result.userErrors.find((e) => !/does not exist/i.test(e.message));
    if (error) throw shopifyError('permanent', 'webhook_delete_failed', error.message);
  }

  return {
    topics: WEBHOOK_TOPICS,
    list,
    unregister,

    /** Safe to run again after any failure: it only does what is still missing. */
    async register(ctx, topics, address) {
      const wanted = [...new Set(topics)];
      const unknown = wanted.find((t) => !ENUM_BY_TOPIC.has(t));
      if (unknown) {
        throw shopifyError('permanent', 'unsupported_topic', `Unsupported topic: ${unknown}`);
      }
      const existing = await list(ctx);
      const active: WebhookSubscription[] = [];
      for (const topic of wanted) {
        const same = existing.find((s) => s.topic === topic && s.address === address);
        active.push(same ?? (await create(ctx, topic, address)));
      }
      // Old addresses go last, so there is never a moment with no subscription.
      for (const s of existing) {
        if (wanted.includes(s.topic) && s.address !== address) await unregister(ctx, s.externalId);
      }
      return active;
    },

    verify({ headers, rawBody }) {
      const expected = createHmac('sha256', clientSecret).update(rawBody).digest('base64');
      // Shopify only sends JSON objects and says to refuse any other body, even a signed one.
      return safeEqual(headers['x-shopify-hmac-sha256'] ?? '', expected) && rawBody[0] === 0x7b;
    },

    parse: parseWebhook,
  };
}

function parseWebhook({ headers, rawBody }: InboundWebhook): RawEvent[] {
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw shopifyError('permanent', 'invalid_webhook', 'Webhook body is not JSON');
  }
  const triggeredAt = new Date(headers['x-shopify-triggered-at'] ?? '');
  const event = rawEventSchema.safeParse({
    // Stays the same when Shopify retries. X-Shopify-Event-Id is shared by different deliveries.
    providerEventId: headers['x-shopify-webhook-id'],
    topic: headers['x-shopify-topic'],
    accountRef: normalizeShop(headers['x-shopify-shop-domain'] ?? ''),
    occurredAt: Number.isNaN(triggeredAt.getTime()) ? undefined : triggeredAt,
    payload,
  });
  if (!event.success) {
    throw shopifyError('permanent', 'invalid_webhook', 'Webhook headers are missing or invalid');
  }
  return [event.data];
}
