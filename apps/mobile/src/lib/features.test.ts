import { DEFAULT_FEATURES, resolveFeatures } from './features';

const cfg = (features: Record<string, unknown>) => ({ features: features as Record<string, boolean> });

describe('feature flags from /api/app/config', () => {
  it('no config (offline first launch / old server): the current behaviour', () => {
    expect(resolveFeatures(null)).toEqual(DEFAULT_FEATURES);
    expect(resolveFeatures(undefined)).toEqual({ habit: true, reminders: true, widget: true, aiTutor: false, messages: false });
  });

  it('the server defaults keep everything as it is', () => {
    expect(resolveFeatures(cfg({ habit: true, reminders: true, widget: true, aiTutor: false, messages: false, pushPreviews: false })))
      .toEqual(DEFAULT_FEATURES);
  });

  it('each flag can switch its feature off', () => {
    expect(resolveFeatures(cfg({ widget: false }))).toMatchObject({ habit: true, reminders: true, widget: false });
    expect(resolveFeatures(cfg({ reminders: false }))).toMatchObject({ habit: true, reminders: false });
    expect(resolveFeatures(cfg({ aiTutor: true, messages: true }))).toMatchObject({ aiTutor: true, messages: true });
  });

  it('habit off also hides the reminders', () => {
    expect(resolveFeatures(cfg({ habit: false, reminders: true }))).toMatchObject({ habit: false, reminders: false });
  });

  it('missing or non-boolean flags fall back to the default', () => {
    expect(resolveFeatures(cfg({ habit: 'no', widget: 0 }))).toEqual(DEFAULT_FEATURES);
    expect(resolveFeatures({ features: null as unknown as Record<string, boolean> })).toEqual(DEFAULT_FEATURES);
  });
});
