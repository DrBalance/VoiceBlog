// services/claudeText.js
// 작업실·소재 창고가 함께 쓰는 Claude 호출. 한 달 상한 확인 → 호출 → 사용 금액 기록.
//   가벼운 단계(원고 정리, 스레드 샘플): LIGHT_MODEL
//   최종 글(블로그, 영상 대본): STRONG_MODEL
const Anthropic = require('@anthropic-ai/sdk');
const budget = require('./aiBudget');

const LIGHT_MODEL = process.env.MATERIALS_LIGHT_MODEL || 'claude-haiku-5-5';
const STRONG_MODEL = process.env.STUDIO_STRONG_MODEL || 'claude-opus-5-5';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

class AiTextError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

/**
 * @param {object} p
 * @param {'light'|'strong'} p.tier
 * @param {string} p.system
 * @param {string} p.prompt
 * @param {string} p.feature   ai_usage 기록용 이름
 * @param {string} p.userId
 * @param {number} [p.maxTokens]
 * @param {string} [p.effort]   low | medium | high
 * @param {Array<{mediaType:string,data:string}>} [p.images]  함께 볼 그림(base64). 글 앞에 붙는다
 */
async function generateText({ tier, system, prompt, feature, userId, maxTokens, effort, images }) {
  const strong = tier === 'strong';
  const model = strong ? STRONG_MODEL : LIGHT_MODEL;
  await budget.assertBudget(strong ? 0.3 : 0.02);

  const body = {
    model,
    max_tokens: maxTokens || (strong ? 32000 : 8000),
    output_config: { effort: effort || (strong ? 'medium' : 'low') },
    system,
    messages: [{
      role: 'user',
      content: Array.isArray(images) && images.length
        ? [
          ...images.map((im) => ({ type: 'image', source: { type: 'base64', media_type: im.mediaType, data: im.data } })),
          { type: 'text', text: prompt },
        ]
        : prompt,
    }],
  };
  // 긴 글은 스트리밍으로 받아 시간 초과를 피한다
  const message = await client.messages.stream(body).finalMessage();
  await budget.record({ userId, feature, model: message.model || model, usage: message.usage });

  if (message.stop_reason === 'refusal') {
    throw new AiTextError('이 내용으로는 글을 만들지 못했습니다. 원고를 조금 바꿔 다시 시도해 주세요.', 422);
  }
  const text = (message.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  if (!text) throw new AiTextError('AI 응답이 비어 있습니다. 다시 시도해 주세요.');
  if (message.stop_reason === 'max_tokens') {
    throw new AiTextError('글이 너무 길어 중간에 끊겼습니다. 원고를 줄여 다시 시도해 주세요.');
  }
  return { text, model: message.model || model };
}

module.exports = { generateText, AiTextError, LIGHT_MODEL, STRONG_MODEL };
