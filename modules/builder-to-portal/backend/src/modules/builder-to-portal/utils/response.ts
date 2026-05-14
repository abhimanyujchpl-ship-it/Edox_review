export type ErrorResponse = {
  success: false;
  errorCode: string;
  message: string;
  details: Record<string, unknown>;
};

export function successResponse<T>(data: T) {
  return {
    success: true as const,
    data,
  };
}

export function errorResponse(
  errorCode: string,
  message: string,
  details: Record<string, unknown> = {}
): ErrorResponse {
  return {
    success: false,
    errorCode,
    message,
    details,
  };
}

