/**
 * Parses and strips leaked DSML / XML tool-call markup from LLM text content.
 *
 * Some OpenRouter upstream providers occasionally return DeepSeek's native DSML
 * (<｜DSML｜calls> / <|DSML|calls>) in `message.content` instead of populating
 * `message.tool_calls`. This module ensures:
 *   1. Leaked tool calls are extracted and executed normally.
 *   2. Raw DSML/SQL/tool-call markup can NEVER reach end users.
 */

const DSML_PIPE = '[\\|｜]';
const DSML_OPEN_INVOKE_RE = new RegExp(
  `<\\s*${DSML_PIPE}\\s*DSML\\s*${DSML_PIPE}\\s*invoke\\s+name=["']([^"']+)["'][^>]*>([\\s\\S]*?)(?:<\\/\\s*${DSML_PIPE}\\s*DSML\\s*${DSML_PIPE}\\s*invoke\\s*>|$)`,
  'gi'
);
const DSML_PARAM_RE = new RegExp(
  `<\\s*${DSML_PIPE}\\s*DSML\\s*${DSML_PIPE}\\s*parameter\\s+name=["']([^"']+)["'][^>]*>([\\s\\S]*?)<\\/\\s*${DSML_PIPE}\\s*DSML\\s*${DSML_PIPE}\\s*parameter\\s*>`,
  'gi'
);

const XML_INVOKE_RE = /<invoke\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)(?:<\/invoke>|$)/gi;
const XML_PARAM_RE = /<parameter\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/parameter>/gi;

function extractParams(body, paramRe) {
  const args = {};
  paramRe.lastIndex = 0;
  let match;
  while ((match = paramRe.exec(body)) !== null) {
    args[match[1]] = match[2].trim();
  }
  return args;
}

/**
 * Extracts synthetic OpenAI-style tool calls from leaked DSML or XML invoke blocks.
 */
export function extractLeakedToolCalls(text = '') {
  if (!text || typeof text !== 'string') return [];
  const calls = [];

  const collect = (invokeRe, paramRe) => {
    invokeRe.lastIndex = 0;
    let match;
    while ((match = invokeRe.exec(text)) !== null) {
      const name = match[1].trim();
      const body = match[2] || '';
      const args = extractParams(body, paramRe);
      if (name && Object.keys(args).length > 0) {
        calls.push({
          id: `leaked_${calls.length + 1}`,
          type: 'function',
          function: {
            name,
            arguments: JSON.stringify(args)
          }
        });
      }
    }
  };

  collect(DSML_OPEN_INVOKE_RE, DSML_PARAM_RE);
  if (calls.length === 0) {
    collect(XML_INVOKE_RE, XML_PARAM_RE);
  }

  return calls;
}

/**
 * Strips all DSML / tool-call / XML invoke markup (even partial/unclosed blocks)
 * and any markdown image syntax from user-facing text.
 */
export function sanitizeAgentText(text = '') {
  if (!text || typeof text !== 'string') return '';

  let clean = text
    // Complete or unclosed DSML blocks
    .replace(new RegExp(`<\\s*${DSML_PIPE}\\s*DSML\\s*${DSML_PIPE}\\s*calls\\s*>[\\s\\S]*?(?:<\\/\\s*${DSML_PIPE}\\s*DSML\\s*${DSML_PIPE}\\s*calls\\s*>|$)`, 'gi'), '')
    .replace(new RegExp(`<\\/?\\s*${DSML_PIPE}\\s*DSML\\s*${DSML_PIPE}[^>]*>`, 'gi'), '')
    // Complete or unclosed XML function/tool call blocks
    .replace(/<function_calls>[\s\S]*?(?:<\/function_calls>|$)/gi, '')
    .replace(/<tool_call>[\s\S]*?(?:<\/tool_call>|$)/gi, '')
    .replace(/<invoke\b[\s\S]*?(?:<\/invoke>|$)/gi, '')
    // Markdown images / stray bullet lines
    .replace(/!\[.*?\]\(.*?\)/g, '')
    .replace(/^\s*[-*•]\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return clean;
}

/**
 * Returns true if the text still looks like raw tool/SQL leakage rather than a human reply.
 */
export function looksLikeToolLeak(text = '') {
  if (!text || typeof text !== 'string') return false;
  return (
    /DSML/i.test(text) ||
    /execute_read_only_sql/i.test(text) ||
    /<\/?(?:function_calls|tool_call|invoke|parameter)\b/i.test(text)
  );
}

export default {
  extractLeakedToolCalls,
  sanitizeAgentText,
  looksLikeToolLeak
};
