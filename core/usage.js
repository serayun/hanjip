'use strict';
// Pure arithmetic only. Callers must supply runner evidence, never model summaries.
const amount = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const tokens = n => Number.isSafeInteger(n) && n >= 0;
const date = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const safe = n => amount(n) ? n : null;
function estimate(job, config = {}) {
  const totalTokens = tokens(job.inputTokens) && tokens(job.outputTokens) &&
    tokens(job.inputTokens + job.outputTokens) ? job.inputTokens + job.outputTokens : null;
  const rates = (Array.isArray(config.rates) ? config.rates : []).filter(r => r &&
    r.provider === job.provider && r.model === job.model && date(r.asOf) &&
    date(job.day) && r.asOf <= job.day).sort((a, b) => b.asOf.localeCompare(a.asOf));
  const rate = rates[0];
  const result = { tokens: totalTokens, krw: null, savedKrw: null, rateDate: rate?.asOf || null, fxDate: null, currency: rate?.currency || null };
  if (!rate || typeof rate.currency !== 'string' || !/^[A-Z]{3}$/.test(rate.currency) || !amount(rate.inputPerMillion) || !amount(rate.outputPerMillion)) return result;
  const fx = config.fx;
  const conversion = rate.currency === 'KRW' ? 1 : fx && fx.currency === rate.currency &&
    date(fx.asOf) && fx.asOf <= job.day && amount(fx.krwPerUnit) && fx.krwPerUnit > 0 ? fx.krwPerUnit : null;
  if (conversion === null) return result;
  result.fxDate = rate.currency === 'KRW' ? null : fx.asOf;
  if (totalTokens !== null) result.krw = safe((job.inputTokens * rate.inputPerMillion + job.outputTokens * rate.outputPerMillion) / 1e6 * conversion);
  // B1 bytes are not tokens. Only an explicit measured token reduction supports savings.
  if (tokens(job.savedInputTokens)) result.savedKrw = safe(job.savedInputTokens / 1e6 * rate.inputPerMillion * conversion);
  return result;
}
function dailyUsage(evidence, members, config = {}, day = new Date().toISOString().slice(0, 10)) {
  const connected = Array.isArray(evidence) && date(day);
  const sum = (values, validate = amount) => values.some(v => v === null) ? null : (validate(values.reduce((a, b) => a + b, 0)) ? values.reduce((a, b) => a + b, 0) : null);
  const families = members.filter(m => m.role === 'bot' && !m.disabled).map(m => {
    const jobs = connected ? evidence.filter(j => j.memberId === m.id && j.day === day).map(j => ({ id: j.id, ...estimate(j, config) })) : [];
    const budget = config.budgets?.[m.id];
    return { member: m.name, jobs, tokens: jobs.length ? sum(jobs.map(j => j.tokens), tokens) : null,
      krw: jobs.length ? sum(jobs.map(j => j.krw)) : null, savedKrw: jobs.length ? sum(jobs.map(j => j.savedKrw)) : null,
      tokenBudget: tokens(budget?.tokens) ? budget.tokens : null, krwBudget: amount(budget?.krw) ? budget.krw : null };
  });
  return { day, connected, families };
}
module.exports = { estimate, dailyUsage };
