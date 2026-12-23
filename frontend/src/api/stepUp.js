// Links the HTTP client to the dialog that asks for a fresh 2FA code (#131).
let ask = null;
let pending = null;

/** Set by StepUpDialog: a function returning a promise of true (confirmed) or false. */
export const setStepUpHandler = (handler) => {
  ask = handler;
};

/** Requests refused together share one dialog. */
export const requestStepUp = () => {
  if (!ask) return Promise.resolve(false);
  pending ??= ask().finally(() => {
    pending = null;
  });
  return pending;
};
