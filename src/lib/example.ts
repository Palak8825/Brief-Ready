/** The landing page's example and its sample client reply. Client-safe. */

export const EXAMPLE_REQUEST =
  "We need a modern website for our bakery ASAP. Customers should be able to order cakes online for pickup. Maybe a blog later. We don't want online payments, we'll take cash at the counter.";

/** Offered as "Try a sample reply" only while the request is exactly the example. */
export const SAMPLE_REPLY =
  "We'd like it live by 15 January. Orders can come on WhatsApp, my sister handles them. Pages: home, menu, contact. Something modern I guess. Actually we do want online payments after all. Yes, cash at the counter is right. Our cat is called Biscuit.";

/** Exact match only: any edit makes it the user's own text. */
export function isExampleRequest(text: string): boolean {
  return text === EXAMPLE_REQUEST;
}
