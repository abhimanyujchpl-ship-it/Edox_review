export function validateFixedAssetPayload(payload) {
  return {
    isValid: Boolean(payload) || payload === undefined,
    errors: []
  };
}
