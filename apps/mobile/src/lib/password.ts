/** The website's password policy (apps/web/src/app/lms/change-password): 8+ chars, a letter, a digit. */
export function passwordRules(next: string, current: string, repeat?: string) {
  const rules = [
    { key: 'cpReqLength', ok: next.length >= 8 },
    { key: 'cpReqLetter', ok: /\p{L}/u.test(next) },
    { key: 'cpReqDigit', ok: /\d/.test(next) },
    { key: 'cpReqDiffer', ok: !!next && next !== current },
  ];
  if (repeat !== undefined) rules.push({ key: 'cpReqMatch', ok: !!next && next === repeat });
  return rules;
}
