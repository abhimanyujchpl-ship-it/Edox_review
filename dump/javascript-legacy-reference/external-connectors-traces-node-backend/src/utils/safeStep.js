export async function safeStep(stepName, fn, retries = 0) {
  let lastError;

  for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
    try {
      console.log(`[safeStep] Starting "${stepName}" attempt ${attempt}/${retries + 1}`);
      const value = await fn();
      console.log(`[safeStep] Completed "${stepName}"`);
      return value;
    } catch (error) {
      lastError = error;
      console.error(`[safeStep] Failed "${stepName}" attempt ${attempt}/${retries + 1}`, error);

      if (attempt > retries) {
        throw {
          step: stepName,
          message: error?.message || 'Unknown Playwright step failure'
        };
      }
    }
  }

  throw {
    step: stepName,
    message: lastError?.message || 'Unknown Playwright step failure'
  };
}
