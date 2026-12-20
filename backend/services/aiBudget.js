// services/aiBudget.js
// ─────────────────────────────────────────────────────────────
// AI 사용 금액을 ai_usage 표에 적고, 한 달 상한(AI_MONTHLY_CAP_USD)을 넘지 않게 막는다.
// 상한을 비워 두면 막지 않고 기록만 한다.
// 금액은 Anthropic 공개 단가(100만 토큰당 달러)로 계산한 어림값이다.
// ─────────────────────────────────────────────────────────────
const { supabase } = require('../middleware/auth');

// [입력, 출력] 100만 토큰당 달러
const PRICES = {
  'claude-haiku-5-5': [0.10, 0.50],
  'claude-sonnet-5-5': [2, 10],
  'claude-opus-5-5': [4, 20],
  'claude-haiku-4-5': [1, 5],
  'claude-sonnet-4-6': [3, 15],
  'claude-opus-4-5': [5, 25],
};
const FALLBACK_PRICE = [5, 25]; // 모르는 모델은 비싼 쪽으로 계산

class BudgetError extends Error {
  constructor(spent, cap) {
    super(`이번 달 AI 사용 상한($${cap})에 닿았습니다. 지금까지 $${spent.toFixed(2)}를 썼습니다.`);
    this.status = 402;
    this.code = 'AI_BUDGET_EXCEEDED';
  }
}

function monthlyCap() {
  const v = parseFloat(process.env.AI_MONTHLY_CAP_USD);
  return Number.isFinite(v) && v > 0 ? v : null;
}

function monthStartIso(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

function claudeCost(model, usage = {}) {
  const [inp, out] = PRICES[model] || FALLBACK_PRICE;
  const inTok = (usage.input_tokens || 0)
    + (usage.cache_creation_input_tokens || 0) * 1.25
    + (usage.cache_read_input_tokens || 0) * 0.1;
  return (inTok * inp + (usage.output_tokens || 0) * out) / 1_000_000;
}

async function spentThisMonth() {
  const { data, error } = await supabase
    .from('ai_usage')
    .select('cost_usd')
    .gte('created_at', monthStartIso());
  if (error) throw error;
  return (data || []).reduce((sum, r) => sum + Number(r.cost_usd || 0), 0);
}

// 호출 전에 부른다. 상한을 넘었으면 BudgetError
async function assertBudget(expectedUsd = 0) {
  const cap = monthlyCap();
  if (!cap) return;
  const spent = await spentThisMonth();
  if (spent + expectedUsd > cap) throw new BudgetError(spent, cap);
}

async function record({ userId, feature, model, usage, costUsd }) {
  const cost = costUsd != null ? costUsd : claudeCost(model, usage);
  const { error } = await supabase.from('ai_usage').insert({
    user_id: userId || null,
    feature,
    model,
    input_tokens: usage?.input_tokens || 0,
    output_tokens: usage?.output_tokens || 0,
    cost_usd: Number(cost.toFixed(5)),
  });
  if (error) console.error('[aiBudget] 기록 실패:', error.message);
  return cost;
}

async function summary() {
  const cap = monthlyCap();
  const spent = await spentThisMonth();
  return { spentUsd: Number(spent.toFixed(4)), capUsd: cap };
}

module.exports = { assertBudget, record, summary, claudeCost, BudgetError };
