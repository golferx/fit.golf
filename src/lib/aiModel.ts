/**
 * The Claude model behind report reading (/api/extract) and the written
 * explanations (/api/recommend, /api/bag-fit).
 *
 * Anthropic retires models on published dates, and calls to a retired model
 * fail: https://platform.claude.com/docs/en/about-claude/model-deprecations
 */
export const AI_MODEL = 'claude-sonnet-5-5';

/** These are short, well-specified tasks, so low effort is enough. */
export const AI_EFFORT = { effort: 'low' } as const;

/** Room for the reply plus the thinking the model does first, which counts
 *  toward the same limit. Replies themselves are far shorter. */
export const AI_MAX_TOKENS = 16_000;
