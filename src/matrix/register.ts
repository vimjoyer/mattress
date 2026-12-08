import type { RegistrationFlow } from "./api.ts";

export const tokenStage = "m.login.registration_token";
export const termsStage = "m.login.terms";
export const dummyStage = "m.login.dummy";
export const emailStage = "m.login.email.identity";

const inlineStages = [tokenStage, emailStage, termsStage, dummyStage];
const unusableStages = ["m.login.application_service"];

export type Policy = { name: string; url: string };

export type Filled = { token: boolean; email: boolean };

export const windowStages = (flow: RegistrationFlow) => flow.stages.filter((stage) => !inlineStages.includes(stage));

export const usableFlows = (flows: RegistrationFlow[]) =>
  flows.filter((flow) => !flow.stages.some((stage) => unusableStages.includes(stage)));

const missing = (flow: RegistrationFlow, filled: Filled) =>
  Number(!filled.token && flow.stages.includes(tokenStage)) + Number(!filled.email && flow.stages.includes(emailStage));

const used = (flow: RegistrationFlow, filled: Filled) =>
  Number(filled.token && flow.stages.includes(tokenStage)) + Number(filled.email && flow.stages.includes(emailStage));

export const fitsAny = (flows: RegistrationFlow[], filled: Filled) => flows.some((flow) => !missing(flow, filled));

export const pickFlow = (flows: RegistrationFlow[], filled: Filled = { token: false, email: false }) =>
  usableFlows(flows).toSorted(
    (a, b) =>
      missing(a, filled) - missing(b, filled) ||
      used(b, filled) - used(a, filled) ||
      windowStages(a).length - windowStages(b).length ||
      a.stages.length - b.stages.length,
  )[0];

export const nextStage = (flow: RegistrationFlow, completed: string[]) =>
  flow.stages.find((stage) => !completed.includes(stage));

export function termsPolicies(params: Record<string, unknown>, language: string): Policy[] {
  const terms = params[termsStage] as { policies?: Record<string, unknown> } | undefined;
  return Object.values(terms?.policies ?? {}).flatMap((policy) => {
    if (typeof policy !== "object" || !policy) return [];
    const translations = Object.entries(policy)
      .filter(([key, value]) => key !== "version" && typeof value === "object" && value)
      .map(([key, value]) => [key, value as { name?: string; url?: string }] as const);
    const chosen =
      translations.find(([key]) => key === language) ??
      translations.find(([key]) => key === language.split("-")[0]) ??
      translations.find(([key]) => key === "en") ??
      translations[0];
    const url = chosen?.[1].url;
    return url ? [{ name: chosen[1].name ?? url, url }] : [];
  });
}
