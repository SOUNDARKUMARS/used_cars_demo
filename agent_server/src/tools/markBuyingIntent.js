export const BUYING_INTENTS = ['other', 'low', 'medium', 'high', 'need_human_review'];

export const markBuyingIntentTool = {
  type: 'function',
  function: {
    name: 'mark_buying_intent',
    description:
      'Mark the customer conversation buying intent and 1-sentence summary. Can be called in parallel with execute_read_only_sql or on its own whenever intent is clear.',
    parameters: {
      type: 'object',
      properties: {
        buying_intent: {
          type: 'string',
          enum: BUYING_INTENTS,
          description:
            'high = wants to book test drive, visit showroom, negotiate price, or buy soon; medium = asking about specific models, budgets, or comparing stock; low = casual greeting or vague browsing; need_human_review = wants to sell/exchange a car, complaint, complex RC/finance, or needs human follow-up; other = spam, gibberish, or unrelated.'
        },
        summary: {
          type: 'string',
          description: '1 short sentence (max 18 words) summarizing what the customer wants or needs.'
        }
      },
      required: ['buying_intent', 'summary']
    }
  }
};

/**
 * Validates and normalizes arguments for mark_buying_intent.
 */
export function handleMarkBuyingIntent(args = {}) {
  const rawIntent = typeof args.buying_intent === 'string' ? args.buying_intent.trim() : '';
  if (!BUYING_INTENTS.includes(rawIntent)) {
    return {
      success: false,
      error: `Invalid buying_intent "${rawIntent}". Expected one of: ${BUYING_INTENTS.join(', ')}`
    };
  }

  const summary = typeof args.summary === 'string' ? args.summary.trim().slice(0, 220) : '';
  return {
    success: true,
    buying_intent: rawIntent,
    summary
  };
}

export default {
  BUYING_INTENTS,
  tool: markBuyingIntentTool,
  handler: handleMarkBuyingIntent
};
